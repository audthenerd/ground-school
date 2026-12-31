import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';

/**
 * A component whose code is downloaded when it first renders. If that download
 * fails (offline, or a deploy replaced the file), `Placeholder` stays in its
 * place: an uncaught import error would take the whole page down.
 */
export function lazyComponent<P extends object>(
  load: () => Promise<ComponentType<P>>,
  Placeholder: ComponentType,
): ComponentType<P> {
  return dynamic<P>(
    () =>
      load().catch((error: unknown) => {
        console.error('[lazy-component] Could not load:', error);
        return Placeholder as ComponentType<P>;
      }),
    { loading: () => <Placeholder /> },
  );
}
