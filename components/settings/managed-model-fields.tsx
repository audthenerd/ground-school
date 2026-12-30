'use client';

import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';

import type { SlotCapability } from '@/lib/config/model-slots';
import type { KeyStatus, ManagedModelOption } from '@/lib/model-settings/managed';

import { CredentialStorageHint } from './server-settings';

export const fieldClass =
  'h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60';
export const primaryButton =
  'inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50';
export const secondaryButton =
  'inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50';

export function KeyInput({
  label,
  value,
  onChange,
  placeholder,
  showHint = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  showHint?: boolean;
}) {
  return (
    <div className="grid gap-1">
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{label}</span>
        <input
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          className={fieldClass}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {showHint ? <CredentialStorageHint /> : null}
    </div>
  );
}

export function keyLabel(key: KeyStatus): string {
  if (key.unreadable) return 'Key unreadable, enter it again';
  return key.set ? `Key ${key.mask ?? 'saved'}` : 'No key';
}

export function ModelListInput({
  label,
  models,
  onChange,
  suggestions,
}: {
  label: string;
  models: string[];
  onChange: (models: string[]) => void;
  suggestions: ManagedModelOption[];
}) {
  const listId = useId();
  const [draft, setDraft] = useState('');
  const add = (id: string) => {
    const model = id.trim();
    if (model && !models.includes(model)) onChange([...models, model]);
    setDraft('');
  };
  const unused = suggestions.filter((entry) => !models.includes(entry.id));
  return (
    <div className="grid gap-2 text-sm">
      <label htmlFor={`${listId}-input`} className="font-medium">
        {label}
      </label>
      {models.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {models.map((model) => (
            <li
              key={model}
              className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-1 font-mono text-xs"
            >
              <span className="truncate">{model}</span>
              <button
                type="button"
                aria-label={`Remove ${model}`}
                onClick={() => onChange(models.filter((entry) => entry !== model))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          id={`${listId}-input`}
          list={listId}
          className={fieldClass}
          value={draft}
          placeholder="Model id"
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add(draft);
            }
          }}
        />
        <datalist id={listId}>
          {unused.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </datalist>
        <button
          type="button"
          className={secondaryButton}
          disabled={!draft.trim()}
          onClick={() => add(draft)}
        >
          <Plus className="size-4" /> Add
        </button>
      </div>
      {unused.length > 0 && (
        <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
          {unused.slice(0, 40).map((entry) => (
            <button
              key={entry.id}
              type="button"
              title={entry.name}
              className="rounded border border-dashed border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-muted"
              onClick={() => add(entry.id)}
            >
              + {entry.id}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

async function post(url: string, body: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || data.success === false) {
    throw new Error(
      typeof data.error === 'string' ? data.error : `Request failed (${response.status})`,
    );
  }
  return data;
}

const TEST_ROUTES: Partial<Record<SlotCapability, string>> = {
  chat: '/api/verify-model',
  image: '/api/verify-image-provider',
  video: '/api/verify-video-provider',
  document: '/api/verify-pdf-provider',
};

export function canTest(capability: SlotCapability): boolean {
  return capability === 'tts' || TEST_ROUTES[capability] !== undefined;
}

/** Test a saved provider; TTS plays a short sample unless `silent`. */
export async function testSavedProvider(
  capability: SlotCapability,
  provider: string,
  model?: string,
  { silent = false }: { silent?: boolean } = {},
): Promise<string> {
  if (capability === 'tts') {
    const data = await post('/api/generate/tts', {
      text: 'This is a voice test.',
      audioId: 'preview',
      ttsSpeed: 1,
      previewProvider: provider,
      ...(model ? { previewModel: model } : {}),
    });
    if (typeof data.base64 !== 'string') throw new Error('No audio came back');
    if (silent) return 'Voice sample generated';
    const bytes = Uint8Array.from(atob(data.base64), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(
      new Blob([bytes], { type: `audio/${String(data.format ?? 'mp3')}` }),
    );
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    void audio.play().catch(() => URL.revokeObjectURL(url));
    return 'Voice sample generated';
  }
  await post(TEST_ROUTES[capability]!, { provider, ...(model ? { model } : {}) });
  return 'Connection successful';
}

export async function discoverModels(provider: string): Promise<ManagedModelOption[]> {
  const data = await post('/api/provider/probe-models', { provider });
  const models = (data.models ?? []) as { id: string }[];
  return models.map(({ id }) => ({ id, name: id }));
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
