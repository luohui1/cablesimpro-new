// Grouped, functional links for the shadcn workspace sidebar.
import { Link, useRouterState } from '@tanstack/react-router';
import { ChevronDown, Ellipsis, Files, Folder, History, Layers3, Lightbulb } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLink, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useState, type ReactElement, type ReactNode } from 'react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { Icon, Spinner } from '@/kit/icon';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { useChats, useProjects } from '@/state/queries';
export type SideAt = { kind: 'library' } | { kind: 'series'; id: string } | { kind: 'project'; id?: string; creating?: boolean } | { kind: 'none' };

function Group({ title, children, agent }: { title?: string; children: ReactNode; agent?: boolean }) {
  return <SidebarGroup className={cn('px-0 py-1', agent && 'py-0')}>
    {title && <SidebarGroupLabel className={agent ? 'h-8 px-2 text-ink-2' : undefined}>{title}</SidebarGroupLabel>}
    <SidebarGroupContent><SidebarMenu className={agent ? 'gap-0' : 'gap-1'}>{children}</SidebarMenu></SidebarGroupContent>
  </SidebarGroup>;
}
function Entry({ name, icon, render, active, nested, running, agent, workbench }: {
  name: string; icon: ReactNode; render: ReactElement; active?: boolean; nested?: boolean; running?: boolean; agent?: boolean; workbench?: boolean;
}) {
  const { setOpenMobile } = useSidebar();
  return <SidebarMenuItem className={nested ? 'group-data-[collapsible=icon]:hidden' : undefined}>
    <SidebarMenuButton render={render} isActive={active} aria-current={active ? 'page' : undefined} aria-label={name}
      tooltip={running ? `${name} · 正在处理` : name} onClick={() => setOpenMobile(false)}
      className={cn('motion-reduce:transition-none', nested && 'pl-6 text-ink-2', (agent || workbench) &&
        'h-9 rounded-nav text-ink hover:bg-hover hover:text-ink data-active:bg-activity-blue-fill data-active:text-activity-blue-ink data-active:hover:bg-activity-blue-fill data-active:hover:text-activity-blue-ink')}>
      {icon}<span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">{name}</span>
      {running && <Spinner aria-label="正在处理" className="group-data-[collapsible=icon]:hidden" />}
    </SidebarMenuButton>
  </SidebarMenuItem>;
}

export function WorkbenchSide() {
  const path = useRouterState({ select: state => state.location.pathname });
  const projects = useProjects();
  const current = projects.data?.find(item => path === '/p/' + item.id);
  const { setOpenMobile } = useSidebar();
  const close = () => setOpenMobile(false);
  const otherActive = path === '/runs' || path === '/methods' || path === '/legacy-history' || path === '/remote-results' || path === '/fem-plan';
  return <nav aria-label="工作台导航" className="flex flex-col gap-2">
    <SidebarMenu>
      <Entry workbench name="型号库" icon={<Layers3 />} active={path === '/library' || /^\/library\/(?!new$|import$)/.test(path)} render={<Link to="/library" />} />
      <Entry workbench name="工程" icon={<Folder />} active={path === '/workbench' || (path.startsWith('/p/') && !current)} render={<Link to="/workbench" search={{ list: true }} />} />
      {current && <Entry workbench nested name={current.name} icon={<Folder />} active
        render={<Link to="/p/$projectId" params={{ projectId: current.id }} search={{}} />} />}
      <Entry workbench name="场景与结果" icon={<Icon name="result/field" />} active={path === '/scenarios'} render={<Link to="/scenarios" />} />
      <Entry workbench name="交付文件" icon={<Files />} active={path === '/deliveries'} render={<Link to="/deliveries" />} />
    </SidebarMenu>
    <SidebarMenu className="border-t border-line pt-2">
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton aria-label="更多工具" isActive={otherActive} className="h-9 rounded-nav text-ink-2 data-active:bg-activity-blue-fill data-active:text-activity-blue-ink" />}>
            <Ellipsis /><span className="flex-1 group-data-[collapsible=icon]:hidden">更多工具</span>
            <ChevronDown className="group-data-[collapsible=icon]:hidden" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-44" sideOffset={6} aria-label="更多工具">
            <DropdownMenuLink aria-current={path === '/runs' ? 'page' : undefined} render={<Link to="/runs" onClick={close} />}><History className="size-4 text-ink-2" />运行记录</DropdownMenuLink>
            <DropdownMenuLink aria-current={path === '/methods' ? 'page' : undefined} render={<Link to="/methods" onClick={close} />}><Lightbulb className="size-4 text-ink-2" />计算方法</DropdownMenuLink>
            <DropdownMenuLink aria-current={path === '/fem-plan' ? 'page' : undefined} render={<Link to="/fem-plan" onClick={close} />}><Layers3 className="size-4 text-ink-2" />FEM 工况计划</DropdownMenuLink>
            <DropdownMenuLink aria-current={path === '/remote-results' ? 'page' : undefined} render={<Link to="/remote-results" onClick={close} />}><Files className="size-4 text-ink-2" />超算结果回执</DropdownMenuLink>
            <DropdownMenuLink aria-current={path === '/legacy-history' ? 'page' : undefined} render={<Link to="/legacy-history" onClick={close} />}><Files className="size-4 text-ink-2" />旧工程存档</DropdownMenuLink>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  </nav>;
}

const chatGroups = ['今天', '昨天', '近 7 天', '更早'] as const;
function chatGroup(updated: string, now: Date) {
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const elapsed = (day(now) - day(new Date(updated))) / 86_400_000;
  return elapsed <= 0 ? 0 : elapsed === 1 ? 1 : elapsed < 7 ? 2 : 3;
}

export function AgentSide() {
  const path = useRouterState({ select: state => state.location.pathname });
  const [search, setSearch] = useState('');
  const chats = useChats();
  const filtered = (chats.data ?? []).filter(chat => chat.title.toLowerCase().includes(search.trim().toLowerCase()));
  const now = new Date();
  const groups = chatGroups.map((name, index) => ({ name, chats: filtered.filter(chat => chatGroup(chat.updated, now) === index) }));
  return <nav aria-label="Agent 对话导航" className="flex min-w-0 flex-col gap-3 pt-1">
    <div className="group-data-[collapsible=icon]:hidden">
      <InputGroup className="h-9 rounded-nav border-line bg-surface">
        <InputGroupAddon className="text-ink-2"><Icon name="action/search" /></InputGroupAddon>
        <InputGroupInput aria-label="搜索对话" placeholder="搜索对话" value={search} onChange={event => setSearch(event.target.value)} />
      </InputGroup>
    </div>
    {chats.isPending || !filtered.length ? <Group agent title="对话历史">
      {chats.isPending ? <SidebarMenuItem><Skeleton className="h-8 w-full" /></SidebarMenuItem>
        : <SidebarMenuItem className="px-2 py-2 text-sm text-ink-2 group-data-[collapsible=icon]:hidden">
          {chats.isError ? '无法读取对话' : search ? '没有匹配的对话' : '还没有保存的对话'}
        </SidebarMenuItem>}
    </Group> : groups.map(group => group.chats.length > 0 && <Group agent key={group.name} title={group.name}>
      {group.chats.map(chat => <Entry agent key={chat.id} name={chat.title || '新对话'} icon={<Icon name="agent/message" />} running={chat.running}
        active={path === `/chat/${chat.id}`} render={<Link to="/chat/$sessionId" params={{ sessionId: chat.id }} />} />)}
    </Group>)}
    <div className="border-t border-line pt-2 group-data-[collapsible=icon]:border-0 group-data-[collapsible=icon]:pt-0">
      <Group agent title="工程"><Entry agent name="运行记录" icon={<Icon name="nav/recent" />} render={<Link to="/runs" />} /></Group>
    </div>
  </nav>;
}
