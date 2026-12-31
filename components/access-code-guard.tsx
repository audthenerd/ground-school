'use client';

import { useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { AccessCodeModal } from '@/components/access-code-modal';
import { HomeHold } from '@/components/home/home-frame';
import { importLegacyModelSettings } from '@/components/model-settings-init';
import { modelSettingsClient } from '@/lib/model-settings/client';
import type { AccessStatus } from '@/lib/server/access-status';
import { reloadAgentRegistry } from '@/lib/orchestration/registry/store';

/**
 * Asks for the access code before the page mounts. The server already knows
 * the answer from the request's cookie, so the page itself is server-rendered
 * instead of staying blank until a status request comes back.
 */
export function AccessCodeGuard({
  initialStatus,
  children,
}: {
  initialStatus: AccessStatus;
  children: ReactNode;
}) {
  const pathname = usePathname();
  // Hold page mount until the access cookie exists. Classroom and library
  // loads run on mount and the gate answers those APIs with 401. The home page
  // has a stand-in that sends nothing, so its first paint is not blank.
  const [needsAuth, setNeedsAuth] = useState(initialStatus.enabled && !initialStatus.authenticated);

  return (
    <>
      {needsAuth && (
        <AccessCodeModal
          open={true}
          onSuccess={() => {
            setNeedsAuth(false);
            // Model settings are read on mount, which on an ACCESS_CODE-gated
            // deployment is before any access cookie exists: the middleware
            // answers 401 and nothing is known about the workspace's models
            // until a reload. Read them again now that the request will be
            // authorized, and retry the one-time import of browser settings.
            void modelSettingsClient.load();
            void importLegacyModelSettings();
            // The same for the custom agents (and their one-time import).
            void reloadAgentRegistry();
            // And for the courses this browser stored before 1.2.0: the
            // import's first run was refused before the gate passed.
            void import('@/lib/legacy-browser-import')
              .then(({ resumeLegacyBrowserImportAfterAccess }) =>
                resumeLegacyBrowserImportAfterAccess(),
              )
              .catch((error: unknown) =>
                console.warn('[legacy-browser-import] Could not load:', error),
              );
          }}
        />
      )}
      {!needsAuth ? children : pathname === '/' ? <HomeHold /> : null}
    </>
  );
}
