'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowRight, Check, X } from 'lucide-react';

import type { AdminSetupStatus } from '@/lib/admin/setup';
import { cn } from '@/lib/utils';

const HIDDEN_KEY = 'ground-school:admin-setup-hidden';

const STEPS: {
  id: keyof AdminSetupStatus;
  title: string;
  help: string;
  href: string;
  action: string;
}[] = [
  {
    id: 'model',
    title: 'Connect an AI model',
    help: 'It writes the lessons and answers learners.',
    href: '/admin/models',
    action: 'Open Models',
  },
  {
    id: 'voice',
    title: 'Set up the voice',
    help: 'It narrates the lessons. Connect it and pick each character’s voice.',
    href: '/admin/characters',
    action: 'Open Characters & voices',
  },
  {
    id: 'lesson',
    title: 'Generate a lesson',
    help: 'Pick a level and press Generate. It takes a few minutes.',
    href: '/admin/curriculum',
    action: 'Open Curriculum',
  },
  {
    id: 'approved',
    title: 'Approve it',
    help: 'Check the lesson, then approve it so learners can open it.',
    href: '/admin/curriculum',
    action: 'Open Curriculum',
  },
];

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * First-time setup steps for admins. Gone once every step is done, or when
 * this admin hides it. Loads again whenever `refreshKey` changes;
 * null means the page is still loading, so there is nothing to ask yet.
 */
export function AdminSetupChecklist({ refreshKey }: { refreshKey?: unknown }) {
  const pathname = usePathname();
  const [status, setStatus] = useState<AdminSetupStatus | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (refreshKey === null) return;
    let current = true;
    void fetch('/api/admin/setup-status', { cache: 'no-store' })
      .then((response) => (response.ok ? (response.json() as Promise<AdminSetupStatus>) : null))
      .then((next) => {
        if (!current || !next) return;
        setHidden(readHidden());
        setStatus(next);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [refreshKey]);

  if (!status || hidden || STEPS.every((step) => status[step.id])) return null;
  const done = STEPS.filter((step) => status[step.id]).length;
  const next = STEPS.find((step) => !status[step.id]);

  return (
    <section
      data-testid="admin-setup-checklist"
      aria-label="Get started"
      className="mb-6 rounded-2xl border border-primary/30 bg-card p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">
          Get started{' '}
          <span className="text-sm font-normal text-muted-foreground">
            {done} of {STEPS.length} done
          </span>
        </h2>
        <button
          type="button"
          aria-label="Hide the get started list"
          title="Hide"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted"
          onClick={() => {
            try {
              localStorage.setItem(HIDDEN_KEY, '1');
            } catch {
              // Without storage it comes back next time.
            }
            setHidden(true);
          }}
        >
          <X className="size-4" />
        </button>
      </div>
      <ol className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((step, index) => {
          const complete = status[step.id];
          return (
            <li
              key={step.id}
              data-testid={`setup-step-${step.id}`}
              data-done={complete}
              className={cn(
                'flex gap-3 rounded-xl border border-border p-3',
                step === next && 'border-primary bg-primary/5',
              )}
            >
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold',
                  complete && 'border-emerald-600 bg-emerald-600 text-white',
                )}
              >
                {complete ? <Check className="size-3.5" aria-hidden="true" /> : index + 1}
              </span>
              <div className="min-w-0 text-sm">
                <p className="font-medium">
                  {step.title}
                  {complete && <span className="sr-only"> (done)</span>}
                </p>
                {!complete && <p className="mt-0.5 text-xs text-muted-foreground">{step.help}</p>}
                {step === next && pathname !== step.href && (
                  <Link
                    href={step.href}
                    className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary"
                  >
                    {step.action} <ArrowRight className="size-3" />
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
