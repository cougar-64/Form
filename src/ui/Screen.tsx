import { createContext, useContext, type PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { palette } from './theme';

export function usePalette() {
  return palette;
}

export function Wordmark() {
  return (
    <View accessible accessibilityRole="header" accessibilityLabel="Form" style={styles.wordmark}>
      <View accessible={false} style={[styles.plate, { height: 14, backgroundColor: palette.bronze }]} />
      <View accessible={false} style={[styles.plate, { height: 24, backgroundColor: palette.accent }]} />
      <Text accessible={false} style={[styles.brand, { color: palette.text }]}>FORM</Text>
    </View>
  );
}

const TextAlignmentContext = createContext<'left' | 'center'>('left');

export function useTextAlignment() {
  return useContext(TextAlignmentContext);
}

export function Screen({ title, subtitle, centered = false, children }: PropsWithChildren<{ title: string; subtitle: string; centered?: boolean }>) {
  const palette = usePalette();
  const textAlign = centered ? 'center' : 'left';
  return (
    <TextAlignmentContext.Provider value={textAlign}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: palette.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={100}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ backgroundColor: palette.background }} contentContainerStyle={styles.screen}>
          <View style={{ gap: 8, alignItems: centered ? 'center' : 'stretch' }}>
            <View accessible={false} style={{ width: 36, height: 3, backgroundColor: palette.bronze }} />
            <Text accessibilityRole="header" style={[styles.title, { color: palette.text, textAlign }]}>{title}</Text>
            <Text style={[styles.subtitle, { color: palette.secondary, textAlign }]}>{subtitle}</Text>
          </View>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </TextAlignmentContext.Provider>
  );
}

export function Card({ title, children }: PropsWithChildren<{ title: string }>) {
  const palette = usePalette();
  const textAlign = useTextAlignment();
  return (
    <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.text, borderBottomColor: palette.border, textAlign }]}>{title}</Text>
      {children}
    </View>
  );
}

export function Body({ children }: PropsWithChildren) {
  const palette = usePalette();
  const textAlign = useTextAlignment();
  return <Text style={[styles.body, { color: palette.secondary, textAlign }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 20, paddingBottom: 40 },
  title: { fontSize: 34, fontWeight: '900', letterSpacing: -0.7 },
  subtitle: { fontSize: 16, lineHeight: 24 },
  card: { padding: 18, borderRadius: 10, borderWidth: 1, gap: 12 },
  cardTitle: { fontSize: 22, fontWeight: '800', letterSpacing: -0.3, borderBottomWidth: 1, paddingBottom: 12 },
  body: { fontSize: 16, lineHeight: 25 },
  wordmark: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  plate: { width: 4, borderRadius: 1 },
  brand: { marginLeft: 6, fontSize: 22, fontWeight: '900', letterSpacing: 3 },
});
