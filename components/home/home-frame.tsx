'use client';

/** The home page's fixed parts, and the page it shows until access is known. */
import { useEffect, type ReactNode } from 'react';
import { Clock, Navigation, Plane, Radio } from 'lucide-react';

import { LibrarySkeleton } from '@/components/discovery/library-skeleton';
import { useI18n } from '@/lib/hooks/use-i18n';
import { cn } from '@/lib/utils';

export const HOME_CLASS =
  'ground-home min-h-[100dvh] w-full flex flex-col items-center px-4 pb-4 pt-20 md:px-8 md:pb-8 md:pt-20 overflow-x-hidden';
export const HOME_HERO_CLASS =
  'relative z-20 w-full max-w-[860px] flex flex-col items-center mt-[5vh] md:mt-[7vh]';
export const HOME_LIBRARY_CLASS = 'relative z-10 mt-12 w-full max-w-6xl flex flex-col items-center';

/**
 * The hero's entrance. It is CSS, not a JS-driven animation, so the
 * server-rendered hero is painted (and fades in) before the page's scripts
 * have loaded instead of staying invisible.
 */
export const heroEntrance = (classes: string) =>
  `animate-in fill-mode-both ease-out motion-reduce:animate-none ${classes}`;

export function HomeBackdrop() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      <div className="ground-grid absolute inset-0" />
      <div className="ground-radar absolute left-1/2 top-[34%] size-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full" />
      <div className="ground-runway absolute left-1/2 top-0 h-[42rem] w-[11rem] -translate-x-1/2" />
      <div className="absolute left-[5%] top-[18%] hidden items-center gap-2 text-[10px] font-semibold tracking-[0.24em] text-slate-400/70 xl:flex dark:text-slate-500/80">
        <Navigation className="size-3.5" /> COURSE VECTOR 031°
      </div>
      <div className="absolute right-[6%] top-[44%] hidden items-center gap-2 text-[10px] font-semibold tracking-[0.24em] text-slate-400/70 xl:flex dark:text-slate-500/80">
        <Radio className="size-3.5" /> COMMS ONLINE
      </div>
    </div>
  );
}

/** Logo and slogan. `entering` plays the entrance; `badge` sits beside the logo. */
export function HomeLockup({ entering, badge }: { entering: boolean; badge?: ReactNode }) {
  const { t } = useI18n();
  const enter = (classes: string) => (entering ? heroEntrance(classes) : undefined);
  return (
    <>
      <div className="relative flex flex-col items-center" data-pro-morph="lockup">
        <div className="ground-kicker mb-4 inline-flex items-center gap-2 px-1 py-1 text-[10px] font-bold uppercase tracking-[0.28em]">
          <Plane className="size-3.5" /> RSAF ops immersion training
        </div>
        <div
          className={cn(
            'mb-2 flex flex-col items-center',
            enter('fade-in zoom-in-90 duration-500 delay-100'),
          )}
        >
          <div className="flex items-center gap-2 md:gap-3">
            <img
              src="/brand/ground-school-mark-minimal.svg"
              alt="Ground School"
              className="size-[56px] object-contain md:size-[70px]"
            />
            <span className="text-[2rem] font-black leading-[0.92] tracking-[-0.055em] text-[#252525] md:text-[2.9rem] dark:text-slate-100">
              Ground School
            </span>
          </div>
          <span className="mt-2 text-center font-mono text-[8px] font-bold uppercase tracking-[0.38em] text-[#3288c6] md:text-[9px]">
            Brief · Learn · Fly
          </span>
        </div>
        <div className="ground-brand-stripes mb-3 flex gap-1" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        {badge}
      </div>

      <p
        className={cn(
          'max-w-lg text-center text-sm font-medium tracking-wide text-slate-500 dark:text-slate-400 mb-8',
          enter('fade-in duration-300 delay-250'),
        )}
      >
        {t('home.slogan')}
      </p>
    </>
  );
}

export function HomeComposerHeader() {
  return (
    <div className="ground-composer-header flex h-9 items-center justify-between px-4 text-[9px] font-bold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
      <span className="flex items-center gap-2">
        <span className="size-1.5 rounded-full bg-[#c9683f] shadow-[0_0_0_3px_rgba(201,104,63,0.14)]" />{' '}
        Mission briefing
      </span>
      <span className="font-mono text-[9px] text-muted-foreground">GS / SORTIE 001</span>
    </div>
  );
}

let held = false;

/** True once this document has shown {@link HomeHold}: the entrance has played. */
export const homeWasHeld = () => held;

/**
 * The home page until the access check answers. The page itself asks for the
 * library as soon as it mounts, which a gated deployment answers 401 before
 * the code is accepted. This sends nothing, is server-rendered, and has the
 * page's measurements, so the page replaces it without moving anything.
 */
export function HomeHold() {
  const { t } = useI18n();
  useEffect(() => {
    held = true;
  }, []);
  return (
    <div className={HOME_CLASS} aria-busy="true" data-home-hold>
      <HomeBackdrop />
      <div
        className={cn(HOME_HERO_CLASS, heroEntrance('fade-in slide-in-from-bottom-5 duration-600'))}
      >
        <HomeLockup entering />
        <div className="ground-composer w-full overflow-hidden rounded-[22px]" aria-hidden="true">
          <HomeComposerHeader />
          {/* The greeting row and the briefing, then the footer. */}
          <div className="h-[212px]" />
          <div className="ground-composer-footer h-[57px]" />
        </div>
      </div>
      <div className={HOME_LIBRARY_CLASS}>
        <div className="w-full flex items-center gap-4 h-10">
          <div className="ground-divider flex-1 h-px" />
          <div className="ground-library-nav shrink-0 flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400 select-none">
            <Clock className="size-3.5" />
            {t('classroom.recentClassrooms')}
          </div>
          <div className="ground-divider flex-1 h-px" />
        </div>
        <div className="w-full overflow-hidden">
          <LibrarySkeleton />
        </div>
      </div>
    </div>
  );
}
