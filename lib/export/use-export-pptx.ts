'use client';

import { useState, useCallback, useRef } from 'react';
import { saveAs } from 'file-saver';
import { toast } from 'sonner';

import { useStageStore } from '@/lib/store';
import { useCanvasStore } from '@/lib/store/canvas';
import { useI18n } from '@/lib/hooks/use-i18n';
import type { SlideContent } from '@/lib/types/stage';
import { createLogger } from '@/lib/logger';
import { classroomPageUrl } from '@/lib/classroom/scene-deep-link';

const log = createLogger('ExportPPTX');

// Loaded when an export starts, so opening a classroom does not download them.
// A failed load is reported like any other failed export.
const loadBuilders = async () => {
  const [pptx, placeholders, assets, proxied] = await Promise.all([
    import('./build-pptx'),
    import('./pptx-scene-placeholders'),
    import('./inline-assets'),
    import('./proxied-fetch'),
  ]);
  return { ...pptx, ...placeholders, ...assets, ...proxied };
};

export interface UseExportPPTXOptions {
  /**
   * Origin the placeholder slides link to (`<origin>/classroom/<id>`).
   * Defaults to the page's own origin; hosts serving the classroom elsewhere
   * can override it.
   */
  classroomOrigin?: string;
}

/** Per-export choices, made in the export menu. */
export interface PptxExportChoice {
  /**
   * Whether the PPTX includes placeholder slides for quiz, interactive and
   * PBL scenes (default true). When false it holds the slide scenes only.
   */
  includePlaceholders?: boolean;
}

export function useExportPPTX({ classroomOrigin }: UseExportPPTXOptions = {}) {
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const { t } = useI18n();

  const scenes = useStageStore((s) => s.scenes);
  const stage = useStageStore((s) => s.stage);
  const viewportSize = useCanvasStore.use.viewportSize();
  const viewportRatio = useCanvasStore.use.viewportRatio();

  const ratioPx2Inch = 96 * (viewportSize / 960);
  const ratioPx2Pt = (96 / 72) * (viewportSize / 960);

  const slideScenes = scenes.filter((s) => s.content.type === 'slide');
  const slides = slideScenes.map((s) => (s.content as SlideContent).canvas);

  // The online classroom page the placeholder slides link to (button + QR
  // code). Anyone with the link can open a classroom, so no status lookup is
  // needed; without a stage id there is nothing to link to.
  const getClassroomUrl = useCallback(
    () =>
      stage?.id ? classroomPageUrl(classroomOrigin ?? window.location.origin, stage.id) : undefined,
    [stage?.id, classroomOrigin],
  );

  // Shared guard + state wrapper for export actions.
  const withExportGuard = useCallback(
    (action: () => Promise<void>) => {
      if (exportingRef.current) return;
      exportingRef.current = true;
      setExporting(true);
      setTimeout(async () => {
        try {
          await action();
        } catch (err) {
          log.error('Export failed:', err);
          toast.error(t('export.exportFailed'));
        } finally {
          exportingRef.current = false;
          setExporting(false);
        }
      }, 100);
    },
    [t],
  );

  // ── Export PPTX only ──
  const exportPPTX = useCallback(
    ({ includePlaceholders = true }: PptxExportChoice = {}) => {
      withExportGuard(async () => {
        const { buildPptxBlob, planPptxDeck, pptxDeckScenes } = await loadBuilders();
        // Slides, quizzes, PBL projects and interactive pages all become PPTX
        // slides (only slides when placeholders are off).
        if (pptxDeckScenes(scenes, { includePlaceholders }).length === 0) {
          toast.warning(t('export.noSlides'));
          return;
        }
        const fileName = stage?.name || 'slides';
        // No Resource Pack next to a standalone PPTX, so placeholders link to
        // the online classroom only (no offline copy to point at).
        const deck = planPptxDeck(scenes, t, {
          linkInteractivePages: false,
          classroomUrl: getClassroomUrl(),
          includePlaceholders,
        });
        const blob = await buildPptxBlob(
          slides,
          slideScenes,
          viewportRatio,
          viewportSize,
          ratioPx2Inch,
          ratioPx2Pt,
          stage?.id,
          deck,
        );
        saveAs(blob, `${fileName}.pptx`);
        toast.success(t('export.exportSuccess'));
      });
    },
    [
      withExportGuard,
      getClassroomUrl,
      slides,
      slideScenes,
      scenes,
      stage,
      viewportSize,
      viewportRatio,
      ratioPx2Inch,
      ratioPx2Pt,
      t,
    ],
  );

  // ── Export Resource Pack (PPTX + interactive HTML pages as ZIP) ──
  // `buildResourcePackZip` reports an empty lesson itself and the hook shows
  // "nothing to export".
  const exportResourcePack = useCallback(
    ({ includePlaceholders = true }: PptxExportChoice = {}) => {
      withExportGuard(async () => {
        const fileName = stage?.name || 'slides';
        const {
          buildPptxBlob,
          buildResourcePackZip,
          createAssetFetcher,
          createProxiedFetch,
          planPptxDeck,
        } = await loadBuilders();
        const sharedFetcher = createAssetFetcher({ fetchImpl: createProxiedFetch() });
        const classroomUrl = getClassroomUrl();

        const result = await buildResourcePackZip(scenes, {
          viewportRatio,
          viewportSize,
          ratioPx2Inch,
          ratioPx2Pt,
          fileName,
          fetcher: sharedFetcher,
          getPptxBlob: () =>
            buildPptxBlob(
              slides,
              slideScenes,
              viewportRatio,
              viewportSize,
              ratioPx2Inch,
              ratioPx2Pt,
              stage?.id,
              planPptxDeck(scenes, t, {
                linkInteractivePages: true,
                classroomUrl,
                includePlaceholders,
              }),
            ),
          includePlaceholders,
        });

        if (result.empty) {
          toast.warning(t('export.nothingToExport'));
          return;
        }
        if (result.skippedPptx) {
          toast.info(t('export.noSlidesSkipped'));
        }
        saveAs(result.blob!, `${fileName}.zip`);
        toast.success(t('export.exportSuccess'));
        if (result.failedAssetUrls.length > 0) {
          log.warn(
            'Resource Pack: some interactive-scene assets could not be inlined:',
            result.failedAssetUrls,
          );
          const hosts = [
            ...new Set(
              result.failedAssetUrls.map((u) => {
                try {
                  return new URL(u).host;
                } catch {
                  return u;
                }
              }),
            ),
          ];
          toast.warning(t('export.inlinePartial', { count: result.failedAssetUrls.length }), {
            description: hosts.join(', '),
          });
        }
      });
    },
    [
      withExportGuard,
      getClassroomUrl,
      slides,
      slideScenes,
      scenes,
      stage,
      viewportSize,
      viewportRatio,
      ratioPx2Inch,
      ratioPx2Pt,
      t,
    ],
  );

  return { exporting, exportPPTX, exportResourcePack };
}
