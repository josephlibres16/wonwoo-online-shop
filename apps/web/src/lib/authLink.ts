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

export function parseAuthLink(hash: string): AuthLink {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const code = params.get('error_code');
  let error: string | null = null;
  if (code || params.get('error')) {
    error =
      code === 'otp_expired'
        ? 'This link has expired or was already used. Request a new one.'
        : (params.get('error_description')?.replace(/\+/g, ' ') ?? 'This link is not valid.');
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
