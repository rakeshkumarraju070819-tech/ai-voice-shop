import React, { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import BigButton from '../components/BigButton';
import Card from '../components/Card';
import EmptyState from '../components/EmptyState';
import ErrorBanner from '../components/ErrorBanner';
import ScreenContainer from '../components/ScreenContainer';
import { useLoad } from '../hooks/useLoad';
import { api } from '../services/api';
import { plainRupees, rupees, toPaise } from '../services/format';
import { colors, font } from '../theme';
import { Product } from '../types';

const UNITS = ['kg', 'litre', 'packet', 'piece', 'gram', 'dozen'];

export default function ProductsScreen() {
  const { data, error, reload, refreshing, refresh } = useLoad(() => api.get<{ products: Product[] }>('/products'));
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('kg');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const open = (p: Product | 'new') => {
    setEditing(p);
    setFormError(null);
    if (p === 'new') { setName(''); setUnit('kg'); setPrice(''); setStock(''); }
    else { setName(p.name); setUnit(p.unit); setPrice(plainRupees(p.sellingPrice)); setStock(p.availableStock == null ? '' : String(p.availableStock)); }
  };

  const save = async () => {
    const paise = toPaise(price || '0');
    const stockNum = stock.trim() === '' ? null : Number(stock);
    if (!name.trim()) return setFormError('Please enter the product name.');
    if (!Number.isFinite(paise) || paise < 0) return setFormError('Please enter a valid price.');
    if (stockNum !== null && (!Number.isFinite(stockNum) || stockNum < 0)) return setFormError('Please enter a valid stock number.');
    setSaving(true);
    try {
      const body = { name: name.trim(), unit, sellingPrice: paise, availableStock: stockNum };
      if (editing === 'new') await api.post('/products', body);
      else if (editing) await api.put(`/products/${editing.id}`, body);
      setEditing(null);
      reload();
    } catch (e: any) {
      setFormError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenContainer title="Products & Stock" refreshing={refreshing} onRefresh={refresh}>
      {error ? <ErrorBanner message={error} onRetry={reload} /> : null}
      {data && data.products.length === 0 ? <EmptyState emoji="🛒" text="No products added yet." /> : null}
      {data?.products.map((p) => (
        <TouchableOpacity key={p.id} activeOpacity={0.8} onPress={() => open(p)}>
          <Card style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{p.name}</Text>
              <Text style={styles.sub}>{rupees(p.sellingPrice)} per {p.unit}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[styles.stock, p.availableStock !== null && p.availableStock <= 5 && { color: colors.red }]}>{p.availableStock === null ? '—' : p.availableStock}</Text>
              <Text style={styles.sub}>{p.availableStock === null ? 'not tracked' : `${p.unit} in stock`}</Text>
            </View>
          </Card>
        </TouchableOpacity>
      ))}
      <BigButton icon="add-circle" label="Add Product" onPress={() => open('new')} />

      <Modal visible={editing !== null} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <View style={styles.backdrop}>
          <ScrollView style={styles.sheet} contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
            <Text style={styles.sheetTitle}>{editing === 'new' ? 'Add Product' : 'Edit Product'}</Text>
            <TextInput style={styles.input} placeholder="Product name" placeholderTextColor={colors.muted} value={name} onChangeText={setName} />
            <Text style={styles.label}>Unit</Text>
            <View style={styles.chips}>
              {UNITS.map((u) => (
                <TouchableOpacity key={u} onPress={() => setUnit(u)} style={[styles.chip, unit === u && styles.chipOn]}>
                  <Text style={[styles.chipText, unit === u && { color: colors.white }]}>{u}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput style={styles.input} placeholder={`Selling price per ${unit} (₹)`} placeholderTextColor={colors.muted} keyboardType="decimal-pad" value={price} onChangeText={setPrice} />
            <TextInput style={styles.input} placeholder="Available stock (leave empty if not tracking)" placeholderTextColor={colors.muted} keyboardType="decimal-pad" value={stock} onChangeText={setStock} />
            {formError ? <ErrorBanner message={formError} /> : null}
            <BigButton label="Save Product" onPress={save} loading={saving} />
            <BigButton variant="outlineRed" label="Cancel" onPress={() => setEditing(null)} />
          </ScrollView>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: font.h2, fontWeight: '800', color: colors.brownDark },
  sub: { fontSize: 14, color: colors.muted },
  stock: { fontSize: font.title, fontWeight: '800', color: colors.greenDark },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 20, maxHeight: '90%' },
  sheetTitle: { fontSize: font.title, fontWeight: '800', color: colors.brownDark },
  input: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 2, borderColor: colors.border, padding: 16, fontSize: font.body, color: colors.text },
  label: { fontSize: 16, fontWeight: '700', color: colors.brownDark },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 20, borderWidth: 2, borderColor: colors.green, backgroundColor: colors.card },
  chipOn: { backgroundColor: colors.green },
  chipText: { fontSize: 17, fontWeight: '800', color: colors.greenDark },
});
