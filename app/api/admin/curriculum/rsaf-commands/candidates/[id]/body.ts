const MAX_BODY_CHARS = 8 * 1024;

/** An optional JSON object body; an empty body reads as `{}`. */
export async function readOptionalBody(
  req: Request,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; message: string }> {
  const text = await req.text();
  if (!text.trim()) return { ok: true, value: {} };
  if (text.length > MAX_BODY_CHARS) return { ok: false, message: 'Request body is too large' };
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return { ok: true, value: value as Record<string, unknown> };
    }
  } catch {
    // Answered below.
  }
  return { ok: false, message: 'Request body must be a JSON object' };
}
