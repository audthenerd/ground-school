'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, Volume2 } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { playBrowserTTSPreview } from '@/lib/audio/browser-tts-preview';
import { TTS_PROVIDERS } from '@/lib/audio/constants';
import { useSlotTTSProvidersConfig } from '@/lib/audio/use-tts-selection';
import { VOXCPM_AUTO_VOICE_ID, VOXCPM_TTS_PROVIDER_ID } from '@/lib/audio/voxcpm';
import { useAllVoiceProfiles } from '@/lib/audio/voxcpm-voices';
import type { TTSProviderId } from '@/lib/audio/types';
import {
  getSelectableProvidersWithVoices,
  type ProviderWithVoices,
} from '@/lib/audio/voice-resolver';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useModelSettingsView } from '@/lib/model-settings/use-model-settings';
import { cn } from '@/lib/utils';

const KOKORO_SAMPLE_VOICE_IDS = new Set(
  TTS_PROVIDERS['lemonade-tts'].voices.map((voice) => voice.id),
);

export interface CharacterVoiceSelection {
  providerId: string;
  voiceId: string;
  modelId?: string;
}

function matchesVoiceQuery(value: string | undefined, query: string): boolean {
  return !!value?.toLowerCase().includes(query);
}

function getFilteredModelGroups(
  provider: ProviderWithVoices,
  query: string,
  autoVoiceLabel?: string,
) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return provider.modelGroups;

  return provider.modelGroups
    .map((group) => {
      const groupMatches =
        matchesVoiceQuery(provider.providerName, normalizedQuery) ||
        matchesVoiceQuery(provider.providerId, normalizedQuery) ||
        matchesVoiceQuery(group.modelName, normalizedQuery) ||
        matchesVoiceQuery(group.modelId, normalizedQuery);
      const voices = group.voices.filter(
        (voice) =>
          groupMatches ||
          matchesVoiceQuery(voice.name, normalizedQuery) ||
          matchesVoiceQuery(voice.id, normalizedQuery) ||
          matchesVoiceQuery(voice.language, normalizedQuery) ||
          (voice.id === VOXCPM_AUTO_VOICE_ID && matchesVoiceQuery(autoVoiceLabel, normalizedQuery)),
      );
      return { ...group, voices };
    })
    .filter((group) => group.voices.length > 0);
}

export function useAdminVoiceProviders(): ProviderWithVoices[] {
  const view = useModelSettingsView();
  const ttsProvidersConfig = useSlotTTSProvidersConfig();
  const { profiles: voiceProfiles } = useAllVoiceProfiles();

  return useMemo(() => {
    void view;
    return getSelectableProvidersWithVoices(ttsProvidersConfig, voiceProfiles);
  }, [ttsProvidersConfig, view, voiceProfiles]);
}

export function CharacterVoicePicker({
  value,
  providers,
  disabled,
  onSelect,
}: {
  value?: CharacterVoiceSelection | null;
  providers: ProviderWithVoices[];
  disabled?: boolean;
  onSelect: (selection: CharacterVoiceSelection) => void | Promise<void>;
}) {
  const { t, locale } = useI18n();
  const ttsProvidersConfig = useSlotTTSProvidersConfig();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [voiceQuery, setVoiceQuery] = useState('');
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const previewCancelRef = useRef<(() => void) | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);

  const visibleProviderGroups = providers
    .map((provider) => ({
      provider,
      groups: getFilteredModelGroups(provider, voiceQuery, t('settings.voxcpmAutoVoice')),
    }))
    .filter(({ groups }) => groups.length > 0);

  const displayName = (() => {
    if (!value) return t('agentBar.noVoice');
    for (const provider of providers) {
      if (provider.providerId !== value.providerId) continue;
      const voice = provider.voices.find((entry) => entry.id === value.voiceId);
      if (voice) {
        return voice.id === VOXCPM_AUTO_VOICE_ID ? t('settings.voxcpmAutoVoice') : voice.name;
      }
    }
    return value.voiceId;
  })();
  const selectedPreviewKey = value ? `${value.providerId}::${value.voiceId}` : null;
  const canPreviewSelectedKokoro =
    value?.providerId === 'lemonade-tts' && KOKORO_SAMPLE_VOICE_IDS.has(value.voiceId);

  const stopPreview = useCallback(() => {
    previewCancelRef.current?.();
    previewCancelRef.current = null;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.src = '';
      previewAudioRef.current = null;
    }
    setPreviewingId(null);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  const handlePreview = useCallback(
    async (providerId: TTSProviderId, voiceId: string) => {
      const key = `${providerId}::${voiceId}`;
      if (previewingId === key) {
        stopPreview();
        return;
      }
      stopPreview();
      setPreviewingId(key);

      if (providerId === 'lemonade-tts' && KOKORO_SAMPLE_VOICE_IDS.has(voiceId)) {
        const audio = new Audio(`/kokoro-v1-samples/${encodeURIComponent(voiceId)}.wav`);
        previewAudioRef.current = audio;
        audio.addEventListener('ended', () => setPreviewingId(null), { once: true });
        audio.addEventListener('error', () => setPreviewingId(null), { once: true });
        try {
          await audio.play();
        } catch {
          setPreviewingId(null);
        }
        return;
      }

      const previewText = t('settings.ttsTestTextDefault');
      if (providerId === 'browser-native-tts') {
        const { promise, cancel } = playBrowserTTSPreview({
          text: previewText,
          voice: voiceId,
          locale,
        });
        previewCancelRef.current = cancel;
        try {
          await promise;
        } catch {
          /* ignore */
        }
        setPreviewingId(null);
        return;
      }

      try {
        const controller = new AbortController();
        previewAbortRef.current = controller;
        void ttsProvidersConfig;
        const res = await fetch('/api/generate/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: previewText,
            audioId: 'admin-voice-preview',
            ttsVoice: voiceId,
            ttsSpeed: 1,
          }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('TTS error');
        const data = (await res.json()) as { base64?: string; format?: string };
        if (!data.base64) throw new Error('No audio');
        const audio = new Audio(`data:audio/${data.format || 'mp3'};base64,${data.base64}`);
        previewAudioRef.current = audio;
        audio.addEventListener('ended', () => setPreviewingId(null));
        audio.addEventListener('error', () => setPreviewingId(null));
        await audio.play();
      } catch {
        setPreviewingId(null);
      }
    },
    [locale, previewingId, stopPreview, t, ttsProvidersConfig],
  );

  const pick = async (selection: CharacterVoiceSelection) => {
    setBusy(true);
    try {
      await onSelect(selection);
      setOpen(false);
      setVoiceQuery('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (disabled || busy) return;
        setOpen(next);
        if (!next) {
          setVoiceQuery('');
          stopPreview();
        }
      }}
    >
      <div className="inline-flex items-center gap-1">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled || busy || providers.length === 0}
            className={cn(
              'inline-flex max-w-[14rem] items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition',
              disabled || providers.length === 0
                ? 'cursor-not-allowed border-slate-200 text-slate-400'
                : 'border-[#dce3ec] bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50',
            )}
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Volume2 className="size-3.5" />
            )}
            <span className="truncate">{displayName}</span>
          </button>
        </PopoverTrigger>
        {canPreviewSelectedKokoro && value && (
          <button
            type="button"
            aria-label={t('settings.ttsPreview')}
            title={t('settings.ttsPreview')}
            disabled={disabled || busy}
            onClick={() => void handlePreview('lemonade-tts', value.voiceId)}
            className="grid size-7 place-items-center rounded-full border border-[#dce3ec] text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"
          >
            {previewingId === selectedPreviewKey ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Volume2 className="size-3.5" />
            )}
          </button>
        )}
      </div>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-3 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={voiceQuery}
              onChange={(event) => setVoiceQuery(event.target.value)}
              placeholder={t('agentBar.searchVoice')}
              className="h-8 w-full rounded-md border bg-background pl-7 pr-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
        </div>
        <div className="max-h-72 overflow-y-auto py-1">
          {visibleProviderGroups.length === 0 ? (
            <p className="px-3 py-4 text-xs text-muted-foreground">
              {t('agentBar.noMatchingVoices')}
            </p>
          ) : (
            visibleProviderGroups.map(({ provider, groups }) => (
              <div key={provider.providerId} className="px-1 py-1">
                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {provider.providerName}
                </p>
                {groups.map((group) =>
                  group.voices.map((voice) => {
                    const active =
                      value?.providerId === provider.providerId && value.voiceId === voice.id;
                    const previewKey = `${provider.providerId}::${voice.id}`;
                    return (
                      <div
                        key={`${provider.providerId}:${group.modelId ?? 'default'}:${voice.id}`}
                        className={cn(
                          'flex items-center gap-1 rounded-md px-1',
                          active && 'bg-primary/5',
                        )}
                      >
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void pick({
                              providerId: provider.providerId,
                              voiceId: voice.id,
                              ...(group.modelId ? { modelId: group.modelId } : {}),
                            })
                          }
                          className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
                        >
                          {voice.id === VOXCPM_AUTO_VOICE_ID
                            ? t('settings.voxcpmAutoVoice')
                            : voice.name}
                        </button>
                        {!(
                          provider.providerId === VOXCPM_TTS_PROVIDER_ID &&
                          voice.id === VOXCPM_AUTO_VOICE_ID
                        ) && (
                          <button
                            type="button"
                            aria-label={t('settings.ttsPreview')}
                            onClick={() =>
                              void handlePreview(provider.providerId as TTSProviderId, voice.id)
                            }
                            className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            {previewingId === previewKey ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Volume2 className="size-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    );
                  }),
                )}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
