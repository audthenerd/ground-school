'use client';

import { useState, useCallback } from 'react';
import { saveAs } from 'file-saver';
import { toast } from 'sonner';
import { useStageStore } from '@/lib/store/stage';
import { useI18n } from '@/lib/hooks/use-i18n';
import { createLogger } from '@/lib/logger';

const log = createLogger('ExportClassroom');

export function useExportClassroom() {
  const [exporting, setExporting] = useState(false);
  const { t } = useI18n();

  const exportClassroomZip = useCallback(async () => {
    const { stage, scenes } = useStageStore.getState();
    if (!stage?.id || scenes.length === 0) return;

    setExporting(true);
    const toastId = toast.loading(t('export.exporting'));

    try {
      // Loaded on demand: the header that hosts this hook should not carry it.
      const { buildClassroomExportZip } = await import('./build-classroom-zip');
      const { zip, fileName, inlineFailures, missingAudioCount } = await buildClassroomExportZip(
        stage,
        scenes,
      );

      saveAs(zip, fileName);

      const partialCount = inlineFailures.length + missingAudioCount;
      if (partialCount > 0) {
        log.warn('Some referenced assets could not be bundled:', {
          inlineFailures,
          missingAudioCount,
        });
        const hosts = [
          ...new Set(
            inlineFailures.map((f) => {
              try {
                return new URL(f.url).host;
              } catch {
                return f.url;
              }
            }),
          ),
        ];
        toast.warning(t('export.inlinePartial', { count: partialCount }), {
          id: toastId,
          description: hosts.length > 0 ? hosts.join(', ') : undefined,
        });
      } else {
        toast.success(t('export.exportSuccess'), { id: toastId });
      }
    } catch (error) {
      log.error('Classroom ZIP export failed:', error);
      toast.error(t('export.exportFailed'), { id: toastId });
    } finally {
      setExporting(false);
    }
  }, [t]);

  return { exporting, exportClassroomZip };
}
