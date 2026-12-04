import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../context/AuthContext';
import { useVoice } from '../context/VoiceContext';
import { api, ApiError } from '../services/api';
import { colors, font, shadow } from '../theme';
import { User, UserPreferences, StoreInfo } from '../types';

/* ─── small helpers ─────────────────────────────────────────── */
const initials = (name: string) =>
  name
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase())
    .slice(0, 2)
    .join('');

const fmtDate = (iso?: string) => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' }); }
  catch { return '—'; }
};

/* ─── reusable sub-components ───────────────────────────────── */

function SectionHeader({ icon, title }: { icon: keyof typeof Ionicons.glyphMap; title: string }) {
  return (
    <View style={sh.row}>
      <View style={sh.iconBox}>
        <Ionicons name={icon} size={18} color={colors.brown} />
      </View>
      <Text style={sh.title}>{title}</Text>
    </View>
  );
}
const sh = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  iconBox: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.beige, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark },
});

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={ir.wrap}>
      <Text style={ir.label}>{label}</Text>
      <Text style={ir.value}>{value}</Text>
    </View>
  );
}
const ir = StyleSheet.create({
  wrap: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  label: { fontSize: 15, color: colors.muted, fontWeight: '600' },
  value: { fontSize: 15, color: colors.text, fontWeight: '700', flex: 1, textAlign: 'right' },
});

function FieldInput({
  label, value, onChangeText, error, placeholder, secure, multiline,
}: { label: string; value: string; onChangeText: (v: string) => void; error?: string; placeholder?: string; secure?: boolean; multiline?: boolean }) {
  const [hidden, setHidden] = useState(true);
  return (
    <View style={fi.wrap}>
      <Text style={fi.label}>{label}</Text>
      <View style={[fi.row, error ? fi.rowErr : null, multiline ? fi.multilineRow : null]}>
        <TextInput
          style={[fi.input, multiline ? fi.multilineInput : null]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          secureTextEntry={secure && hidden}
          autoCapitalize="none"
          autoCorrect={false}
          multiline={multiline}
          numberOfLines={multiline ? 3 : 1}
        />
        {secure ? (
          <TouchableOpacity onPress={() => setHidden(h => !h)} style={fi.eye}>
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {error ? <Text style={fi.errText}>{error}</Text> : null}
    </View>
  );
}
const fi = StyleSheet.create({
  wrap: { gap: 4 },
  label: { fontSize: 14, fontWeight: '700', color: colors.brownDark },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.white, borderRadius: 12, borderWidth: 2, borderColor: colors.border },
  multilineRow: { alignItems: 'flex-start' },
  rowErr: { borderColor: colors.red },
  input: { flex: 1, padding: 12, fontSize: 16, color: colors.text },
  multilineInput: { minHeight: 72, textAlignVertical: 'top' },
  eye: { paddingHorizontal: 12 },
  errText: { fontSize: 12, color: colors.red, marginLeft: 2 },
});

function SuccessBanner({ message }: { message: string }) {
  return (
    <View style={sb.wrap}>
      <Ionicons name="checkmark-circle" size={16} color={colors.green} />
      <Text style={sb.text}>{message}</Text>
    </View>
  );
}
const sb = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.greenLight, borderRadius: 10, padding: 10, borderWidth: 1, borderColor: colors.green },
  text: { flex: 1, color: colors.greenDark, fontSize: 14, fontWeight: '600' },
});

function ErrorMsg({ message }: { message: string }) {
  return (
    <View style={em.wrap}>
      <Ionicons name="alert-circle" size={16} color={colors.red} />
      <Text style={em.text}>{message}</Text>
    </View>
  );
}
const em = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.redLight, borderRadius: 10, padding: 10, borderWidth: 1, borderColor: colors.red },
  text: { flex: 1, color: colors.red, fontSize: 14, fontWeight: '600' },
});

function PasswordStrength({ pw }: { pw: string }) {
  if (!pw) return null;
  let s = 0;
  if (pw.length >= 8) s++;
  if (/[A-Z]/.test(pw)) s++;
  if (/[0-9]/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  const labels = ['Weak', 'Fair', 'Good', 'Strong'];
  const clrs = [colors.red, '#E65100', colors.amber, colors.green];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
      <View style={{ flexDirection: 'row', gap: 4, flex: 1 }}>
        {[0, 1, 2, 3].map(i => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < s ? clrs[s - 1] : colors.border }} />
        ))}
      </View>
      <Text style={{ fontSize: 12, fontWeight: '700', color: clrs[s - 1] ?? colors.red }}>{labels[s - 1] ?? ''}</Text>
    </View>
  );
}

type RadioItem = { label: string; value: string };
function RadioGroup({ options, value, onChange }: { options: RadioItem[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map(o => (
        <TouchableOpacity
          key={o.value}
          onPress={() => onChange(o.value)}
          style={[rg.btn, value === o.value && rg.btnActive]}
          accessibilityRole="radio"
        >
          <Text style={[rg.txt, value === o.value && rg.txtActive]}>{o.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
const rg = StyleSheet.create({
  btn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.white },
  btnActive: { borderColor: colors.green, backgroundColor: colors.greenLight },
  txt: { fontSize: 14, fontWeight: '700', color: colors.muted },
  txtActive: { color: colors.greenDark },
});

function ActionBtn({ label, onPress, variant = 'green', icon, loading }: { label: string; onPress: () => void; variant?: 'green' | 'red' | 'outline'; icon?: keyof typeof Ionicons.glyphMap; loading?: boolean }) {
  const bg = variant === 'green' ? colors.green : variant === 'red' ? colors.red : colors.white;
  const fg = variant === 'outline' ? colors.greenDark : colors.white;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={loading}
      activeOpacity={0.82}
      style={[ab.btn, { backgroundColor: bg, opacity: loading ? 0.65 : 1 }, variant !== 'outline' ? shadow : { borderWidth: 2, borderColor: colors.green }]}
    >
      {loading
        ? <Ionicons name="sync" size={18} color={fg} />
        : <>
            {icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
            <Text style={[ab.txt, { color: fg }]}>{label}</Text>
          </>
      }
    </TouchableOpacity>
  );
}
const ab = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 20 },
  txt: { fontSize: 16, fontWeight: '800' },
});

/* ─── DeleteModal ───────────────────────────────────────────── */
function DeleteModal({ visible, onClose, onConfirm }: { visible: boolean; onClose: () => void; onConfirm: (pw: string) => Promise<void> }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!pw) { setErr('Enter your password to confirm.'); return; }
    setBusy(true); setErr('');
    try { await onConfirm(pw); }
    catch (e: any) { setErr(e?.message ?? 'Failed. Try again.'); }
    finally { setBusy(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={dm.overlay}>
        <View style={dm.box}>
          <Ionicons name="warning" size={36} color={colors.red} style={{ alignSelf: 'center' }} />
          <Text style={dm.title}>Delete Account?</Text>
          <Text style={dm.body}>
            This permanently deletes your account, store data, customers, products, and all transaction records. This cannot be undone.
          </Text>
          <FieldInput label="Confirm your password" value={pw} onChangeText={v => { setPw(v); setErr(''); }} secure error={err} placeholder="Your current password" />
          <ActionBtn label={busy ? 'Deleting…' : 'Yes, Delete Everything'} onPress={submit} variant="red" loading={busy} />
          <TouchableOpacity onPress={onClose} style={{ alignItems: 'center', paddingVertical: 8 }}>
            <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 15 }}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
const dm = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 20 },
  box: { backgroundColor: colors.card, borderRadius: 20, padding: 24, gap: 14, maxWidth: 420, alignSelf: 'center', width: '100%' },
  title: { fontSize: font.title, fontWeight: '800', color: colors.red, textAlign: 'center' },
  body: { fontSize: 15, color: colors.text, lineHeight: 22, textAlign: 'center' },
});

/* ═══════════════════════════════════════════════════════════════
   MAIN SCREEN
═══════════════════════════════════════════════════════════════ */
export default function ProfileScreen() {
  const nav = useNavigation<any>();
  const { user, logout, updateUser } = useAuth();
  const voice = useVoice();

  /* ── full profile loaded from server ── */
  const [profile, setProfile] = useState<User | null>(null);
  const [loadErr, setLoadErr] = useState('');

  const loadProfile = useCallback(async () => {
    try {
      const res = await api.get<{ user: User }>('/users/me');
      setProfile(res.user);
    } catch (e: any) {
      setLoadErr(e?.message ?? 'Could not load profile.');
    }
  }, []);

  useEffect(() => { loadProfile(); }, [loadProfile]);

  /* ── PERSONAL INFO EDIT ── */
  const [editName, setEditName] = useState(false);
  const [nameVal, setNameVal] = useState('');
  const [nameErr, setNameErr] = useState('');
  const [nameBusy, setNameBusy] = useState(false);
  const [nameOk, setNameOk] = useState('');

  const startEditName = () => {
    setNameVal(profile?.name ?? user?.name ?? '');
    setNameErr(''); setNameOk('');
    setEditName(true);
  };
  const saveName = async () => {
    if (!nameVal.trim() || nameVal.trim().length < 2) { setNameErr('Name must be at least 2 characters.'); return; }
    setNameBusy(true); setNameErr(''); setNameOk('');
    try {
      const res = await api.put<{ user: User }>('/users/me', { name: nameVal.trim() });
      setProfile(res.user);
      await updateUser({ ...(user!), name: res.user.name });
      setNameOk('Name updated successfully.');
      setEditName(false);
    } catch (e: any) { setNameErr(e?.message ?? 'Failed to save.'); }
    finally { setNameBusy(false); }
  };

  /* ── STORE INFO EDIT ── */
  const [editStore, setEditStore] = useState(false);
  const [storeName, setStoreName] = useState('');
  const [storeAddr, setStoreAddr] = useState('');
  const [storeDesc, setStoreDesc] = useState('');
  const [storeErr, setStoreErr] = useState('');
  const [storeBusy, setStoreBusy] = useState(false);
  const [storeOk, setStoreOk] = useState('');

  const startEditStore = () => {
    const si = profile?.storeInfo;
    setStoreName(si?.storeName ?? ''); setStoreAddr(si?.storeAddress ?? ''); setStoreDesc(si?.storeDescription ?? '');
    setStoreErr(''); setStoreOk('');
    setEditStore(true);
  };
  const saveStore = async () => {
    setStoreBusy(true); setStoreErr(''); setStoreOk('');
    try {
      const res = await api.put<{ user: User }>('/users/me/store', { storeName, storeAddress: storeAddr, storeDescription: storeDesc });
      setProfile(res.user);
      await updateUser({ ...(user!), storeInfo: res.user.storeInfo });
      setStoreOk('Store details saved.');
      setEditStore(false);
    } catch (e: any) { setStoreErr(e?.message ?? 'Failed to save.'); }
    finally { setStoreBusy(false); }
  };

  /* ── PREFERENCES ── */
  const prefs: UserPreferences = profile?.preferences ?? { spokenLanguage: 'both', assistantSpeed: 'normal', voiceEnabled: true };
  const [prefBusy, setPrefBusy] = useState(false);
  const [prefOk, setPrefOk] = useState('');
  const [prefErr, setPrefErr] = useState('');

  const savePrefs = async (patch: Partial<UserPreferences>) => {
    setPrefBusy(true); setPrefOk(''); setPrefErr('');
    try {
      const res = await api.put<{ user: User }>('/users/me/preferences', patch);
      setProfile(res.user);
      await updateUser({ ...(user!), preferences: res.user.preferences });
      setPrefOk('Settings saved.');
      setTimeout(() => setPrefOk(''), 2500);
    } catch (e: any) { setPrefErr(e?.message ?? 'Failed to save.'); }
    finally { setPrefBusy(false); }
  };

  /* ── CHANGE PASSWORD ── */
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [conPw, setConPw] = useState('');
  const [pwErr, setPwErr] = useState<{ cur?: string; new?: string; con?: string; global?: string }>({});
  const [pwBusy, setPwBusy] = useState(false);
  const [pwOk, setPwOk] = useState('');

  const savePassword = async () => {
    const errs: typeof pwErr = {};
    if (!curPw) errs.cur = 'Enter current password.';
    if (!newPw || newPw.length < 8) errs.new = 'Min 8 characters.';
    if (newPw !== conPw) errs.con = 'Passwords do not match.';
    if (Object.keys(errs).length) { setPwErr(errs); return; }
    setPwBusy(true); setPwErr({}); setPwOk('');
    try {
      await api.put('/users/me/password', { currentPassword: curPw, newPassword: newPw });
      setPwOk('Password changed successfully.');
      setCurPw(''); setNewPw(''); setConPw('');
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 401) setPwErr({ cur: 'Current password is incorrect.' });
      else setPwErr({ global: e?.message ?? 'Failed to change password.' });
    }
    finally { setPwBusy(false); }
  };

  /* ── LOGOUT ── */
  const confirmLogout = () => {
    if (Platform.OS === 'web') {
      if (window.confirm('Are you sure you want to log out?')) { voice.stop(); logout(); }
      return;
    }
    Alert.alert('Log out?', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: () => { voice.stop(); logout(); } },
    ]);
  };

  /* ── DELETE ACCOUNT ── */
  const [showDelete, setShowDelete] = useState(false);
  const handleDelete = async (pw: string) => {
    await api.delete('/users/me', { password: pw });
    voice.stop();
    logout();
  };

  /* ── avatar colour seed ── */
  const avatarBg = (() => {
    const palette = ['#2E7D32', '#7A5230', '#B26A00', '#1565C0', '#6A1B9A'];
    const n = profile?.name ?? user?.name ?? '';
    return palette[n.charCodeAt(0) % palette.length];
  })();

  return (
    <SafeAreaView style={s.root} edges={['top']}>
      {/* ── header ── */}
      <View style={s.header}>
        <TouchableOpacity onPress={() => nav.goBack()} style={s.backBtn} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={24} color={colors.brownDark} />
        </TouchableOpacity>
        <Text style={s.headerTitle}>My Profile</Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>

        {loadErr ? <ErrorMsg message={loadErr} /> : null}

        {/* ══════════════════════════════════════════
            1. AVATAR + IDENTITY CARD
        ══════════════════════════════════════════ */}
        <View style={s.card}>
          {/* avatar */}
          <View style={[s.avatarWrap, { backgroundColor: avatarBg }]}>
            <Text style={s.avatarText}>{initials(profile?.name ?? user?.name ?? '?')}</Text>
          </View>
          <Text style={s.profileName}>{profile?.name ?? user?.name}</Text>
          <Text style={s.profileEmail}>{profile?.email ?? user?.email}</Text>

          <View style={s.divider} />
          <SectionHeader icon="person-circle-outline" title="Personal Information" />

          <InfoRow label="Full Name" value={profile?.name ?? user?.name ?? '—'} />
          <InfoRow label="Email" value={profile?.email ?? user?.email ?? '—'} />
          <InfoRow label="Account ID" value={`…${(profile?.id ?? user?.id ?? '').slice(-8)}`} />
          <InfoRow label="Member Since" value={fmtDate(profile?.createdAt)} />
          <InfoRow label="Status" value="✅  Active" />

          {nameOk ? <SuccessBanner message={nameOk} /> : null}

          {!editName ? (
            <ActionBtn label="Edit Name" icon="pencil-outline" onPress={startEditName} variant="outline" />
          ) : (
            <View style={{ gap: 10, marginTop: 4 }}>
              <FieldInput label="Full Name" value={nameVal} onChangeText={v => { setNameVal(v); setNameErr(''); }} error={nameErr} placeholder="Your name" />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><ActionBtn label={nameBusy ? 'Saving…' : 'Save'} onPress={saveName} loading={nameBusy} /></View>
                <View style={{ flex: 1 }}><ActionBtn label="Cancel" onPress={() => setEditName(false)} variant="outline" /></View>
              </View>
            </View>
          )}
        </View>

        {/* ══════════════════════════════════════════
            2. STORE DETAILS
        ══════════════════════════════════════════ */}
        <View style={s.card}>
          <SectionHeader icon="storefront-outline" title="Store Details" />

          {!editStore ? (
            <>
              <InfoRow label="Store Name" value={profile?.storeInfo?.storeName || '—'} />
              <InfoRow label="Address" value={profile?.storeInfo?.storeAddress || '—'} />
              <InfoRow label="Description" value={profile?.storeInfo?.storeDescription || '—'} />
              {storeOk ? <SuccessBanner message={storeOk} /> : null}
              <ActionBtn label="Edit Store" icon="pencil-outline" onPress={startEditStore} variant="outline" />
            </>
          ) : (
            <View style={{ gap: 12 }}>
              <FieldInput label="Store Name" value={storeName} onChangeText={setStoreName} placeholder="e.g. Amma's General Store" />
              <FieldInput label="Address" value={storeAddr} onChangeText={setStoreAddr} placeholder="Village / town address" />
              <FieldInput label="Description" value={storeDesc} onChangeText={setStoreDesc} placeholder="A short description" multiline />
              {storeErr ? <ErrorMsg message={storeErr} /> : null}
              {storeOk ? <SuccessBanner message={storeOk} /> : null}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><ActionBtn label={storeBusy ? 'Saving…' : 'Save'} onPress={saveStore} loading={storeBusy} /></View>
                <View style={{ flex: 1 }}><ActionBtn label="Cancel" onPress={() => setEditStore(false)} variant="outline" /></View>
              </View>
            </View>
          )}
        </View>

        {/* ══════════════════════════════════════════
            3. ACCOUNT SETTINGS / PREFERENCES
        ══════════════════════════════════════════ */}
        <View style={s.card}>
          <SectionHeader icon="settings-outline" title="Account Settings" />

          {/* spoken language */}
          <Text style={s.prefLabel}>Voice Assistant Language</Text>
          <RadioGroup
            options={[
              { label: 'Telugu', value: 'telugu' },
              { label: 'English', value: 'english' },
              { label: 'Telugu + English', value: 'both' },
            ]}
            value={prefs.spokenLanguage}
            onChange={v => savePrefs({ spokenLanguage: v as UserPreferences['spokenLanguage'] })}
          />

          <View style={s.prefDivider} />

          {/* assistant speed */}
          <Text style={s.prefLabel}>Assistant Speaking Speed</Text>
          <RadioGroup
            options={[{ label: 'Slow', value: 'slow' }, { label: 'Normal', value: 'normal' }]}
            value={prefs.assistantSpeed}
            onChange={v => savePrefs({ assistantSpeed: v as UserPreferences['assistantSpeed'] })}
          />

          <View style={s.prefDivider} />

          {/* voice toggle */}
          <View style={s.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.prefLabel}>Voice Response</Text>
              <Text style={s.prefSub}>AI speaks the response aloud</Text>
            </View>
            <Switch
              value={prefs.voiceEnabled}
              onValueChange={v => savePrefs({ voiceEnabled: v })}
              trackColor={{ false: colors.border, true: colors.green }}
              thumbColor={colors.white}
              disabled={prefBusy}
            />
          </View>

          {prefBusy ? <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center' }}>Saving…</Text> : null}
          {prefOk ? <SuccessBanner message={prefOk} /> : null}
          {prefErr ? <ErrorMsg message={prefErr} /> : null}
        </View>

        {/* ══════════════════════════════════════════
            4. SECURITY — CHANGE PASSWORD
        ══════════════════════════════════════════ */}
        <View style={s.card}>
          <SectionHeader icon="lock-closed-outline" title="Security" />
          <Text style={s.sectionSub}>Change your password. Your current password is required to verify your identity.</Text>

          <FieldInput label="Current Password" value={curPw} onChangeText={v => { setCurPw(v); setPwErr(e => ({ ...e, cur: undefined })); }} secure error={pwErr.cur} placeholder="Current password" />
          <FieldInput label="New Password" value={newPw} onChangeText={v => { setNewPw(v); setPwErr(e => ({ ...e, new: undefined })); }} secure error={pwErr.new} placeholder="Min 8 characters" />
          <PasswordStrength pw={newPw} />
          <FieldInput label="Confirm New Password" value={conPw} onChangeText={v => { setConPw(v); setPwErr(e => ({ ...e, con: undefined })); }} secure error={pwErr.con} placeholder="Repeat new password" />

          {pwErr.global ? <ErrorMsg message={pwErr.global} /> : null}
          {pwOk ? <SuccessBanner message={pwOk} /> : null}

          <ActionBtn label={pwBusy ? 'Changing…' : 'Change Password'} icon="key-outline" onPress={savePassword} loading={pwBusy} />
        </View>

        {/* ══════════════════════════════════════════
            5. ACCOUNT ACTIONS
        ══════════════════════════════════════════ */}
        <View style={s.card}>
          <SectionHeader icon="ellipsis-horizontal-circle-outline" title="Account Actions" />

          <ActionBtn
            label="Log Out"
            icon="log-out-outline"
            onPress={confirmLogout}
            variant="outline"
          />

          <View style={s.deleteZone}>
            <Ionicons name="warning-outline" size={16} color={colors.red} />
            <Text style={s.deleteTitle}>Danger Zone</Text>
          </View>
          <Text style={s.deleteSub}>
            Deleting your account permanently removes all your store data, customers, products, and transactions. This cannot be reversed.
          </Text>
          <ActionBtn
            label="Delete Account"
            icon="trash-outline"
            onPress={() => setShowDelete(true)}
            variant="red"
          />
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

      <DeleteModal
        visible={showDelete}
        onClose={() => setShowDelete(false)}
        onConfirm={handleDelete}
      />
    </SafeAreaView>
  );
}

/* ─── styles ─────────────────────────────────────────────────── */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: colors.cream, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: colors.card },
  headerTitle: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark },

  scroll: { padding: 16, gap: 16, maxWidth: 560, alignSelf: 'center', width: '100%' },

  card: {
    backgroundColor: colors.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    gap: 12,
    ...shadow,
  },

  avatarWrap: { width: 80, height: 80, borderRadius: 40, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.white, fontSize: 28, fontWeight: '800' },
  profileName: { textAlign: 'center', fontSize: font.h2, fontWeight: '800', color: colors.brownDark },
  profileEmail: { textAlign: 'center', fontSize: 15, color: colors.muted, marginTop: -4 },

  divider: { height: 1, backgroundColor: colors.border, marginVertical: 4 },

  prefLabel: { fontSize: 15, fontWeight: '700', color: colors.brownDark },
  prefSub: { fontSize: 13, color: colors.muted, marginTop: 1 },
  prefDivider: { height: 1, backgroundColor: colors.border },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },

  sectionSub: { fontSize: 14, color: colors.muted, lineHeight: 20 },

  deleteZone: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  deleteTitle: { fontSize: 15, fontWeight: '800', color: colors.red },
  deleteSub: { fontSize: 14, color: colors.muted, lineHeight: 20 },
});
