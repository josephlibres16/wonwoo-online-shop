import { describe, expect, it } from 'vitest';
import { passwordSchema } from '@wonwoo/shared';
import { parseAuthLink, throwawayPassword } from './authLink';

describe('throwawayPassword', () => {
  it('meets the password rules and is never the same twice', () => {
    const a = throwawayPassword();
    expect(passwordSchema.safeParse(a).success).toBe(true);
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(throwawayPassword()).not.toBe(a);
  });
});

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

  it('never shows the text the link carries (anyone can write it)', () => {
    const link = parseAuthLink(
      '#error=x&error_description=Your+account+is+locked.+Pay+a+fee+to+GCash+09170000000',
    );
    expect(link.error).toBe('This link is not valid. Request a new one.');
    expect(link.error).not.toMatch(/GCash|locked/);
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
