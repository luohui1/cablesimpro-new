// Workbench composition from shadcn Base Nova sidebar-07 and dashboard-01 (MIT).
// The sidebar and inset use the registry primitives; all business routes remain Studio's.
import type { ReactNode } from 'react';
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Sidebar, SidebarContent, SidebarHeader, SidebarInset } from '@/components/ui/sidebar';
import { WorkbenchSide, type SideAt } from './side';

export function TypeFrame({ at, children }: { at: SideAt; children: ReactNode }) {
  const section = at.kind === 'project' ? '载流量计算' : '电缆型号';
  const page = at.kind === 'series' ? '系列工作区' : at.kind === 'project' ? (at.id ? '工程工作区' : '工程列表') : '型号库';
  return <div className="flex h-full min-h-0 flex-1">
    <Sidebar collapsible="icon" aria-label="工程侧栏">
      <SidebarHeader className="h-10 shrink-0 justify-center border-b border-line px-3 group-data-[collapsible=icon]:hidden">
        <span className="text-xs font-medium text-ink-2">工程导航</span>
      </SidebarHeader>
      <SidebarContent><WorkbenchSide at={at} /></SidebarContent>
    </Sidebar>
    <SidebarInset>
      <header className="flex h-10 shrink-0 items-center border-b border-line px-4 md:px-5">
        <Breadcrumb aria-label="当前位置"><BreadcrumbList>
          <BreadcrumbItem>{section}</BreadcrumbItem><BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>{page}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList></Breadcrumb>
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </SidebarInset>
  </div>;
}
