import React from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, font } from '../theme';

interface Props {
  title?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  edges?: ('top' | 'bottom')[];
}

export default function ScreenContainer({ title, right, children, scroll = true, refreshing, onRefresh, edges = ['top'] }: Props) {
  return (
    <SafeAreaView style={styles.root} edges={edges}>
      {title ? (
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          {right}
        </View>
      ) : null}
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.green} /> : undefined}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.cream },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 6 },
  title: { fontSize: font.title, fontWeight: '800', color: colors.brownDark },
  content: { padding: 16, paddingBottom: 132, gap: 14 },
});
