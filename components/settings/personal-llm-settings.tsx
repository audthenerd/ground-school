'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus, Trash2 } from 'lucide-react';

import { useAuthSession } from '@/lib/hooks/use-auth-session';
import type { ApplyChange, ModelSettingsView } from '@/lib/model-settings/client';
import {
  MODEL_CONFIG_LIMITS,
  PERSONAL_PROVIDER_PREFIX,
  type ManagedModelOption,
  type PersonalLlmView,
} from '@/lib/model-settings/managed';

import {
  discoverModels,
  errorText,
  fieldClass,
  KeyInput,
  keyLabel,
  ModelListInput,
  primaryButton,
  secondaryButton,
  testSavedProvider,
} from './managed-model-fields';

type Change = Parameters<ApplyChange>[0];
type Save = (change: Change) => Promise<boolean>;
type PersonalProvider = PersonalLlmView['providers'][number];

function ProviderForm({
  personal,
  provider,
  busy,
  save,
  onDone,
}: {
  personal: PersonalLlmView;
  provider?: PersonalProvider;
  busy: boolean;
  save: Save;
  onDone: () => void;
}) {
  const [presetId, setPresetId] = useState(provider?.preset ?? personal.presets[0]?.id ?? '');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<string[]>(
    provider?.models ?? personal.presets[0]?.models.slice(0, 1).map((model) => model.id) ?? [],
  );
  const [discovered, setDiscovered] = useState<ManagedModelOption[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const preset = personal.presets.find((entry) => entry.id === presetId);
  const suggestions = [...discovered, ...(preset?.models ?? [])].filter(
    (entry, index, all) => all.findIndex((other) => other.id === entry.id) === index,
  );

  const submit = async () => {
    let id = provider?.id ?? `${PERSONAL_PROVIDER_PREFIX}${presetId}`;
    if (!provider) {
      const base = id;
      for (let n = 2; personal.providers.some((entry) => entry.id === id); n++) id = `${base}-${n}`;
    }
    const ok = await save({
      kind: 'provider',
      id,
      preset: presetId,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      models,
    });
    if (ok) {
      setApiKey('');
      onDone();
    }
  };

  return (
    <form
      data-testid="personal-provider-form"
      className="grid gap-3 rounded-lg border border-border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {provider ? (
        <p className="text-sm font-semibold">Edit {provider.presetName}</p>
      ) : (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Provider</span>
          <select
            className={fieldClass}
            value={presetId}
            onChange={(event) => {
              const next = personal.presets.find((entry) => entry.id === event.target.value);
              setPresetId(event.target.value);
              setModels(next?.models.slice(0, 1).map((model) => model.id) ?? []);
            }}
          >
            {personal.presets.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <KeyInput
        label={provider ? 'Replace API key' : 'API key'}
        value={apiKey}
        placeholder={provider ? 'Leave blank to keep the saved key' : ''}
        onChange={setApiKey}
      />
      <ModelListInput
        label="Models"
        models={models}
        onChange={setModels}
        suggestions={suggestions}
      />
      {provider?.usable && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            className={secondaryButton}
            onClick={async () => {
              setNote('Looking up models…');
              try {
                const found = await discoverModels(provider.id);
                setDiscovered(found);
                setNote(`${found.length} models found`);
              } catch (error) {
                setNote(errorText(error));
              }
            }}
          >
            Find available models
          </button>
          {note && <span className="text-xs text-muted-foreground">{note}</span>}
        </div>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          className={primaryButton}
          disabled={busy || !models.length || (!provider && !apiKey.trim())}
        >
          Save
        </button>
        <button type="button" className={secondaryButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ProviderItem({
  provider,
  editable,
  busy,
  save,
  onEdit,
}: {
  provider: PersonalProvider;
  editable: boolean;
  busy: boolean;
  save: Save;
  onEdit: () => void;
}) {
  const [result, setResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await testSavedProvider('chat', provider.id, provider.models[0]));
    } catch (error) {
      setResult(errorText(error));
    } finally {
      setTesting(false);
    }
  };
  return (
    <li
      data-testid={`personal-provider-${provider.id}`}
      className="grid gap-2 rounded-lg border border-border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{provider.presetName}</p>
          <p className="text-xs text-muted-foreground">
            {keyLabel(provider.key)} · {provider.models.join(', ')}
          </p>
          {!provider.usable && (
            <p className="text-xs text-destructive">Not available right now. You can remove it.</p>
          )}
        </div>
        <div className="flex gap-2">
          {provider.usable && (
            <button
              type="button"
              className={secondaryButton}
              disabled={testing}
              onClick={() => void test()}
            >
              {testing && <Loader2 className="size-4 animate-spin" />} Test
            </button>
          )}
          {editable && (
            <button type="button" className={secondaryButton} disabled={busy} onClick={onEdit}>
              Edit
            </button>
          )}
          <button
            type="button"
            aria-label={`Remove ${provider.presetName}`}
            className={secondaryButton}
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Remove ${provider.presetName} and its key?`)) {
                void save({ kind: 'remove-provider', id: provider.id });
              }
            }}
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      </div>
      {result && (
        <p role="status" className="text-xs text-muted-foreground">
          {result}
        </p>
      )}
    </li>
  );
}

export function PersonalLlmSettings({
  view,
  apply,
}: {
  view: ModelSettingsView;
  apply: ApplyChange;
}) {
  const personal = view.personal!;
  const { session } = useAuthSession();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save: Save = async (change) => {
    setBusy(true);
    setError(null);
    const result = await apply(change, view);
    setBusy(false);
    if (!result.ok) setError(result.message);
    return result.ok;
  };

  const choices = personal.providers
    .filter((provider) => provider.usable)
    .flatMap((provider) =>
      provider.models.map((model) => ({
        ref: `${provider.id}:${model}`,
        label: `${provider.presetName} / ${model}`,
      })),
    );
  const choose = (model: string, fallback?: string) =>
    void save(
      model
        ? {
            kind: 'slots',
            set: { classroom: fallback && fallback !== model ? { model, fallback } : model },
          }
        : { kind: 'slots', clear: ['classroom'] },
    );
  const canAdd =
    personal.enabled &&
    personal.secretReady &&
    personal.presets.length > 0 &&
    personal.providers.length < MODEL_CONFIG_LIMITS.personalProviders;
  const editingProvider = personal.providers.find((provider) => provider.id === editing);

  return (
    <div data-testid="personal-llm-settings" className="grid max-w-2xl gap-5">
      {session?.authenticated && session.isAdmin && (
        <Link href="/admin/models" className="text-sm font-medium text-primary underline">
          Manage the shared models
        </Link>
      )}

      {personal.enabled ? (
        <>
          <p className="text-sm text-muted-foreground">
            Use your own API key for your classroom chat. When you do, your chat messages and the
            lesson content they refer to are sent to the provider you choose, under your account
            with them. Quizzes and grading always use the shared model.
          </p>
          <div className="grid gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Chat model</span>
              <select
                data-testid="personal-chat-model"
                className={fieldClass}
                disabled={busy}
                value={personal.selected ?? ''}
                onChange={(event) => choose(event.target.value, personal.fallback)}
              >
                <option value="">
                  Shared default{personal.sharedModel ? ` (${personal.sharedModel})` : ''}
                </option>
                {choices.map((choice) => (
                  <option key={choice.ref} value={choice.ref}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            {personal.selected && choices.length > 1 && (
              <label className="grid gap-1 text-sm">
                <span className="font-medium">Fallback</span>
                <select
                  className={fieldClass}
                  disabled={busy}
                  value={personal.fallback ?? ''}
                  onChange={(event) => choose(personal.selected!, event.target.value || undefined)}
                >
                  <option value="">No fallback</option>
                  {choices
                    .filter((choice) => choice.ref !== personal.selected)
                    .map((choice) => (
                      <option key={choice.ref} value={choice.ref}>
                        {choice.label}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          An administrator manages the models
          {personal.sharedModel ? `. Chat uses ${personal.sharedModel}` : ''}.
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {personal.providers.length > 0 && (
        <ul className="grid gap-2">
          {personal.providers.map((provider) => (
            <ProviderItem
              key={provider.id}
              provider={provider}
              busy={busy}
              save={save}
              editable={
                personal.enabled &&
                personal.secretReady &&
                personal.presets.some((preset) => preset.id === provider.preset)
              }
              onEdit={() => setEditing(provider.id)}
            />
          ))}
        </ul>
      )}

      {editing ? (
        <ProviderForm
          key={editing}
          personal={personal}
          provider={editingProvider}
          busy={busy}
          save={save}
          onDone={() => setEditing(null)}
        />
      ) : canAdd ? (
        <div>
          <button type="button" className={primaryButton} onClick={() => setEditing('__new')}>
            <Plus className="size-4" /> Add personal provider
          </button>
        </div>
      ) : null}
    </div>
  );
}
