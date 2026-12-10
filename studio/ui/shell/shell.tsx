// Shared workspace shell built with the existing shadcn Base Nova Sidebar in both modes.
import { Link, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { ChevronDown, FilePlus2, FolderPlus, Plus, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AccountDialog, type AccountSection } from '@/account/account-dialog';
import { AccountAuthProvider } from '@/account/auth';
import { Button, buttonVariants } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { AgentIconScope, WorkspaceIcon } from '@/kit/icon';
import { cn } from '@/lib/utils';
import { AgentSide, WorkbenchSide } from '@/types/side';
import { StudioBrand } from './brand';
import { NavUser } from './nav-user';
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

function WorkspaceFrame({ mode, path, accountLink, onModeChange }: { mode: Mode; path: string; accountLink: boolean; onModeChange: (mode: Mode) => void }) {
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const returnFocus = useRef<HTMLButtonElement>(null);
  const [accountOpen, setAccountOpen] = useState(accountLink);
  const [section, setSection] = useState<AccountSection>('account');
  useEffect(() => { setOpenMobile(false); }, [mode, setOpenMobile]);
  useEffect(() => { if (accountLink) { setSection('account'); setAccountOpen(true); } }, [accountLink]);
  const changeAccountOpen = (open: boolean) => {
    setAccountOpen(open);
    if (!open && accountLink) void router.navigate({ to: '/library', hash: '', replace: true });
  };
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
        <NavUser active={accountOpen} triggerRef={returnFocus} onOpenSection={next => { setSection(next); setAccountOpen(true); }} />
      </SidebarFooter>
    </Sidebar>
    <AccountDialog open={accountOpen} onOpenChange={changeAccountOpen} current={section} onSectionChange={setSection}
      returnFocus={returnFocus} onLeaveForLogin={() => setOpenMobile(false)} />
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
  useEffect(() => {
    if (location.pathname !== '/auth/callback' && location.pathname !== '/login') remember(location.pathname, location.searchStr);
  }, [location.pathname, location.searchStr]);
  const mode = modeOf(location.pathname);
  const switchMode = (next: Mode) => {
    if (next === mode) return;
    const remembered = lastPlace(next);
    const page = remembered.split(/[?#]/, 1)[0];
    router.history.push(page === '/auth/callback' || page === '/login' ? '/library' : remembered);
  };
  const authScreen = location.pathname === '/' || location.pathname === '/login' || location.pathname === '/auth/callback';
  return <AccountAuthProvider>{authScreen
    ? <div className="flex h-dvh min-h-0 w-full flex-col bg-canvas"><Outlet /><Toaster position="top-right" /></div>
    : <AgentIconScope enabled={mode === 'agent'}><SidebarProvider>
        <WorkspaceFrame path={location.pathname} mode={mode} accountLink={location.pathname === '/library' && location.hash === 'account'} onModeChange={switchMode} />
      </SidebarProvider></AgentIconScope>}
  </AccountAuthProvider>;
}
