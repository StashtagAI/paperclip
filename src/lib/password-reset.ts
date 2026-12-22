/**
 * Matches the project's Auth setting (Sign In / Providers → Email → Minimum password length); sign-up and the
 * new-password screen both check it before calling the server. Change both together. Sign-in doesn't check it, so
 * accounts made under the old minimum of 6 still work (HAN-67).
 */
export const MIN_PASSWORD_LENGTH = 12;

/** Supabase lets one address request a reset email about once a minute; the "Send again" button waits the same. */
export const RESEND_COOLDOWN_SECONDS = 60;

/** Error for the new-password form, or null when it can be submitted. */
export function newPasswordError(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password !== confirm) return 'The two passwords don’t match.';
  return null;
}

/**
 * Shown after a reset request whether or not the address has an account, so the form can't be used to find out who
 * has signed up.
 */
export function resetSentMessage(email: string) {
  return `If ${email} has an account, we’ve emailed it a link and a code. Open the link on this device, or enter the code below.`;
}
