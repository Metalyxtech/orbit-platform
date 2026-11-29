import { describe, expect, it } from 'vitest';
import { isNoLogin, noLoginEmail, noLoginWorkosId, shownEmail } from '../src/no-login';

describe('workers without a login', () => {
  it('get a unique placeholder email on the reserved .invalid domain', () => {
    const a = noLoginEmail('1f2e');
    expect(a).toBe('worker-1f2e@no-login.invalid');
    expect(noLoginEmail('9a9b')).not.toBe(a);
    expect(noLoginWorkosId('1f2e')).toBe('nologin|1f2e');
  });
  it('are told apart from real emails', () => {
    expect(isNoLogin('worker-1f2e@no-login.invalid')).toBe(true);
    expect(isNoLogin('WORKER-1@NO-LOGIN.INVALID')).toBe(true);
    expect(isNoLogin('ramesh@hekur.example')).toBe(false);
    expect(isNoLogin('someone@no-login.invalid.example.com')).toBe(false);
    expect(isNoLogin(null)).toBe(false);
  });
  it('show "No login" instead of the placeholder', () => {
    expect(shownEmail('worker-1@no-login.invalid')).toBe('No login');
    expect(shownEmail('a@b.com')).toBe('a@b.com');
  });
});
