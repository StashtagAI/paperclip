import '@/global.css';
// Defines the background geofencing task; must load before the app can be woken for it (HAN-43).
import '@/lib/nudge-service';

import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { ShareIntentProvider } from 'expo-share-intent';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { LockScreen } from '@/components/lock-screen';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ToastProvider } from '@/components/toast';
import { Spacing } from '@/constants/theme';
import { ColorSchemeProvider, useColorScheme, useSchemePreference } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { AppLockProvider, useAppLock } from '@/lib/app-lock';
import { AuthProvider, useAuth, useRecovering } from '@/lib/auth';
import { supabaseConfigured } from '@/lib/supabase';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    // Share sheet entry (expo-share-intent); disabled on web by the library.
    <ShareIntentProvider>
      <ColorSchemeProvider>
        <ThemedRoot />
      </ColorSchemeProvider>
    </ShareIntentProvider>
  );
}

function ThemedRoot() {
  const colorScheme = useColorScheme();
  const theme = useTheme();
  const base = colorScheme === 'dark' ? DarkTheme : DefaultTheme;
  // Our tokens, not the navigator's stock near-black / white, so screen transitions don't flash another colour (HAN-78).
  const navTheme = {
    ...base,
    colors: {
      ...base.colors,
      primary: theme.tint,
      background: theme.background,
      card: theme.backgroundElement,
      text: theme.text,
      border: theme.border,
      notification: theme.danger,
    },
  };
  return (
    <ThemeProvider value={navTheme}>
      <AuthProvider>
        <AppLockProvider>
          <ToastProvider>
            <RootStack />
          </ToastProvider>
          {/* After the toasts, so the lock screen covers them too. */}
          <LockOverlay />
        </AppLockProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

function RootStack() {
  const { session, loading: authLoading } = useAuth();
  const recovering = useRecovering();
  // Wait for the saved appearance too, so the first frame is already in the user's chosen theme.
  const { ready } = useSchemePreference();
  // And for the saved Face ID setting, so a locked app never shows a frame of the stash.
  const lock = useAppLock();
  const loading = authLoading || !ready || !lock.ready;
  const covered = lock.locked || lock.covered;

  useEffect(() => {
    if (!loading) SplashScreen.hideAsync();
  }, [loading]);

  if (!supabaseConfigured) return <SetupNeeded />;
  if (loading) return null;

  // The stack stays mounted under the lock screen, so unlocking returns to the same place. It is hidden from
  // VoiceOver/TalkBack meanwhile, so focus can't reach the stash behind the lock.
  return (
    <View
      style={styles.fill}
      accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      aria-hidden={covered}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={!!session && !recovering}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={!session}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        {/* Signed in by a password-reset link or code: set the new password before anything else (HAN-70). */}
        <Stack.Protected guard={!!session && recovering}>
          <Stack.Screen name="reset-password" />
        </Stack.Protected>
        <Stack.Screen name="auth/callback" />
        {/* A friend's shared list opens signed in or out (HAN-50). */}
        <Stack.Screen name="s/[token]" />
        {/* So does a shared post, for anyone with the link (HAN-174). */}
        <Stack.Screen name="p/[token]" />
      </Stack>
    </View>
  );
}

function LockOverlay() {
  const { locked, covered } = useAppLock();
  return locked || covered ? <LockScreen prompt={locked} /> : null;
}

function SetupNeeded() {
  return (
    <ThemedView style={styles.setup}>
      <View style={styles.setupBody}>
        <ThemedText type="subtitle">Supabase not configured</ThemedText>
        <ThemedText themeColor="textSecondary">
          Copy .env.example to .env.local, set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY, then restart
          `npx expo start`.
        </ThemedText>
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  setup: { flex: 1, justifyContent: 'center', padding: Spacing.four },
  setupBody: { gap: Spacing.two, maxWidth: 480, alignSelf: 'center' },
});
