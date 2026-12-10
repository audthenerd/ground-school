'use client';

import { useState, type ReactNode } from 'react';

import { AdminSidebar } from '@/components/admin/admin-sidebar';

export default function AdminLayout({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="flex min-h-[100dvh] w-full bg-gray-50 text-foreground dark:bg-gray-900">
      <AdminSidebar collapsed={collapsed} onCollapseChange={setCollapsed} />
      <div className="min-w-0 flex-1 overflow-auto">{children}</div>
    </div>
  );
}
