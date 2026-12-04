import React, { useRef, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import VillageScene from '../components/VillageScene';
import { useAuth } from '../context/AuthContext';
import { getBaseUrl, saveBaseUrl } from '../services/api';
import { colors, font, shadow } from '../theme';

/* ─── tiny helpers ─────────────────────────────────────────────────── */
const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

type Mode = 'login' | 'register';

interface FieldError {
  name?: string;
  email?: string;
  password?: string;
  confirm?: string;
}

/* ─── sub-component: labelled input ───────────────────────────────── */
function Field({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  secure,
  keyboardType,
  autoCapitalize,
  returnKeyType,
  onSubmitEditing,
  inputRef,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  error?: string;
  secure?: boolean;
  keyboardType?: 'email-address' | 'default';
  autoCapitalize?: 'none' | 'words';
  returnKeyType?: 'next' | 'done' | 'go';
  onSubmitEditing?: () => void;
  inputRef?: React.RefObject<TextInput>;
}) {
  const [hidden, setHidden] = useState(true);
  const isSecure = secure && hidden;

  return (
    <View style={fStyles.wrap}>
      <Text style={fStyles.label}>{label}</Text>
      <View style={[fStyles.row, error ? fStyles.rowError : null]}>
        <TextInput
          ref={inputRef}
          style={fStyles.input}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          secureTextEntry={isSecure}
          keyboardType={keyboardType ?? 'default'}
          autoCapitalize={autoCapitalize ?? 'none'}
          autoCorrect={false}
          returnKeyType={returnKeyType ?? 'next'}
          onSubmitEditing={onSubmitEditing}
          blurOnSubmit={returnKeyType === 'done' || returnKeyType === 'go'}
        />
        {secure ? (
          <TouchableOpacity
            onPress={() => setHidden((h) => !h)}
            style={fStyles.eye}
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
          >
            <Ionicons
              name={hidden ? 'eye-outline' : 'eye-off-outline'}
              size={22}
              color={colors.muted}
            />
          </TouchableOpacity>
        ) : null}
      </View>
      {error ? <Text style={fStyles.errText}>{error}</Text> : null}
    </View>
  );
}

const fStyles = StyleSheet.create({
  wrap: { gap: 4 },
  label: { fontSize: 15, fontWeight: '700', color: colors.brownDark, marginLeft: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.border,
  },
  rowError: { borderColor: colors.red },
  input: {
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontSize: font.body,
    color: colors.text,
  },
  eye: { paddingHorizontal: 14 },
  errText: { fontSize: 13, color: colors.red, marginLeft: 4, marginTop: 2 },
});

/* ─── strength bar ─────────────────────────────────────────────────── */
function PasswordStrength({ password }: { password: string }) {
  if (!password) return null;
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;

  const labels = ['Weak', 'Fair', 'Good', 'Strong'];
  const barColors = [colors.red, '#E65100', colors.amber, colors.green];
  const label = labels[score - 1] ?? '';
  const color = barColors[score - 1] ?? colors.red;

  return (
    <View style={psStyles.wrap}>
      <View style={psStyles.bars}>
        {[0, 1, 2, 3].map((i) => (
          <View
            key={i}
            style={[psStyles.bar, { backgroundColor: i < score ? color : colors.border }]}
          />
        ))}
      </View>
      {label ? <Text style={[psStyles.label, { color }]}>{label}</Text> : null}
    </View>
  );
}

const psStyles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  bars: { flexDirection: 'row', gap: 4, flex: 1 },
  bar: { flex: 1, height: 4, borderRadius: 2 },
  label: { fontSize: 13, fontWeight: '700', minWidth: 46 },
});

/* ─── main screen ──────────────────────────────────────────────────── */
export default function LoginScreen() {
  const { login, register } = useAuth();

  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [server, setServer] = useState(getBaseUrl());
  const [showServer, setShowServer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldError>({});
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  const confirmRef = useRef<TextInput>(null);

  /* shake animation for the card when there's an error */
  const shakeAnim = useRef(new Animated.Value(0)).current;
  // useNativeDriver:true is not supported on web — use false there, true on native
  const USE_NATIVE = Platform.OS !== 'web';
  const shake = () => {
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 8, duration: 60, useNativeDriver: USE_NATIVE }),
      Animated.timing(shakeAnim, { toValue: -8, duration: 60, useNativeDriver: USE_NATIVE }),
      Animated.timing(shakeAnim, { toValue: 6, duration: 50, useNativeDriver: USE_NATIVE }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 50, useNativeDriver: USE_NATIVE }),
    ]).start();
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setGlobalError(null);
    setSuccessMsg(null);
    setFieldErrors({});
    setName('');
    setEmail('');
    setPassword('');
    setConfirm('');
  };

  /* ── client-side validation ── */
  const validate = (): boolean => {
    const errs: FieldError = {};
    if (mode === 'register') {
      if (!name.trim()) errs.name = 'Full name is required.';
      else if (name.trim().length < 2) errs.name = 'Name must be at least 2 characters.';
    }
    if (!email.trim()) errs.email = 'Email address is required.';
    else if (!isValidEmail(email)) errs.email = 'Enter a valid email address.';

    if (!password) errs.password = 'Password is required.';
    else if (password.length < 8) errs.password = 'Password must be at least 8 characters.';

    if (mode === 'register') {
      if (!confirm) errs.confirm = 'Please confirm your password.';
      else if (confirm !== password) errs.confirm = 'Passwords do not match.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  /* ── submit ── */
  const submit = async () => {
    setGlobalError(null);
    setSuccessMsg(null);
    if (!validate()) { shake(); return; }

    setBusy(true);
    try {
      await saveBaseUrl(server);
      if (mode === 'login') {
        await login(email.trim(), password);
        // Navigation happens automatically via RootNavigator when user becomes non-null
      } else {
        await register(name.trim(), email.trim(), password);
        setSuccessMsg('Account created! Welcome to Amma\'s General Store.');
      }
    } catch (e: any) {
      const msg: string = e?.message ?? 'Something went wrong. Please try again.';
      setGlobalError(msg);
      shake();
    } finally {
      setBusy(false);
    }
  };

  const isLogin = mode === 'login';

  return (
    <SafeAreaView style={s.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={s.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* ── store sign ── */}
          <View style={s.signWrap}>
            <View style={s.sign}>
              <Ionicons name="storefront" size={32} color={colors.white} />
              <Text style={s.signTitle}>Amma's General Store</Text>
              <Text style={s.signSub}>AI Shop Assistant</Text>
            </View>
          </View>

          {/* ── card ── */}
          <Animated.View style={[s.card, { transform: [{ translateX: shakeAnim }] }]}>

            {/* mode tabs */}
            <View style={s.tabs}>
              <TouchableOpacity
                style={[s.tab, isLogin && s.tabActive]}
                onPress={() => switchMode('login')}
                accessibilityRole="tab"
              >
                <Text style={[s.tabText, isLogin && s.tabTextActive]}>Log In</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.tab, !isLogin && s.tabActive]}
                onPress={() => switchMode('register')}
                accessibilityRole="tab"
              >
                <Text style={[s.tabText, !isLogin && s.tabTextActive]}>Create Account</Text>
              </TouchableOpacity>
            </View>

            <Text style={s.heading}>
              {isLogin ? 'Welcome back 🙏' : 'Create your account'}
            </Text>
            <Text style={s.sub}>
              {isLogin
                ? 'Log in to manage your store.'
                : 'Set up your Amma\'s Store account.'}
            </Text>

            <View style={s.fields}>
              {/* name — register only */}
              {!isLogin ? (
                <Field
                  label="Full Name"
                  value={name}
                  onChangeText={(v) => { setName(v); setFieldErrors((e) => ({ ...e, name: undefined })); }}
                  placeholder="e.g. Amma Devi"
                  error={fieldErrors.name}
                  autoCapitalize="words"
                  returnKeyType="next"
                  onSubmitEditing={() => emailRef.current?.focus()}
                />
              ) : null}

              {/* email */}
              <Field
                label="Email Address"
                value={email}
                onChangeText={(v) => { setEmail(v); setFieldErrors((e) => ({ ...e, email: undefined })); }}
                placeholder="you@example.com"
                error={fieldErrors.email}
                keyboardType="email-address"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                inputRef={emailRef}
              />

              {/* password */}
              <Field
                label="Password"
                value={password}
                onChangeText={(v) => { setPassword(v); setFieldErrors((e) => ({ ...e, password: undefined })); }}
                placeholder={isLogin ? 'Enter your password' : 'Min 8 characters'}
                error={fieldErrors.password}
                secure
                returnKeyType={isLogin ? 'go' : 'next'}
                onSubmitEditing={isLogin ? submit : () => confirmRef.current?.focus()}
                inputRef={passwordRef}
              />
              {!isLogin ? <PasswordStrength password={password} /> : null}

              {/* confirm password — register only */}
              {!isLogin ? (
                <Field
                  label="Confirm Password"
                  value={confirm}
                  onChangeText={(v) => { setConfirm(v); setFieldErrors((e) => ({ ...e, confirm: undefined })); }}
                  placeholder="Repeat your password"
                  error={fieldErrors.confirm}
                  secure
                  returnKeyType="go"
                  onSubmitEditing={submit}
                  inputRef={confirmRef}
                />
              ) : null}
            </View>

            {/* success banner */}
            {successMsg ? (
              <View style={s.successBanner}>
                <Ionicons name="checkmark-circle" size={18} color={colors.green} />
                <Text style={s.successText}>{successMsg}</Text>
              </View>
            ) : null}

            {/* error banner */}
            {globalError ? (
              <View style={s.errorBanner}>
                <Ionicons name="alert-circle" size={18} color={colors.red} />
                <Text style={s.errorText}>{globalError}</Text>
              </View>
            ) : null}

            {/* submit button */}
            <TouchableOpacity
              style={[s.btn, busy && s.btnBusy]}
              onPress={submit}
              disabled={busy}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={isLogin ? 'Log In' : 'Create Account'}
            >
              {busy ? (
                <View style={s.btnRow}>
                  <Ionicons name="sync" size={20} color={colors.white} style={s.spinner} />
                  <Text style={s.btnText}>{isLogin ? 'Logging in…' : 'Creating account…'}</Text>
                </View>
              ) : (
                <View style={s.btnRow}>
                  <Ionicons
                    name={isLogin ? 'log-in-outline' : 'person-add-outline'}
                    size={22}
                    color={colors.white}
                  />
                  <Text style={s.btnText}>{isLogin ? 'Log In' : 'Create Account'}</Text>
                </View>
              )}
            </TouchableOpacity>

            {/* switch mode link */}
            <TouchableOpacity
              style={s.switchWrap}
              onPress={() => switchMode(isLogin ? 'register' : 'login')}
            >
              <Text style={s.switchText}>
                {isLogin ? "New here? " : "Already have an account? "}
                <Text style={s.switchLink}>
                  {isLogin ? 'Create an account' : 'Log in'}
                </Text>
              </Text>
            </TouchableOpacity>

            {/* server address (advanced) */}
            <TouchableOpacity
              style={s.advancedToggle}
              onPress={() => setShowServer((v) => !v)}
            >
              <Ionicons
                name={showServer ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={colors.muted}
              />
              <Text style={s.advancedText}>Advanced: Server address</Text>
            </TouchableOpacity>
            {showServer ? (
              <View style={s.serverWrap}>
                <Text style={[fStyles.label, { marginBottom: 4 }]}>API Server URL</Text>
                <TextInput
                  style={[fStyles.row, fStyles.input, { paddingVertical: 12 }]}
                  value={server}
                  onChangeText={setServer}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="http://192.168.1.10:4000"
                  placeholderTextColor={colors.muted}
                />
                <Text style={s.serverHint}>
                  Web: http://localhost:4000 · Android emulator: http://10.0.2.2:4000. For a physical phone, use your computer's LAN IP on the same Wi-Fi or a deployed HTTPS URL. 10.0.2.2 is emulator-only.
                </Text>
              </View>
            ) : null}
          </Animated.View>

          <VillageScene />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/* ─── styles ───────────────────────────────────────────────────────── */
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  scroll: { padding: 20, gap: 20, paddingBottom: 40 },

  /* store sign */
  signWrap: { alignItems: 'center' },
  sign: {
    backgroundColor: colors.brown,
    borderRadius: 22,
    paddingVertical: 16,
    paddingHorizontal: 32,
    borderWidth: 4,
    borderColor: '#A9784A',
    alignItems: 'center',
    gap: 2,
    ...shadow,
  },
  signTitle: { color: colors.white, fontSize: 24, fontWeight: '800', marginTop: 4 },
  signSub: { color: '#F3E2C2', fontSize: 15, fontWeight: '600' },

  /* card */
  card: {
    backgroundColor: colors.card,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
    gap: 16,
    ...shadow,
    // web: constrain width on large screens
    alignSelf: 'center',
    width: '100%',
    maxWidth: 480,
  },

  /* mode tabs */
  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.beige,
    borderRadius: 14,
    padding: 4,
  },
  tab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  tabActive: { backgroundColor: colors.white, ...shadow },
  tabText: { fontSize: 15, fontWeight: '700', color: colors.muted },
  tabTextActive: { color: colors.brownDark },

  heading: { fontSize: font.title, fontWeight: '800', color: colors.brownDark, textAlign: 'center' },
  sub: { fontSize: font.small, color: colors.muted, textAlign: 'center', marginTop: -8 },

  fields: { gap: 14 },

  /* success */
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.greenLight,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.green,
  },
  successText: { flex: 1, color: colors.greenDark, fontSize: 14, fontWeight: '600' },

  /* error */
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.redLight,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.red,
  },
  errorText: { flex: 1, color: colors.red, fontSize: 14, fontWeight: '600' },

  /* submit button */
  btn: {
    backgroundColor: colors.green,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow,
  },
  btnBusy: { opacity: 0.75 },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  btnText: { color: colors.white, fontSize: font.h2, fontWeight: '800' },
  spinner: { opacity: 0.9 },

  /* switch mode */
  switchWrap: { alignItems: 'center', paddingVertical: 4 },
  switchText: { fontSize: 15, color: colors.muted, textAlign: 'center' },
  switchLink: { color: colors.greenDark, fontWeight: '800' },

  /* advanced server address */
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingTop: 4,
  },
  advancedText: { fontSize: 13, color: colors.muted },
  serverWrap: { gap: 6, backgroundColor: colors.beige, borderRadius: 12, padding: 12 },
  serverHint: { fontSize: 12, color: colors.muted, lineHeight: 18 },
});
