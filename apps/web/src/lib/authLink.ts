// Parsing of what a Supabase Auth email link leaves in the URL hash. Pure, so it is unit-tested.

export interface AuthLink {
  /** The hash carried auth data (tokens or an error) and must be wiped from the address bar. */
  present: boolean;
  /** signup, recovery, email_change, invite, magiclink… or null. */
  type: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  /** A message for an expired, used or otherwise refused link; null when the link is fine. */
  error: string | null;
}

// Fixed messages only: the text in the link (error_description) is never shown, because anyone can
// write a link to this site with their own "message" in it (security review X9).
const LINK_ERRORS: Record<string, string> = {
  otp_expired: 'This link has expired or was already used. Request a new one.',
};

export function parseAuthLink(hash: string): AuthLink {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const code = params.get('error_code');
  let error: string | null = null;
  if (code || params.get('error')) {
    error = LINK_ERRORS[code ?? ''] ?? 'This link is not valid. Request a new one.';
  }
  const accessToken = params.get('access_token');
  return {
    present: !!accessToken || !!error || params.has('refresh_token'),
    type: params.get('type'),
    accessToken,
    refreshToken: params.get('refresh_token'),
    error,
  };
}

/**
 * The password sent with a sign-up. Nobody knows or keeps it: the person chooses their real password
 * from the confirmation link (security review X1). Meets the password rules (letters and a digit).
 */
export function throwawayPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  // 64 hex characters + "a1": under bcrypt's 72-byte limit, always a letter and a digit.
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') + 'a1';
}
