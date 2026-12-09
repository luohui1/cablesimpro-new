// Workbench composition from shadcn Base Nova sidebar-07 and dashboard-01 (MIT).
// The sidebar and inset use the registry primitives; all business routes remain Studio's.
import type { ReactNode } from 'react';
import { Sidebar, SidebarContent, SidebarInset } from '@/components/ui/sidebar';
import { WorkbenchSide, type SideAt } from './side';

export function TypeFrame({ at, children }: { at: SideAt; children: ReactNode }) {
  const page = at.kind === 'series' ? '系列工作区' : at.kind === 'project' ? (at.id ? '工程工作区' : '载流量工程') : '型号库';
  return <div className="flex h-full min-h-0 flex-1">
    <Sidebar collapsible="icon" aria-label="工程侧栏">
      <SidebarContent><WorkbenchSide at={at} /></SidebarContent>
    </Sidebar>
    <SidebarInset aria-label={page}>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </SidebarInset>
  </div>;
}
