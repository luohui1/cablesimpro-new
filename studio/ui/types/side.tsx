// Project navigation adapted from the official shadcn sidebar-07 block (MIT).
import { Link, useRouterState } from '@tanstack/react-router';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { Icon } from '@/kit/icon';
import { useProductLibrary, useProjects } from '@/state/queries';
import type { ReactElement, ReactNode } from 'react';

export type SideAt = { kind: 'library' } | { kind: 'series'; id: string } | { kind: 'project'; id?: string; creating?: boolean } | { kind: 'none' };

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <SidebarGroup>
    <SidebarGroupLabel>{title}</SidebarGroupLabel>
    <SidebarGroupContent><SidebarMenu>{children}</SidebarMenu></SidebarGroupContent>
  </SidebarGroup>;
}

function Entry({ name, icon, render, active, secondary, primary, count }: { name: string; icon: string; render: ReactElement; active?: boolean; secondary?: boolean; primary?: boolean; count?: number }) {
  const { isMobile, setOpenMobile } = useSidebar();
  return <SidebarMenuItem className={secondary ? 'group-data-[collapsible=icon]:hidden' : undefined}>
    <SidebarMenuButton render={render} variant={primary ? 'outline' : 'default'} isActive={active} aria-current={active ? 'page' : undefined}
      aria-label={name} title={secondary ? name : undefined} tooltip={secondary ? undefined : name}
      onClick={() => { if (isMobile) setOpenMobile(false); }}
      className={secondary ? 'text-ink-2 motion-reduce:transition-none' : 'motion-reduce:transition-none'}>
      <Icon name={icon} /><span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">{name}</span>
      {count !== undefined && <span className="text-xs tabular-nums text-ink-2 group-data-[collapsible=icon]:hidden">{count}</span>}
    </SidebarMenuButton>
  </SidebarMenuItem>;
}

export function WorkbenchSide({ at }: { at: SideAt }) {
  const library = useProductLibrary();
  const projects = useProjects();
  const pathname = useRouterState({ select: state => state.location.pathname });
  const openSeries = at.kind === 'series' ? library.data?.find(item => item.id === at.id) : undefined;
  const latestProjects = [...(projects.data ?? [])].sort((a, b) => b.updated.localeCompare(a.updated));
  const openProject = at.kind === 'project' ? latestProjects.find(item => item.id === at.id) : undefined;
  const projectsShown = latestProjects.slice(0, 6);
  if (openProject && !projectsShown.includes(openProject)) projectsShown.push(openProject);
  return <nav aria-label="工作台">
    <Group title="工作台">
      <Entry primary name="新建工程" icon="action/add" active={at.kind === 'project' && Boolean(at.creating)} render={<Link to="/workbench" search={{ new: true }} />} />
      <Entry name="型号库" icon="nav/library" active={at.kind === 'library'} render={<Link to="/library" />} />
      {openSeries && <Entry secondary name={openSeries.name} icon="nav/cable-type" active render={<Link to="/library/$seriesId" params={{ seriesId: openSeries.id }} search={{}} />} />}
      <Entry name="全部工程" icon="object/study" active={pathname === '/workbench' && !(at.kind === 'project' && at.creating)} count={projects.data?.length} render={<Link to="/workbench" search={{ list: true }} />} />
    </Group>
    {projectsShown.length > 0 && <Group title="最近修改的工程">
      {projectsShown.map(item => <Entry key={item.id} secondary name={item.name} icon="calc/ampacity" active={at.kind === 'project' && at.id === item.id}
        render={<Link to="/p/$projectId" params={{ projectId: item.id }} search={{}} />} />)}
    </Group>}
  </nav>;
}
