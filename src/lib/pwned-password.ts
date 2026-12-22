import * as Crypto from 'expo-crypto';

const RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const TIMEOUT_MS = 4000;

export const PWNED_PASSWORD_MESSAGE =
  'This password has shown up in a data breach, so it’s easy for others to guess. Choose a different one.';

/**
 * Checks a new password against HaveIBeenPwned's Pwned Passwords list, standing in for Supabase's leaked password
 * protection, which needs the Pro plan (HAN-67). Only the first 5 characters of the password's SHA-1 hash leave the
 * device (k-anonymity), and the padded reply hides which range was asked for. Fails open: if the service is slow or
 * unreachable this returns false, so an outage can't block sign-up or a password reset.
 */
export async function isPwnedPassword(password: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const hash = (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA1, password)).toUpperCase();
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    const response = await fetchImpl(RANGE_URL + prefix, {
      headers: { 'Add-Padding': 'true' },
      signal: controller.signal,
    });
    if (!response.ok) return false;
    return rangeContains(await response.text(), suffix);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** True when the range reply lists `suffix` with a non-zero count (padding lines have a count of 0). */
export function rangeContains(body: string, suffix: string): boolean {
  for (const line of body.split('\n')) {
    const [lineSuffix, count] = line.trim().split(':');
    if (lineSuffix?.toUpperCase() === suffix && Number(count) > 0) return true;
  }
  return false;
}
