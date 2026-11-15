import { describe, expect, it } from 'vitest';
import { parseAuthLink } from './authLink';

describe('parseAuthLink', () => {
  it('reads a recovery link', () => {
    const link = parseAuthLink('#access_token=aaa&refresh_token=bbb&type=recovery&expires_in=3600');
    expect(link).toEqual({
      present: true,
      type: 'recovery',
      accessToken: 'aaa',
      refreshToken: 'bbb',
      error: null,
    });
  });

  it('reads a sign-up confirmation link', () => {
    const link = parseAuthLink('#access_token=aaa&refresh_token=bbb&type=signup');
    expect(link.present).toBe(true);
    expect(link.type).toBe('signup');
  });

  it('turns an expired link into a message', () => {
    const link = parseAuthLink('#error=access_denied&error_code=otp_expired&error_description=x');
    expect(link.present).toBe(true);
    expect(link.accessToken).toBeNull();
    expect(link.error).toMatch(/expired/);
  });

  it('shows the description of another error', () => {
    expect(parseAuthLink('#error=server_error&error_description=Something+odd').error).toBe(
      'Something odd',
    );
  });

  it('leaves an ordinary hash alone', () => {
    for (const hash of ['', '#', '#reviews', '#pay']) {
      const link = parseAuthLink(hash);
      expect(link.present).toBe(false);
      expect(link.error).toBeNull();
      expect(link.accessToken).toBeNull();
    }
  });
});
