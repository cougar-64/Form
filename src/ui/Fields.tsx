import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { usePalette, useTextAlignment } from './Screen';

export function Action({ title, onPress, disabled = false, secondary = false }: {
  title: string; onPress: () => void; disabled?: boolean; secondary?: boolean;
}) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, { borderColor: disabled ? p.border : secondary ? p.fieldBorder : p.accent,
        backgroundColor: disabled ? p.disabled : secondary ? p.card : p.accent, opacity: pressed ? 0.8 : 1 }]}>
      <Text style={{ color: disabled ? p.secondary : secondary ? p.text : p.onAccent, fontSize: 17, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const p = usePalette();
  const textAlign = useTextAlignment();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: p.secondary, fontSize: 15, fontWeight: '600', textAlign }}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={p.secondary} keyboardAppearance="dark" {...props}
        style={[styles.input, { color: p.text, backgroundColor: p.input, borderColor: p.fieldBorder, textAlign }, props.multiline && { minHeight: 100, textAlignVertical: 'top' }, props.style]} />
    </View>
  );
}

export function Choices<T extends string>({ label, value, options, onChange, disabled = false }: {
  label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; disabled?: boolean;
}) {
  const p = usePalette();
  const textAlign = useTextAlignment();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 8 }}>
      <Text style={{ color: p.text, fontSize: 16, fontWeight: '600', textAlign }}>{label}</Text>
      {options.map((option) => (
        <Pressable key={option.value} accessibilityRole="radio" accessibilityLabel={option.label}
          accessibilityState={{ checked: value === option.value, disabled }} disabled={disabled} onPress={() => onChange(option.value)}
          style={[styles.button, { borderColor: value === option.value ? p.bronze : p.fieldBorder, backgroundColor: value === option.value ? p.selected : p.card, opacity: disabled ? 0.65 : 1 }]}>
          <Text style={{ fontSize: 16, fontWeight: value === option.value ? '700' : '500', color: p.text, textAlign }}>{value === option.value ? '✓ ' : ''}{option.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Message({ text }: { text: string }) {
  const p = usePalette();
  const textAlign = useTextAlignment();
  return <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: p.text, fontSize: 17, fontWeight: '600', textAlign }}>{text}</Text>;
}

const styles = StyleSheet.create({
  button: { minHeight: 50, justifyContent: 'center', padding: 14, borderWidth: 1, borderRadius: 8 },
  input: { minHeight: 50, padding: 12, borderRadius: 6, borderWidth: 1, fontSize: 17, fontVariant: ['tabular-nums'] },
});
