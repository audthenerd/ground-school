/**
 * Shared HTML layout for Ground School emails.
 *
 * Email clients (Gmail, Outlook, Apple Mail) ignore <style> blocks and most
 * modern CSS, so everything here uses nested tables and inline styles only.
 */

export const EMAIL_COLORS = {
  brand: '#3288c6',
  brandDark: '#246c9f',
  brandTint: '#e7f2f9',
  ink: '#111827',
  muted: '#6b7280',
  border: '#e5e7eb',
  pageBg: '#f3f6f9',
  success: '#15803d',
  successTint: '#dcfce7',
  danger: '#b91c1c',
  dangerTint: '#fee2e2',
} as const;

export const EMAIL_FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif";

const C = EMAIL_COLORS;
const FONT = EMAIL_FONT;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A body paragraph. `html` must already be escaped. */
export function paragraphHtml(html: string, marginBottom = 0): string {
  return `<p style="margin:0 0 ${marginBottom}px;font-family:${FONT};font-size:15px;line-height:1.6;color:${C.ink}">${html}</p>`;
}

export interface EmailBadge {
  label: string;
  tone: 'brand' | 'success' | 'danger';
}

function badgeHtml(badge: EmailBadge): string {
  const [bg, fg] =
    badge.tone === 'success'
      ? [C.successTint, C.success]
      : badge.tone === 'danger'
        ? [C.dangerTint, C.danger]
        : [C.brandTint, C.brandDark];
  return `<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${bg};font-family:${FONT};font-size:12px;font-weight:600;color:${fg}">${escapeHtml(badge.label)}</span>`;
}

function buttonHtml(url: string): string {
  const href = escapeHtml(url);
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0">' +
    `<tr><td align="center" bgcolor="${C.brand}" style="border-radius:8px">` +
    `<a href="${href}" target="_blank" style="display:inline-block;padding:13px 28px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">Back to the classroom &rarr;</a>` +
    '</td></tr></table>' +
    `<p style="margin:16px 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.muted}">` +
    'Button not working? Copy this link into your browser:<br>' +
    `<a href="${href}" style="color:${C.brandDark};word-break:break-all">${href}</a></p>`
  );
}

export interface EmailShellInput {
  /** Hidden inbox preview text (plain text). */
  preheader: string;
  badge: EmailBadge;
  /** Plain-text heading. */
  heading: string;
  /** Plain-text greeting, e.g. "Hi Ada,". */
  greeting: string;
  /** Main content; must already be escaped. */
  bodyHtml: string;
  classroomUrl?: string | null;
}

export function renderEmailShell(input: EmailShellInput): string {
  return [
    `<div style="margin:0;padding:0;background:${C.pageBg}">`,
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(input.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.pageBg}" style="background:${C.pageBg}">`,
    '<tr><td align="center" style="padding:32px 16px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">',

    // Header band
    `<tr><td bgcolor="${C.brand}" style="background:${C.brand};border-radius:12px 12px 0 0;padding:20px 28px">`,
    `<span style="font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#ffffff">Ground School</span>`,
    `<span style="font-family:${FONT};font-size:13px;color:#d6e8f5">&nbsp;&nbsp;&middot;&nbsp;&nbsp;RAiD</span>`,
    '</td></tr>',

    // Card
    `<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${C.border};border-top:0;border-radius:0 0 12px 12px;padding:32px 28px 28px">`,
    badgeHtml(input.badge),
    `<h1 style="margin:16px 0 8px;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:700;color:${C.ink}">${escapeHtml(input.heading)}</h1>`,
    paragraphHtml(escapeHtml(input.greeting), 20),
    input.bodyHtml,
    input.classroomUrl ? buttonHtml(input.classroomUrl) : '',
    '</td></tr>',

    // Footer
    `<tr><td align="center" style="padding:20px 28px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.muted}">`,
    'You’re receiving this because you’re enrolled in a Ground School classroom.',
    '</td></tr>',

    '</table></td></tr></table></div>',
  ].join('');
}
