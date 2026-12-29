const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const;
type LogLevel = keyof typeof LOG_LEVELS;

function getMinLevel(): LogLevel {
  const env = (process.env.LOG_LEVEL ?? 'info').toLowerCase();
  return env in LOG_LEVELS ? (env as LogLevel) : 'info';
}

function isJsonFormat(): boolean {
  return process.env.LOG_FORMAT === 'json';
}

// WebKit stacks list frames only, without the `Name: message` line V8 puts first.
function formatError(error: Error): string {
  const head = `${error.name}: ${error.message}`;
  if (!error.stack) return head;
  return error.stack.startsWith(head) ? error.stack : `${head}\n${error.stack}`;
}

const REDACTED = '[redacted]';
const MAX_KNOWN_SECRETS = 2000;
const SECRETS_KEY = Symbol.for('ground-school.logger.secrets');
const secretHost = globalThis as typeof globalThis & { [SECRETS_KEY]?: Set<string> };

/** Mask `value` wherever it later appears in a log line. Short values are ignored. */
export function redactFromLogs(value: string | undefined): void {
  if (!value || value.length < 8) return;
  const known = (secretHost[SECRETS_KEY] ??= new Set());
  if (known.has(value)) return;
  if (known.size >= MAX_KNOWN_SECRETS) {
    const oldest = known.values().next().value;
    if (oldest !== undefined) known.delete(oldest);
  }
  known.add(value);
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [
    /((?:authorization|x-api-key|api-key|x-goog-api-key|xi-api-key|apiKey|api_key)["']?\s*[:=]\s*["']?)(?!Bearer\b)[^\s"',}&]{8,}/gi,
    `$1${REDACTED}`,
  ],
  [/([?&](?:key|api_key|apikey)=)[^&\s"']+/gi, `$1${REDACTED}`],
];

function redact(message: string): string {
  let result = message;
  const known = secretHost[SECRETS_KEY];
  if (known)
    for (const secret of known)
      if (result.includes(secret)) result = result.split(secret).join(REDACTED);
  for (const [pattern, replacement] of SECRET_PATTERNS)
    result = result.replace(pattern, replacement);
  return result;
}

function formatLine(level: LogLevel, tag: string, args: unknown[]): string {
  const timestamp = new Date().toISOString();
  const upperLevel = level.toUpperCase();
  const msg = redact(
    args
      .map((a) =>
        a instanceof Error ? formatError(a) : typeof a === 'string' ? a : JSON.stringify(a),
      )
      .join(' '),
  );

  if (isJsonFormat()) {
    return JSON.stringify({ timestamp, level: upperLevel, tag, message: msg });
  }
  return `[${timestamp}] [${upperLevel}] [${tag}] ${msg}`;
}

export function createLogger(tag: string) {
  const emit = (level: LogLevel, args: unknown[]) => {
    if (LOG_LEVELS[level] < LOG_LEVELS[getMinLevel()]) return;

    const line = formatLine(level, tag, args);

    // Console output
    const fn =
      level === 'debug'
        ? console.debug
        : level === 'warn'
          ? console.warn
          : level === 'error'
            ? console.error
            : console.log;
    fn(line);
  };

  return {
    debug: (...args: unknown[]) => emit('debug', args),
    info: (...args: unknown[]) => emit('info', args),
    warn: (...args: unknown[]) => emit('warn', args),
    error: (...args: unknown[]) => emit('error', args),
  };
}
