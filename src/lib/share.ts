import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { Platform, Share } from 'react-native';

/**
 * Where shared links point (HAN-178): the landing site, which app.json claims for /p/* and /s/* (universal links and
 * App Links). Where Stashtag is installed the link opens it; anywhere else, a page that offers the app. Must match the
 * host in app.json and landing/public/.well-known (app-links.test.ts checks).
 */
export const SHARE_ORIGIN = 'https://stashtag.ai';

/** Link to a shared list (HAN-50): `/s/<token>`. The web app's own origin on web. */
export function shareUrl(token: string, origin = SHARE_ORIGIN): string {
  return linkTo(`s/${token}`, origin);
}

/** Link to one shared post (HAN-174), built the same way as a list's: `/p/<token>`. */
export function postShareUrl(token: string, origin = SHARE_ORIGIN): string {
  return linkTo(`p/${token}`, origin);
}

function linkTo(path: string, origin: string): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return `${window.location.origin}/${path}`;
  if (origin) return `${origin.replace(/\/+$/, '')}/${path}`;
  return Linking.createURL(path);
}

/**
 * The text sent through the share sheet: the list's name and the link, nothing from the list itself (HAN-68).
 * The message gets forwarded, so the items stay behind the link, which opens only for the people the owner added.
 */
export function shareMessage(category: string, list: string, url: string): string {
  return `${category} › ${list} on Stashtag: ${url}`;
}

/** The text sent with a shared post: what it's about (its first item, if any) and the link. */
export function postShareMessage(title: string | null, url: string): string {
  return title ? `${title} on Stashtag: ${url}` : `A post on Stashtag: ${url}`;
}

/**
 * Opens the system share sheet. Browsers without the Web Share API get the text copied instead.
 * Resolves to what happened so the caller can announce it.
 */
export async function openShareSheet(message: string, title: string): Promise<'shared' | 'copied' | 'dismissed'> {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && !navigator.share) {
    await Clipboard.setStringAsync(message);
    return 'copied';
  }
  try {
    const result = await Share.share({ message, title });
    return result.action === Share.dismissedAction ? 'dismissed' : 'shared';
  } catch (e) {
    // Web: closing the browser's share sheet rejects with AbortError.
    if ((e as Error).name === 'AbortError') return 'dismissed';
    throw e;
  }
}

const PENDING_KEY = 'stashtag.pendingShare';

/** Remembers a shared list someone wanted to add before signing in, so the app can reopen it afterwards. */
export const pendingShare = {
  set: (token: string) => AsyncStorage.setItem(PENDING_KEY, token),
  /** Returns the saved token once, clearing it. */
  async take(): Promise<string | null> {
    const token = await AsyncStorage.getItem(PENDING_KEY);
    if (token) await AsyncStorage.removeItem(PENDING_KEY);
    return token;
  },
};

const PENDING_POST_KEY = 'stashtag.pendingSharedPost';

/** A shared post someone tapped Stash it on before signing in (HAN-174), so the app can reopen it afterwards. */
export const pendingSharedPost = {
  set: (token: string) => AsyncStorage.setItem(PENDING_POST_KEY, token),
  /** Returns the saved token once, clearing it. */
  async take(): Promise<string | null> {
    const token = await AsyncStorage.getItem(PENDING_POST_KEY);
    if (token) await AsyncStorage.removeItem(PENDING_POST_KEY);
    return token;
  },
};
