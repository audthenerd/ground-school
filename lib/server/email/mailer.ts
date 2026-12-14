/**
 * Outbound email through Gmail SMTP (nodemailer).
 *
 * Configure with `SMTP_USER` (the Gmail address) and `SMTP_APP_PASSWORD` (a
 * Google app password; requires 2-step verification). When either is missing
 * sending is disabled: {@link sendMail} resolves to `false` without throwing.
 */
import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

interface SmtpConfig {
  user: string;
  pass: string;
  from: string;
}

let cachedTransport: { key: string; transport: Transporter } | undefined;
let warnedUnconfigured = false;

type EnvLike = Readonly<Record<string, string | undefined>>;

export function resolveSmtpConfig(env: EnvLike = process.env): SmtpConfig | undefined {
  const user = env.SMTP_USER?.trim();
  // Google shows app passwords in groups separated by spaces; strip them.
  const pass = env.SMTP_APP_PASSWORD?.replace(/\s+/g, '');
  if (!user || !pass) return undefined;
  const fromName = env.EMAIL_FROM?.trim();
  return { user, pass, from: fromName ? `"${fromName.replace(/"/g, '')}" <${user}>` : user };
}

export function isEmailConfigured(env: EnvLike = process.env): boolean {
  return resolveSmtpConfig(env) !== undefined;
}

function getTransport(config: SmtpConfig): Transporter {
  const key = `${config.user}:${config.pass}`;
  if (cachedTransport?.key === key) return cachedTransport.transport;
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: config.user, pass: config.pass },
  });
  cachedTransport = { key, transport };
  return transport;
}

/**
 * Send one email. Returns `true` when handed to the SMTP server, `false` when
 * email is not configured. Throws on SMTP errors so callers can retry later.
 */
export async function sendMail(message: MailMessage): Promise<boolean> {
  const config = resolveSmtpConfig();
  if (!config) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.info('[email] SMTP_USER / SMTP_APP_PASSWORD not set; emails are disabled');
    }
    return false;
  }
  await getTransport(config).sendMail({
    from: config.from,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  return true;
}

/** Test hook: drop the cached transport and the one-time warning. */
export function resetMailerForTests(): void {
  cachedTransport = undefined;
  warnedUnconfigured = false;
}
