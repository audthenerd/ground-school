'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BookOpen,
  ChevronRight,
  Cpu,
  FileText,
  Layers3,
  PanelLeftClose,
  UserRound,
  Users,
} from 'lucide-react';

import { AvatarDisplay } from '@/components/ui/avatar-display';
import { useBrand } from '@/lib/brand/brand-context';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useI18n } from '@/lib/hooks/use-i18n';
import { AVATAR_OPTIONS } from '@/lib/store/user-profile';
import { cn } from '@/lib/utils';

interface AdminSidebarProps {
  readonly collapsed: boolean;
  readonly onCollapseChange: (collapsed: boolean) => void;
}

const DEFAULT_WIDTH = 220;
const MIN_WIDTH = 170;
const MAX_WIDTH = 400;
const COLLAPSED_HANDLE_PX = 16;

const NAV_ITEMS = [
  {
    href: '/admin/curriculum',
    labelKey: 'admin.curriculumLink',
    icon: Layers3,
    testId: 'admin-curriculum-link',
  },
  {
    href: '/admin/characters',
    labelKey: 'admin.charactersLink',
    icon: UserRound,
    testId: 'admin-characters-link',
  },
  {
    href: '/admin/learners',
    labelKey: 'admin.learnersNavLink',
    icon: Users,
    testId: 'admin-learners-link',
  },
  {
    href: '/admin/question-bank',
    labelKey: 'admin.questionBankLink',
    icon: BookOpen,
    testId: 'admin-question-bank-link',
  },
  {
    href: '/admin/prompts',
    labelKey: 'admin.promptsLink',
    icon: FileText,
    testId: 'admin-prompts-link',
  },
  {
    href: '/admin/models',
    labelKey: 'admin.modelsLink',
    icon: Cpu,
    testId: 'admin-models-link',
  },
] as const;

export function AdminSidebar({ collapsed, onCollapseChange }: AdminSidebarProps) {
  const { t } = useI18n();
  const brand = useBrand();
  const { session } = useAuthSession();
  const router = useRouter();
  const pathname = usePathname();
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_WIDTH);
  // State, not a ref: the width transition is read while rendering.
  const [isDragging, setIsDragging] = useState(false);

  const handleDragStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setIsDragging(true);
      const startX = e.clientX;
      const startWidth = sidebarWidth;

      const handleMouseMove = (me: MouseEvent) => {
        const delta = me.clientX - startX;
        const newWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + delta));
        setSidebarWidth(newWidth);
      };

      const handleMouseUp = () => {
        setIsDragging(false);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };

      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [sidebarWidth],
  );

  const displayWidth = collapsed ? COLLAPSED_HANDLE_PX : sidebarWidth;

  return (
    <aside
      data-testid="admin-sidebar"
      data-collapsed={collapsed}
      style={{
        width: displayWidth,
        transition: isDragging ? 'none' : 'width 0.3s ease',
      }}
      className={cn(
        'relative z-20 flex h-[100dvh] shrink-0 flex-col overflow-hidden sticky top-0',
        'border-r border-gray-100 dark:border-gray-800',
        'bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl',
        'shadow-[2px_0_24px_rgba(0,0,0,0.02)]',
      )}
    >
      {!collapsed && (
        <div
          onMouseDown={handleDragStart}
          className="absolute right-0 top-0 bottom-0 z-50 w-1.5 cursor-col-resize group hover:bg-primary/30 dark:hover:bg-primary/30 active:bg-primary/40 dark:active:bg-primary/40 transition-colors"
        >
          <div className="absolute right-0.5 top-1/2 h-8 w-0.5 -translate-y-1/2 rounded-full bg-gray-300 dark:bg-gray-600 group-hover:bg-primary/70 dark:group-hover:bg-primary transition-colors" />
        </div>
      )}

      {collapsed ? (
        <button
          type="button"
          onClick={() => onCollapseChange(false)}
          aria-label={t('edit.nav.expand')}
          title={t('edit.nav.expand')}
          data-testid="admin-sidebar-expand"
          className={cn(
            'absolute inset-0 z-10 flex items-center justify-center',
            'text-zinc-400/70 dark:text-zinc-500/70',
            'hover:bg-gray-100/80 hover:text-zinc-600 dark:hover:bg-gray-800/80 dark:hover:text-zinc-300',
            'focus-visible:outline-none focus-visible:bg-gray-100/80 focus-visible:text-zinc-600 focus-visible:ring-1 focus-visible:ring-primary/50',
            'active:bg-gray-200/90 active:text-zinc-700 dark:active:bg-gray-700/90 dark:active:text-zinc-200',
            'transition-colors duration-150',
          )}
        >
          <ChevronRight className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : (
        <div className="flex h-full w-full flex-col overflow-hidden">
          <div className="relative mt-3 mb-1 flex h-10 shrink-0 items-center justify-between px-3">
            <button
              type="button"
              onClick={() => router.push('/')}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 -mx-1.5 -my-1 transition-all duration-150 hover:bg-gray-100/80 dark:hover:bg-gray-800/60 active:scale-[0.97]"
              title={t('admin.backHome')}
              aria-label={t('admin.backHome')}
            >
              <span className="flex items-center gap-1.5">
                <img
                  src={brand.markSrc}
                  alt=""
                  aria-hidden="true"
                  className="h-6 w-6 object-contain"
                />
                <span className="text-sm font-black tracking-[-0.04em] text-[#252525] dark:text-slate-100">
                  {brand.productName}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => onCollapseChange(true)}
              aria-label={t('edit.nav.collapse')}
              title={t('edit.nav.collapse')}
              data-testid="admin-sidebar-collapse"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gray-100/80 text-gray-500 ring-1 ring-black/[0.04] transition-all duration-200 hover:bg-gray-200/90 hover:text-gray-700 active:scale-90 dark:bg-gray-800/80 dark:text-gray-400 dark:ring-white/[0.06] dark:hover:bg-gray-700/90 dark:hover:text-gray-200"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          <nav aria-label="Admin navigation" className="border-b border-border px-3 py-3">
            <p className="mb-2 text-xs font-semibold text-muted-foreground">Admin</p>
            <div className="grid gap-1">
              {NAV_ITEMS.map(({ href, labelKey, icon: Icon, testId }) => {
                const isActive = pathname === href || pathname.startsWith(`${href}/`);
                return (
                  <Link
                    key={href}
                    href={href}
                    data-testid={testId}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t(labelKey)}</span>
                  </Link>
                );
              })}
            </div>
          </nav>

          {session?.authenticated ? (
            <Link
              href="/profile"
              data-testid="admin-profile-link"
              title={t('profile.open')}
              className="m-3 mt-auto flex shrink-0 items-center gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
            >
              <span className="size-8 shrink-0 overflow-hidden rounded-full ring-1 ring-border">
                <AvatarDisplay src={session.picture || AVATAR_OPTIONS[0]} alt="" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-foreground">
                  {session.name || session.email}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {t('profile.open')}
                </span>
              </span>
            </Link>
          ) : null}
        </div>
      )}
    </aside>
  );
}
