import { describe, expect, it } from 'vitest';

import { isEmailConfigured, resolveSmtpConfig } from '@/lib/server/email/mailer';

describe('resolveSmtpConfig', () => {
  it('is disabled without credentials', () => {
    expect(resolveSmtpConfig({})).toBeUndefined();
    expect(resolveSmtpConfig({ SMTP_USER: 'a@gmail.com' })).toBeUndefined();
    expect(isEmailConfigured({ SMTP_APP_PASSWORD: 'x' })).toBe(false);
  });

  it('strips spaces from the app password and uses the address as From', () => {
    const config = resolveSmtpConfig({
      SMTP_USER: ' a@gmail.com ',
      SMTP_APP_PASSWORD: 'abcd efgh ijkl mnop',
    });
    expect(config).toEqual({ user: 'a@gmail.com', pass: 'abcdefghijklmnop', from: 'a@gmail.com' });
  });

  it('adds a display name to From when EMAIL_FROM is set', () => {
    const config = resolveSmtpConfig({
      SMTP_USER: 'a@gmail.com',
      SMTP_APP_PASSWORD: 'pw',
      EMAIL_FROM: 'Ground "School"',
    });
    expect(config?.from).toBe('"Ground School" <a@gmail.com>');
  });
});
