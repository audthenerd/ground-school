'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { useI18n } from '@/lib/hooks/use-i18n';
import { useModelSettingsView } from '@/lib/model-settings/use-model-settings';

type Dialog = typeof import('./settings-dialog').SettingsDialog;
type SettingsDialogProps = ComponentProps<Dialog>;

let loaded: Dialog | null = null;

/**
 * The settings dialog, downloaded the first time it is opened. It carries every
 * provider's settings and the usage charts, which the pages hosting it should
 * not make everyone download.
 */
export function SettingsDialog(props: SettingsDialogProps) {
  const { open, onOpenChange } = props;
  const { t } = useI18n();
  // Read with the page, not with the dialog: code that only looks at the cached
  // settings (home thumbnails, playback voices) relies on this host loading them.
  useModelSettingsView();
  const [Dialog, setDialog] = useState<Dialog | null>(() => loaded);

  useEffect(() => {
    if (!open || Dialog) return;
    let cancelled = false;
    import('./settings-dialog')
      .then((module) => {
        loaded = module.SettingsDialog;
        if (!cancelled) setDialog(() => module.SettingsDialog);
      })
      .catch((error: unknown) => {
        console.error('[settings] Could not load the dialog:', error);
        if (cancelled) return;
        toast.error(t('settings.openFailed'));
        onOpenChange(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, Dialog, onOpenChange, t]);

  if (Dialog) return <Dialog {...props} />;
  if (!open) return null;
  return (
    <div role="status" className="fixed inset-0 z-50 flex items-center justify-center bg-black/10">
      <Loader2 className="size-6 animate-spin text-muted-foreground" />
      <span className="sr-only">{t('common.loading')}</span>
    </div>
  );
}
