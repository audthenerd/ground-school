/**
 * GET /api/admin/prompt-settings — current Ground School prompt defaults.
 * PUT /api/admin/prompt-settings — save or reset one prompt default.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import {
  GENERATION_SYSTEM_BRIEF_ID,
  getPromptSettings,
  isPromptSettingId,
  parsePromptText,
  PROMPT_TEXT_MAX_CHARS,
  refreshGenerationSystemPromptCache,
  resetPromptSetting,
  setPromptSetting,
  SORTIE_REQUIREMENT_MAX_CHARS,
  validatePromptSettingText,
} from '@/lib/server/prompt-settings';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);
    const settings = await getPromptSettings();
    return NextResponse.json(settings, { headers: responseHeaders });
  });
}

export async function PUT(req: NextRequest) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async (principal, responseHeaders) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(responseHeaders);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_json' },
        { status: 400, headers: responseHeaders },
      );
    }

    const record =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
    const promptId = record?.promptId;
    if (!isPromptSettingId(promptId)) {
      return NextResponse.json(
        { error: 'invalid_prompt_id' },
        { status: 400, headers: responseHeaders },
      );
    }

    try {
      if (record?.reset === true) {
        const setting = await resetPromptSetting(promptId);
        if (promptId === GENERATION_SYSTEM_BRIEF_ID) {
          await refreshGenerationSystemPromptCache();
        }
        return NextResponse.json(setting, { headers: responseHeaders });
      }

      const maxChars = promptId.startsWith('sortie-requirement:')
        ? SORTIE_REQUIREMENT_MAX_CHARS
        : PROMPT_TEXT_MAX_CHARS;
      const text = parsePromptText(record?.text, maxChars);
      if (text == null) {
        return NextResponse.json(
          { error: 'invalid_prompt_text' },
          { status: 400, headers: responseHeaders },
        );
      }
      const validation = validatePromptSettingText(promptId, text);
      if (!validation.ok) {
        return NextResponse.json(
          { error: validation.error },
          { status: 400, headers: responseHeaders },
        );
      }

      const setting = await setPromptSetting(promptId, text, principal.ownerId);
      if (promptId === GENERATION_SYSTEM_BRIEF_ID) {
        await refreshGenerationSystemPromptCache();
      }
      return NextResponse.json(setting, { headers: responseHeaders });
    } catch (error) {
      console.warn('[prompt-settings] failed to save prompt', error);
      return NextResponse.json({ error: 'save_failed' }, { status: 500, headers: responseHeaders });
    }
  });
}
