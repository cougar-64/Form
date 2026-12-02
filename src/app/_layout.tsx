import { Suspense, useEffect } from 'react';
import { ActivityIndicator, Appearance } from 'react-native';
import { DarkTheme, ThemeProvider, Stack, type ErrorBoundaryProps } from 'expo-router';
import { SQLiteProvider, type SQLiteDatabase } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { migrateDatabase } from '../data/migrations';
import { initializeSchedule } from '../data/schedule';
import { Body, Screen } from '../ui/Screen';
import { Action } from '../ui/Fields';
import { palette } from '../ui/theme';

const navigationTheme = { ...DarkTheme, colors: { ...DarkTheme.colors,
  primary: palette.bronze, background: palette.background, card: palette.card,
  text: palette.text, border: palette.border, notification: palette.accent,
} };

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <Screen title="Unable to open Form" subtitle="Your saved data has not been reset.">
      <Body>Form could not initialize. If this follows an app downgrade, install the newer version before retrying.</Body>
      <Action title="Try again" onPress={() => { void retry(); }} />
    </Screen>
  );
}

async function initializeDatabase(database: SQLiteDatabase) {
  await migrateDatabase(database);
  await initializeSchedule(database);
}

export default function RootLayout() {
  useEffect(() => {
    Appearance.setColorScheme('dark');
    return () => Appearance.setColorScheme('unspecified');
  }, []);
  return (
    <ThemeProvider value={navigationTheme}>
      <Suspense fallback={<Screen title="Form" subtitle="Opening your local data…"><ActivityIndicator color={palette.bronze} accessibilityLabel="Loading Form" /></Screen>}>
        <SQLiteProvider databaseName="form.db" onInit={initializeDatabase} useSuspense>
          <Stack screenOptions={{ headerStyle: { backgroundColor: palette.background }, headerTintColor: palette.bronze,
            headerTitleStyle: { color: palette.text, fontWeight: '700' }, headerShadowVisible: false,
            headerBackTitle: 'Back',
            contentStyle: { backgroundColor: palette.background } }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="templates" options={{ title: 'Weekly templates' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
            <Stack.Screen name="log/[id]" options={{ title: 'Actual sets', headerBackTitle: 'Workout' }} />
            <Stack.Screen name="session/[id]" options={{ title: 'Recorded workout', headerBackTitle: 'Plan' }} />
            <Stack.Screen name="plan/[date]" options={{ title: 'Planned workout', headerBackTitle: 'Calendar' }} />
            <Stack.Screen name="workout/[weekday]" options={{ title: 'Workout builder', headerBackTitle: 'Templates' }} />
          </Stack>
          <StatusBar style="light" />
        </SQLiteProvider>
      </Suspense>
    </ThemeProvider>
  );
}
