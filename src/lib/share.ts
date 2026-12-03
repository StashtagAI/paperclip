import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { Platform, Share } from 'react-native';

/**
 * Link to a shared list (HAN-50). The web app's own origin on web; on a phone, the deployed web app when
 * EXPO_PUBLIC_WEB_URL is set (opens for anyone), else the app's scheme (opens only where Stashtag is installed).
 */
export function shareUrl(token: string, webUrl = process.env.EXPO_PUBLIC_WEB_URL): string {
  return linkTo(`s/${token}`, webUrl);
}

/** Link to one shared post (HAN-174), built the same way as a list's: `/p/<token>`. */
export function postShareUrl(token: string, webUrl = process.env.EXPO_PUBLIC_WEB_URL): string {
  return linkTo(`p/${token}`, webUrl);
}

function linkTo(path: string, webUrl: string | undefined): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return `${window.location.origin}/${path}`;
  if (webUrl) return `${webUrl.replace(/\/+$/, '')}/${path}`;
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
