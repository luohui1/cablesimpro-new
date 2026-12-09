// Shared workspace shell built with the existing shadcn Base Nova Sidebar in both modes.
import { Link, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { ChevronDown, FilePlus2, FolderPlus, Moon, Plus, Settings2, Sun, Upload } from 'lucide-react';
import { useEffect } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { AgentIconScope, WorkspaceIcon } from '@/kit/icon';
import { cn } from '@/lib/utils';
import { useStatus } from '@/state/queries';
import { useTheme } from '@/state/theme';
import { AgentSide, WorkbenchSide } from '@/types/side';
import { StudioBrand } from './brand';
import { lastPlace, modeOf, remember, type Mode } from './modes';

function CreateMenu({ mode }: { mode: Mode }) {
  const { setOpenMobile } = useSidebar();
  const close = () => setOpenMobile(false);
  if (mode === 'agent') return <Link to="/agent" search={{}}
    className={cn(buttonVariants({ variant: 'ghost' }), 'h-9 w-full justify-start rounded-nav border border-line bg-surface px-2 text-ink hover:bg-hover group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0')}
    aria-label="新建对话" onClick={close}>
    <WorkspaceIcon name="action/add" data-icon="inline-start" fallback={<Plus data-icon="inline-start" />} /><span className="group-data-[collapsible=icon]:hidden">新建对话</span>
  </Link>;
  const tile = 'flex size-7 shrink-0 items-center justify-center rounded-field bg-subtle text-ink-2';
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="outline" className="h-9 w-full justify-start gap-2 rounded-nav border-line bg-surface px-2 text-ink shadow-none hover:bg-hover group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0" aria-label="新建" />}>
      <Plus className="size-4 text-activity-blue-ink" />
      <span className="group-data-[collapsible=icon]:hidden">新建</span>
      <ChevronDown className="ml-auto size-4 text-ink-2 group-data-[collapsible=icon]:hidden" />
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-52" sideOffset={8} aria-label="新建操作">
      <DropdownMenuLink render={<Link to="/workbench" search={{ new: true }} onClick={close} />}>
        <span className={tile}><FolderPlus className="size-4" /></span>新建工程
      </DropdownMenuLink>
      <DropdownMenuLink render={<Link to="/library/new" search={{}} onClick={close} />}>
        <span className={tile}><FilePlus2 className="size-4" /></span>新建型号
      </DropdownMenuLink>
      <DropdownMenuSeparator />
      <DropdownMenuLink render={<Link to="/library/import" search={{}} onClick={close} />}>
        <span className={tile}><Upload className="size-4" /></span>导入结构表
      </DropdownMenuLink>
    </DropdownMenuContent>
  </DropdownMenu>;
}

function LocalSettings({ agent }: { agent: boolean }) {
  const { theme, toggle } = useTheme();
  const status = useStatus();
  return <Popover>
    <PopoverTrigger render={<Button variant="ghost" className={cn('w-full justify-start group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0', agent && 'h-9 rounded-nav px-2 text-ink-2 hover:bg-hover hover:text-ink')} aria-label="本机用户" />}>
      <WorkspaceIcon name="nav/settings" fallback={<Settings2 size={16} />} /><span className="group-data-[collapsible=icon]:hidden">本机用户</span>
      <WorkspaceIcon name="action/chevron-down" className={cn('ml-auto group-data-[collapsible=icon]:hidden', !agent && 'size-3.5')} fallback={<ChevronDown className="ml-auto group-data-[collapsible=icon]:hidden" size={14} />} />
    </PopoverTrigger>
    <PopoverContent side="top" align="start">
      <PopoverHeader><PopoverTitle>工作区设置</PopoverTitle></PopoverHeader>
      <Button variant="ghost" className="justify-start" onClick={toggle}>{theme === 'light' ? <WorkspaceIcon name="nav/theme-dark" fallback={<Moon />} /> : <WorkspaceIcon name="nav/theme-light" fallback={<Sun />} />}
        {theme === 'light' ? '切换深色' : '切换浅色'}
      </Button>
      <p className="m-0 px-2 text-sm text-ink-2">{status.data?.agent?.configured ? `Agent · ${status.data.agent.model ?? '已配置模型'}` : status.data ? 'Agent 模型未配置' : '模型状态未载入'}</p>
    </PopoverContent>
  </Popover>;
}

function WorkspaceFrame({ mode, path, onModeChange }: { mode: Mode; path: string; onModeChange: (mode: Mode) => void }) {
  const { setOpenMobile } = useSidebar();
  useEffect(() => { setOpenMobile(false); }, [mode, setOpenMobile]);
  const agent = mode === 'agent';
  return <div className="flex h-full min-h-0 w-full">
    <Sidebar variant="inset" collapsible="icon" aria-label="工程侧栏" className={cn(agent ? 'w-70' : 'w-60', 'border-0 data-[collapsible=icon]:w-14')}>
      <SidebarHeader className={cn('gap-3 px-3 pt-4 group-data-[collapsible=icon]:px-2', agent && 'gap-2 pb-2')}>
        <div className="flex min-h-11 items-center justify-between gap-2 group-data-[collapsible=icon]:justify-center">
          <Link to="/library" aria-label="CableSimPro 首页" onClick={() => setOpenMobile(false)}
            className="flex min-w-0 items-center gap-2 rounded-nav focus-visible:outline-2 focus-visible:outline-ring group-data-[collapsible=icon]:hidden">
            <StudioBrand />
          </Link>
          <SidebarTrigger className="hidden shrink-0 md:inline-flex" />
        </div>
        <ToggleGroup aria-label="工作台与 Agent" value={[mode]} onValueChange={value => {
          const next = value[0];
          if (next === 'agent' || next === 'workbench') onModeChange(next);
        }} className={cn('grid w-full grid-cols-2 gap-1 rounded-full bg-subtle p-1 group-data-[collapsible=icon]:hidden', agent && 'rounded-nav')}>
          <ToggleGroupItem value="workbench" className={cn('h-8 min-w-0 rounded-full border-0 bg-transparent text-sm font-medium data-pressed:bg-surface', agent && 'rounded-nav text-ink-2 data-pressed:text-ink')}>工作台</ToggleGroupItem>
          <ToggleGroupItem value="agent" className={cn('h-8 min-w-0 rounded-full border-0 bg-transparent text-sm font-medium data-pressed:bg-surface', agent && 'rounded-nav text-ink-2 data-pressed:text-ink')}>Agent</ToggleGroupItem>
        </ToggleGroup>
        <CreateMenu mode={mode} />
      </SidebarHeader>
      <SidebarContent className={cn('px-3 group-data-[collapsible=icon]:px-2')}>
        {mode === 'workbench' ? <WorkbenchSide /> : <AgentSide />}
      </SidebarContent>
      <SidebarFooter className={cn('gap-2 px-3 group-data-[collapsible=icon]:px-1', agent && 'group-data-[collapsible=icon]:px-2')}>
        <Separator />
        <LocalSettings agent={agent} />
      </SidebarFooter>
    </Sidebar>
    <SidebarInset aria-label={mode === 'agent' ? 'Agent' : '工作台'} className="md:my-2 md:mr-2 md:rounded-sheet">
      <header className="flex min-h-11 shrink-0 items-center gap-2 border-b border-line px-2 md:hidden">
        <SidebarTrigger />
        <Link to="/library" aria-label="CableSimPro 首页" className="flex min-w-0 items-center gap-2"><StudioBrand /></Link>
        <Button variant="ghost" className="ml-auto shrink-0" size="sm" onClick={() => onModeChange(mode === 'agent' ? 'workbench' : 'agent')}>{mode === 'agent' ? '工作台' : 'Agent'}</Button>
      </header>
      <div className="min-h-0 min-w-0 flex flex-1 flex-col"><Outlet /></div>
    </SidebarInset>
    {!path.startsWith('/gallery') && <Toaster position="top-right" />}
  </div>;
}

export function Shell() {
  const router = useRouter();
  const location = useRouterState({ select: state => state.location });
  useEffect(() => remember(location.pathname, location.searchStr), [location.pathname, location.searchStr]);
  const mode = modeOf(location.pathname);
  return <AgentIconScope enabled={mode === 'agent'}><SidebarProvider>
    <WorkspaceFrame path={location.pathname} mode={mode} onModeChange={next => { if (next !== mode) router.history.push(lastPlace(next)); }} />
  </SidebarProvider></AgentIconScope>;
}
