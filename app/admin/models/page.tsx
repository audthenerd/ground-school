'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Cpu, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';

import { AdminSetupChecklist } from '@/components/admin/admin-setup-checklist';
import { EncryptionKeyNotice } from '@/components/admin/encryption-key-notice';
import { FoundServicesCard } from '@/components/admin/found-services-card';
import {
  canTest,
  discoverModels,
  errorText,
  fieldClass,
  KeyInput,
  keyLabel,
  ModelListInput,
  primaryButton,
  secondaryButton,
  testSavedProvider,
} from '@/components/settings/managed-model-fields';
import { primaryCapability, type SetupCheck } from '@/lib/admin/setup';
import type { ConfiguredTTSVoice } from '@/lib/audio/types';
import type { SlotCapability, SlotId } from '@/lib/config/model-slots';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { modelSettingsClient } from '@/lib/model-settings/client';
import type {
  ManagedModelOption,
  ManagedPresetView,
  PersonalLlmPolicy,
  SharedModelConfigChange,
  SharedModelConfigView,
  SharedProviderView,
  SharedSlotView,
} from '@/lib/model-settings/managed';

const ENDPOINT = '/api/admin/model-config';

const CAPABILITIES: Record<SlotCapability, string> = {
  chat: 'Language model',
  tts: 'Text to speech',
  asr: 'Speech to text',
  image: 'Image',
  video: 'Video',
  webSearch: 'Web search',
  webFetch: 'Web fetch',
  document: 'Documents',
};

const SLOT_LABELS: Record<SlotId, string> = {
  llm: 'Default language model',
  'course.research': 'Course research',
  'course.outline': 'Course outline',
  'course.agents': 'Course characters',
  'course.content': 'Course content',
  'course.content.slide': 'Slides',
  'course.content.quiz': 'Quizzes',
  'course.content.interactive': 'Interactive scenes',
  'course.content.pbl': 'Projects',
  'course.actions': 'Course narration and actions',
  classroom: 'Classroom chat and grading',
  agent: 'Agent',
  'agent.title': 'Agent titles',
  tts: 'Text to speech',
  asr: 'Speech to text',
  image: 'Image',
  video: 'Video',
  webSearch: 'Web search',
  webFetch: 'Web fetch',
  document: 'Documents',
};

const card = 'rounded-xl border border-border bg-card p-4 md:p-5';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

type Save = (change: SharedModelConfigChange) => Promise<boolean>;

function capabilitiesOf(entry: { capabilities: Partial<Record<SlotCapability, unknown>> }) {
  return Object.keys(entry.capabilities) as SlotCapability[];
}

function ProviderEditor({
  view,
  provider,
  busy,
  save,
  onSaved,
  onCancel,
}: {
  view: SharedModelConfigView;
  provider?: SharedProviderView;
  busy: boolean;
  save: Save;
  /** Called after a save; `added` says what to test of a new provider. */
  onSaved: (added?: SetupCheck) => void;
  /** Absent when there is nothing to go back to: the first service of all. */
  onCancel?: () => void;
}) {
  const [presetId, setPresetId] = useState(provider?.preset ?? '');
  const [id, setId] = useState(provider?.id ?? '');
  const [apiKey, setApiKey] = useState('');
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '');
  const [models, setModels] = useState<string[]>(provider?.models ?? []);
  const [voices, setVoices] = useState<ConfiguredTTSVoice[]>(provider?.voices ?? []);
  const [options, setOptions] = useState<Record<string, string | number | boolean>>(
    provider?.options ?? {},
  );
  const [discovered, setDiscovered] = useState<ManagedModelOption[]>([]);
  const [note, setNote] = useState<string | null>(null);

  const preset: ManagedPresetView | undefined = view.presets.find((entry) => entry.id === presetId);
  const source = preset ?? provider;
  const capability = source ? primaryCapability(source) : undefined;
  const hasTts = Boolean(source?.capabilities.tts);
  const allowedOptions = preset?.options ?? provider?.optionsAllowed ?? [];
  const suggestions = [
    ...discovered,
    ...(source && capability ? (source.capabilities[capability] ?? []) : []),
  ].filter((entry, index, all) => all.findIndex((other) => other.id === entry.id) === index);

  const choosePreset = (next: string) => {
    setPresetId(next);
    const chosen = view.presets.find((entry) => entry.id === next);
    const taken = new Set(view.providers.map((entry) => entry.id));
    let candidate = next;
    for (let n = 2; taken.has(candidate); n++) candidate = `${next}-${n}`;
    setId(candidate);
    setBaseUrl('');
    setModels([]);
    setVoices([]);
    setOptions({});
    setCredentials({});
    const lead = chosen?.capabilities.chat?.[0];
    if (lead) setModels([lead.id]);
  };

  const setOption = (name: string, value: string | number | undefined) =>
    setOptions((current) => {
      const next = { ...current };
      if (value === undefined || value === '') delete next[name];
      else next[name] = value;
      return next;
    });

  const submit = async () => {
    const pair = preset?.credentialFields;
    const filled = pair?.some((field) => credentials[field]);
    const ok = await save({
      kind: 'provider',
      id,
      preset: presetId,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(pair && filled ? { credentials } : {}),
      ...(preset?.customEndpoint && !provider?.operatorManaged
        ? { baseUrl: baseUrl.trim() || null }
        : {}),
      models,
      ...(hasTts ? { voices, options } : {}),
    });
    if (ok) {
      setApiKey('');
      setCredentials({});
      onSaved(
        provider || !capability
          ? undefined
          : { capability, provider: id, ...(models[0] ? { model: models[0] } : {}) },
      );
    }
  };

  const discover = async () => {
    setNote('Looking up models…');
    try {
      const found = await discoverModels(id);
      setDiscovered(found);
      setNote(`${found.length} models found`);
    } catch (error) {
      setNote(errorText(error));
    }
  };

  return (
    <form
      data-testid="shared-provider-editor"
      className="grid gap-4 rounded-lg border border-border bg-background p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {provider ? (
        <h3 className="font-semibold">
          Edit {provider.id} <span className="text-muted-foreground">({provider.presetName})</span>
        </h3>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Service</span>
            <select
              className={fieldClass}
              value={presetId}
              onChange={(event) => choosePreset(event.target.value)}
            >
              <option value="">Choose a service</option>
              {(Object.keys(CAPABILITIES) as SlotCapability[]).map((group) => {
                const entries = view.presets.filter((entry) => primaryCapability(entry) === group);
                return entries.length ? (
                  <optgroup key={group} label={CAPABILITIES[group]}>
                    {entries.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Name</span>
            <input
              className={fieldClass}
              value={id}
              pattern="[a-z0-9][a-z0-9\-]{0,62}"
              onChange={(event) => setId(event.target.value)}
            />
          </label>
        </div>
      )}

      {presetId && (
        <>
          {provider?.operatorManaged ? (
            <p className="text-sm text-muted-foreground">
              The operator configured this connection
              {provider.baseUrl ? `: ${provider.baseUrl}` : ''}.
            </p>
          ) : preset?.customEndpoint ? (
            <label className="grid gap-1 text-sm">
              <span className="font-medium">
                Endpoint{preset.requiresBaseUrl ? '' : ' (optional)'}
              </span>
              <input
                className={fieldClass}
                value={baseUrl}
                placeholder={preset.regionalEndpoint ?? 'https://'}
                onChange={(event) => setBaseUrl(event.target.value)}
              />
            </label>
          ) : null}

          {preset?.credentialFields ? (
            preset.credentialFields.map((field, index, fields) => (
              <KeyInput
                key={field}
                label={field}
                showHint={index === fields.length - 1}
                value={credentials[field] ?? ''}
                placeholder={provider?.key.set ? 'Leave blank to keep the saved key' : ''}
                onChange={(value) => setCredentials((current) => ({ ...current, [field]: value }))}
              />
            ))
          ) : (
            <KeyInput
              label={
                provider?.key.set
                  ? `Replace API key (now ${provider.key.mask ?? 'saved'})`
                  : 'API key'
              }
              value={apiKey}
              placeholder={
                provider?.key.set
                  ? 'Leave blank to keep the saved key'
                  : preset && !preset.requiresKey
                    ? 'Optional'
                    : ''
              }
              onChange={setApiKey}
            />
          )}

          {(capability === 'chat' || suggestions.length > 0 || models.length > 0) && (
            <ModelListInput
              label="Allowed models"
              models={models}
              onChange={setModels}
              suggestions={suggestions}
            />
          )}
          {provider && capability === 'chat' && (
            <div className="flex items-center gap-3">
              <button type="button" className={secondaryButton} onClick={() => void discover()}>
                Find available models
              </button>
              {note && <span className="text-sm text-muted-foreground">{note}</span>}
            </div>
          )}

          {hasTts && (
            <div className="grid gap-2 text-sm">
              <span className="font-medium">Voices</span>
              {voices.map((voice, index) => {
                const update = (patch: Partial<ConfiguredTTSVoice>) =>
                  setVoices(
                    voices.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)),
                  );
                return (
                  <div
                    key={index}
                    className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_1fr_6rem_7rem_auto]"
                  >
                    <input
                      aria-label="Voice id"
                      placeholder="Voice id"
                      className={fieldClass}
                      value={voice.id}
                      onChange={(event) => update({ id: event.target.value })}
                    />
                    <input
                      aria-label="Voice name"
                      placeholder="Name"
                      className={fieldClass}
                      value={voice.name}
                      onChange={(event) => update({ name: event.target.value })}
                    />
                    <input
                      aria-label="Voice language"
                      placeholder="en-US"
                      className={fieldClass}
                      value={voice.language ?? ''}
                      onChange={(event) => update({ language: event.target.value || undefined })}
                    />
                    <select
                      aria-label="Voice gender"
                      className={fieldClass}
                      value={voice.gender ?? ''}
                      onChange={(event) =>
                        update({
                          gender: (event.target.value || undefined) as ConfiguredTTSVoice['gender'],
                        })
                      }
                    >
                      <option value="">Any</option>
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                      <option value="neutral">Neutral</option>
                    </select>
                    <button
                      type="button"
                      aria-label="Remove voice"
                      className={secondaryButton}
                      onClick={() => {
                        setVoices(voices.filter((_, at) => at !== index));
                        if (options.defaultVoice === voice.id) setOption('defaultVoice', undefined);
                      }}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                );
              })}
              <div>
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={() => setVoices([...voices, { id: '', name: '' }])}
                >
                  <Plus className="size-4" /> Add voice
                </button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {voices.length > 0 && (
                  <label className="grid gap-1">
                    <span className="font-medium">Default voice</span>
                    <select
                      className={fieldClass}
                      value={String(options.defaultVoice ?? '')}
                      onChange={(event) => setOption('defaultVoice', event.target.value)}
                    >
                      <option value="">Automatic</option>
                      {voices
                        .filter((voice) => voice.id)
                        .map((voice) => (
                          <option key={voice.id} value={voice.id}>
                            {voice.name || voice.id}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {allowedOptions.includes('requestsPerMinute') && (
                  <label className="grid gap-1">
                    <span className="font-medium">Requests per minute</span>
                    <input
                      type="number"
                      min={1}
                      className={fieldClass}
                      placeholder="Service default"
                      value={String(options.requestsPerMinute ?? '')}
                      onChange={(event) =>
                        setOption(
                          'requestsPerMinute',
                          event.target.value ? Number(event.target.value) : undefined,
                        )
                      }
                    />
                  </label>
                )}
                {allowedOptions.includes('backend') && (
                  <label className="grid gap-1">
                    <span className="font-medium">Backend</span>
                    <input
                      className={fieldClass}
                      value={String(options.backend ?? '')}
                      onChange={(event) => setOption('backend', event.target.value)}
                    />
                  </label>
                )}
              </div>
            </div>
          )}
        </>
      )}

      <div className="flex gap-2">
        <button type="submit" className={primaryButton} disabled={busy || !presetId || !id}>
          {busy && <Loader2 className="size-4 animate-spin" />} Save provider
        </button>
        {onCancel && (
          <button type="button" className={secondaryButton} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function ProviderRow({
  provider,
  editable,
  busy,
  onEdit,
  save,
}: {
  provider: SharedProviderView;
  editable: boolean;
  busy: boolean;
  onEdit: () => void;
  save: Save;
}) {
  const capability = primaryCapability(provider);
  const models = capability ? (provider.capabilities[capability] ?? []) : [];
  const [model, setModel] = useState(models[0]?.id ?? '');
  const [result, setResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const testModel = models.some((entry) => entry.id === model) ? model : (models[0]?.id ?? '');

  const test = async () => {
    if (!capability) return;
    setTesting(true);
    setResult(null);
    try {
      setResult(await testSavedProvider(capability, provider.id, testModel || undefined));
    } catch (error) {
      setResult(errorText(error));
    } finally {
      setTesting(false);
    }
  };

  return (
    <li data-testid={`shared-provider-${provider.id}`} className="grid gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {provider.id}{' '}
            <span className="text-sm font-normal text-muted-foreground">{provider.presetName}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {capabilitiesOf(provider)
              .map((entry) => CAPABILITIES[entry])
              .join(', ')}{' '}
            ·{' '}
            <span className={provider.key.unreadable ? 'text-destructive' : ''}>
              {keyLabel(provider.key)}
            </span>
            {provider.models.length > 0 && ` · ${count(provider.models.length, 'model')}`}
            {provider.voices?.length ? ` · ${count(provider.voices.length, 'voice')}` : ''}
            {provider.operatorManaged && ' · Operator connection'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {capability && canTest(capability) && (capability !== 'chat' || models.length > 0) && (
            <>
              {models.length > 1 && (
                <select
                  aria-label={`Model to test for ${provider.id}`}
                  className={`${fieldClass} max-w-48`}
                  value={testModel}
                  onChange={(event) => setModel(event.target.value)}
                >
                  {models.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.id}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className={secondaryButton}
                disabled={testing}
                onClick={() => void test()}
              >
                {testing && <Loader2 className="size-4 animate-spin" />} Test
              </button>
            </>
          )}
          {editable && (
            <>
              <button type="button" className={secondaryButton} disabled={busy} onClick={onEdit}>
                Edit
              </button>
              <button
                type="button"
                aria-label={`Remove ${provider.id}`}
                className={secondaryButton}
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Remove ${provider.id} and its key?`)) {
                    void save({ kind: 'remove-provider', id: provider.id });
                  }
                }}
              >
                <Trash2 className="size-4" />
              </button>
            </>
          )}
        </div>
      </div>
      {result && (
        <p role="status" className="text-sm text-muted-foreground">
          {result}
        </p>
      )}
    </li>
  );
}

function slotChoices(view: SharedModelConfigView, capability: SlotCapability) {
  return view.providers.flatMap((provider) => {
    const models = provider.capabilities[capability];
    if (!models) return [];
    if (capability !== 'chat' && (!provider.models.length || !models.length)) {
      return [{ ref: provider.id, label: `${provider.id} (default)` }];
    }
    return models.map((model) => ({
      ref: `${provider.id}:${model.id}`,
      label: `${provider.id} / ${model.id}`,
    }));
  });
}

function SlotRow({
  view,
  slot,
  editable,
  busy,
  save,
}: {
  view: SharedModelConfigView;
  slot: SharedSlotView;
  editable: boolean;
  busy: boolean;
  save: Save;
}) {
  const assignment = slot.assignment;
  const spec = assignment
    ? typeof assignment === 'string'
      ? { model: assignment }
      : assignment
    : undefined;
  const choices = slotChoices(view, slot.capability);
  const withCurrent = (current?: string) =>
    current && !choices.some((choice) => choice.ref === current)
      ? [...choices, { ref: current, label: current }]
      : choices;
  const value = assignment === null ? '__off' : (spec?.model ?? '');
  const thinking = spec?.thinking?.enabled;

  const write = (next: { model: string; fallback?: string; thinking?: boolean | null }) =>
    save({
      kind: 'slot',
      slot: slot.slot,
      assignment: {
        model: next.model,
        ...(next.fallback ? { fallback: next.fallback } : {}),
        ...(next.thinking !== undefined
          ? { thinking: next.thinking === null ? null : { enabled: next.thinking } }
          : {}),
      },
    });

  const label = SLOT_LABELS[slot.slot];
  return (
    <li
      data-testid={`shared-slot-${slot.slot}`}
      className="grid gap-2 py-3 md:grid-cols-[13rem_1fr_1fr_10rem] md:items-center"
    >
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {!spec && slot.effective && (
          <p className="truncate text-xs text-muted-foreground" title={slot.effective}>
            {slot.effective}
          </p>
        )}
      </div>
      <select
        aria-label={`${label} model`}
        className={fieldClass}
        disabled={!editable || busy}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          if (next === '') void save({ kind: 'slot', slot: slot.slot });
          else if (next === '__off') void save({ kind: 'slot', slot: slot.slot, assignment: null });
          else void write({ model: next, fallback: spec?.fallback });
        }}
      >
        <option value="">{slot.parent ? `Same as ${SLOT_LABELS[slot.parent]}` : 'Not set'}</option>
        <option value="__off">Off</option>
        {withCurrent(spec?.model).map((choice) => (
          <option key={choice.ref} value={choice.ref}>
            {choice.label}
          </option>
        ))}
      </select>
      {slot.capability === 'chat' && spec && (
        <>
          <select
            aria-label={`${label} fallback`}
            className={fieldClass}
            disabled={!editable || busy}
            value={spec.fallback ?? ''}
            onChange={(event) =>
              void write({ model: spec.model, fallback: event.target.value || undefined })
            }
          >
            <option value="">No fallback</option>
            {withCurrent(spec.fallback).map((choice) => (
              <option key={choice.ref} value={choice.ref}>
                Fallback: {choice.label}
              </option>
            ))}
          </select>
          <select
            aria-label={`${label} thinking`}
            className={fieldClass}
            disabled={!editable || busy}
            value={thinking === undefined ? '' : thinking ? 'on' : 'off'}
            onChange={(event) =>
              void write({
                model: spec.model,
                fallback: spec.fallback,
                thinking: event.target.value ? event.target.value === 'on' : null,
              })
            }
          >
            <option value="">Thinking: auto</option>
            <option value="on">Thinking on</option>
            <option value="off">Thinking off</option>
          </select>
        </>
      )}
    </li>
  );
}

function PolicyEditor({
  view,
  busy,
  save,
}: {
  view: SharedModelConfigView;
  busy: boolean;
  save: Save;
}) {
  const [policy, setPolicy] = useState<PersonalLlmPolicy>(view.policy);
  const toggle = (id: string) =>
    setPolicy((current) => ({
      ...current,
      presets: current.presets.includes(id)
        ? current.presets.filter((entry) => entry !== id)
        : [...current.presets, id],
    }));
  return (
    <section className={card} data-testid="personal-policy">
      <h2 className="text-base font-semibold">Personal LLMs</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Let signed-in users add their own key for the providers you approve. Personal models are
        used only for that user&apos;s own chat, always at the provider&apos;s official address.
        Grading, course generation and voice stay on the shared models.
      </p>
      <label className="mt-4 flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={policy.enabled}
          onChange={(event) => setPolicy({ ...policy, enabled: event.target.checked })}
        />
        Allow personal LLMs
      </label>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {view.personalPresets.map((preset) => (
          <label key={preset.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={policy.presets.includes(preset.id)}
              onChange={() => toggle(preset.id)}
            />
            {preset.name}
          </label>
        ))}
      </div>
      <button
        type="button"
        className={`${primaryButton} mt-4`}
        disabled={busy}
        onClick={() => void save({ kind: 'policy', policy })}
      >
        Save personal LLM policy
      </button>
    </section>
  );
}

export default function AdminModelsPage() {
  const router = useRouter();
  const { status, session } = useAuthSession();
  const isAdmin = session?.authenticated === true && session.isAdmin === true;
  const [view, setView] = useState<SharedModelConfigView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const request = useCallback(
    async (init?: RequestInit) => {
      const response = await fetch(ENDPOINT, { cache: 'no-store', ...init });
      if (response.status === 403 && !init) {
        router.replace('/');
        return null;
      }
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
      }
      return body as SharedModelConfigView;
    },
    [router],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const next = await request();
      if (next) setView(next);
    } catch (err) {
      setError(errorText(err));
    }
  }, [request]);

  useEffect(() => {
    if (status !== 'ready') return;
    if (!isAdmin) {
      router.replace('/');
      return;
    }
    void load();
  }, [status, isAdmin, load, router]);

  const save: Save = async (change) => {
    if (!view) return false;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const next = await request({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: view.revision, change }),
      });
      if (next) setView(next);
      setMessage('Saved. The change is live.');
      void modelSettingsClient.load({ fresh: true });
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Try a newly added service straight away, so a wrong key shows now. */
  const testAdded = async (added?: SetupCheck) => {
    if (!added || !canTest(added.capability)) return;
    setMessage(`Saved. Testing ${added.provider}…`);
    try {
      await testSavedProvider(added.capability, added.provider, added.model, { silent: true });
      setMessage(`Saved, and ${added.provider} works.`);
    } catch (err) {
      setMessage(null);
      setError(`${added.provider} was saved, but the test failed: ${errorText(err)}`);
    }
  };

  if (!isAdmin) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  const editable = Boolean(view?.managed && view.secret.ready);
  const firstRun = Boolean(view && !view.managed && view.secret.ready);
  const editingProvider = view?.providers.find((provider) => provider.id === editing);

  return (
    <div data-testid="admin-models-page" className="mx-auto w-full max-w-6xl px-4 py-8 md:px-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Cpu className="size-6 text-primary" /> Models
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            The AI services everyone uses. Keys are stored encrypted and never shown again.
          </p>
        </div>
        <button
          type="button"
          aria-label="Refresh"
          className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-muted"
          onClick={() => void load()}
        >
          <RefreshCw className="size-4" />
        </button>
      </div>

      {(error || message) && (
        <p
          role={error ? 'alert' : 'status'}
          className={`sticky top-2 z-10 mb-4 rounded-lg border bg-background px-3 py-2 text-sm shadow-sm ${
            error ? 'border-destructive text-destructive' : 'border-border'
          }`}
        >
          {error ?? message}
        </p>
      )}

      <AdminSetupChecklist refreshKey={view?.revision} />

      {!view ? (
        !error && <Loader2 className="size-5 animate-spin text-muted-foreground" />
      ) : (
        <div className="grid gap-6">
          <EncryptionKeyNotice secret={view.secret} managed={view.managed} />

          {firstRun && view.providers.length > 0 && (
            <FoundServicesCard view={view} busy={busy} onUse={() => save({ kind: 'import' })} />
          )}

          {firstRun && !view.providers.length && (
            <section className={card} data-testid="first-ai-service">
              <h2 className="text-base font-semibold">Add your first AI service</h2>
              <p className="mt-1 mb-4 text-sm text-muted-foreground">
                Ground School needs a language model to write lessons. Choose a service you have an
                account with and paste its API key.
              </p>
              <ProviderEditor view={view} busy={busy} save={save} onSaved={testAdded} />
            </section>
          )}

          {view.managed && (
            <>
              <section className={card}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold">Providers</h2>
                  {editable && (
                    <div className="flex flex-wrap gap-2">
                      {view.speechServiceAvailable && (
                        <button
                          type="button"
                          className={secondaryButton}
                          disabled={busy}
                          onClick={() => void save({ kind: 'speech-service' })}
                        >
                          Connect speech service
                        </button>
                      )}
                      <button
                        type="button"
                        className={primaryButton}
                        disabled={busy}
                        onClick={() => setEditing('__new')}
                      >
                        <Plus className="size-4" /> Add provider
                      </button>
                    </div>
                  )}
                </div>
                {editing && editable && (
                  <div className="mt-4">
                    <ProviderEditor
                      key={editing}
                      view={view}
                      provider={editingProvider}
                      busy={busy}
                      save={save}
                      onSaved={(added) => {
                        setEditing(null);
                        void testAdded(added);
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  </div>
                )}
                {view.providers.length ? (
                  <ul className="mt-2 divide-y divide-border">
                    {view.providers.map((provider) => (
                      <ProviderRow
                        key={provider.id}
                        provider={provider}
                        editable={editable}
                        busy={busy}
                        save={save}
                        onEdit={() => setEditing(provider.id)}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">No providers yet.</p>
                )}
              </section>

              <section className={card}>
                <h2 className="text-base font-semibold">Defaults</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Which model each part of the app uses. Changes apply immediately.
                </p>
                <ul className="mt-2 divide-y divide-border">
                  {view.slots.map((slot) => (
                    <SlotRow
                      key={slot.slot}
                      view={view}
                      slot={slot}
                      editable={editable}
                      busy={busy}
                      save={save}
                    />
                  ))}
                </ul>
              </section>
            </>
          )}

          {editable && (
            <PolicyEditor key={JSON.stringify(view.policy)} view={view} busy={busy} save={save} />
          )}

          {view.audit.length > 0 && (
            <section className={card}>
              <h2 className="text-base font-semibold">Recent changes</h2>
              <ul className="mt-3 grid gap-1.5 text-sm">
                {view.audit.map((entry, index) => (
                  <li key={index} className="flex flex-wrap gap-x-3">
                    <time className="text-muted-foreground" dateTime={entry.at}>
                      {new Date(entry.at).toLocaleString()}
                    </time>
                    <span>{entry.actor}</span>
                    <span className="font-medium">{entry.action}</span>
                    <span className="break-all text-muted-foreground">{entry.target}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
