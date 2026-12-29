import { describe, expect, it } from 'vitest';
import { enabledLocales } from '@/lib/i18n/locales';
import { matchLocale, resolveRequestLocale } from '@/lib/i18n/resolve-locale';

it('offers English only', () => {
  expect(enabledLocales).toEqual(['en-US']);
});

describe('matchLocale', () => {
  it('matches enabled tags, ignoring case and region', () => {
    expect(matchLocale('EN-us')).toBe('en-US');
    expect(matchLocale('en-GB')).toBe('en-US');
  });

  it('matches nothing for translated but disabled locales', () => {
    expect(matchLocale('zh-CN')).toBeUndefined();
    expect(matchLocale('ja')).toBeUndefined();
  });

  it('matches nothing for unsupported or empty tags', () => {
    expect(matchLocale('xx-YY')).toBeUndefined();
    expect(matchLocale('e')).toBeUndefined();
    expect(matchLocale(' ')).toBeUndefined();
    expect(matchLocale(null)).toBeUndefined();
  });
});

describe('resolveRequestLocale', () => {
  it('is English even with an older cookie or a browser in another language', () => {
    expect(resolveRequestLocale({ cookie: 'zh-CN', acceptLanguage: 'ja,zh;q=0.8' })).toBe('en-US');
    expect(resolveRequestLocale({ acceptLanguage: 'zh-CN,en;q=0.5' })).toBe('en-US');
    expect(resolveRequestLocale({})).toBe('en-US');
  });
});
