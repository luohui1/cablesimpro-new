// One navigation bar around both modes. Each mode owns exactly one sidebar; only the workbench uses this provider's drawer.
import { Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { ModelBadge, ThemeToggle } from '@/kit/frame';
import { Icon, ProductMark } from '@/kit/icon';
import { cn } from '@/lib/utils';
import { useStatus } from '@/state/queries';
import { useTheme } from '@/state/theme';
import { lastPlace, modeOf, remember, type Mode } from './modes';

const MODES = [
  { id: 'agent', label: 'Agent', icon: 'agent/agent' },
  { id: 'workbench', label: '工作台', icon: 'nav/workbench' },
] satisfies { id: Mode; label: string; icon: string }[];

function ShellHeader({ mode, onModeChange }: { mode: Mode; onModeChange: (mode: Mode) => void }) {
  const { theme, toggle } = useTheme();
  const agent = useStatus().data?.agent;
  const { setOpenMobile } = useSidebar();
  useEffect(() => { setOpenMobile(false); }, [mode, setOpenMobile]);

  return <header className="flex h-12 min-w-0 shrink-0 items-center gap-2 border-b border-line bg-surface px-2 sm:gap-4 sm:px-4">
    <div className="flex shrink-0 items-center gap-2">
      {mode === 'workbench' && <SidebarTrigger />}
      <span className="flex shrink-0 items-center gap-2">
        <ProductMark className="size-5" />
        <span className="sr-only whitespace-nowrap text-sm font-semibold tracking-tight sm:not-sr-only">Cable Studio</span>
      </span>
    </div>
    <nav aria-label="模式" className="flex min-w-0 items-center gap-1">
      {MODES.map(item => <Button key={item.id} variant="ghost" size="sm" aria-pressed={item.id === mode}
        className={cn('motion-reduce:transition-none', item.id === mode && 'bg-subtle text-ink')}
        onClick={() => { if (item.id !== mode) onModeChange(item.id); }}>
        <Icon name={item.icon} data-icon="inline-start" className="hidden sm:block" />{item.label}
      </Button>)}
    </nav>
    <div className="ml-auto flex min-w-0 items-center gap-1">
      {mode === 'agent' && agent?.configured && agent.model && <ModelBadge className="hidden max-w-52 overflow-hidden lg:flex" name={agent.model} />}
      <ThemeToggle theme={theme} onToggle={toggle} />
    </div>
  </header>;
}

export function Shell() {
  const router = useRouter();
  const location = useRouterState({ select: state => state.location });
  useEffect(() => remember(location.pathname, location.searchStr), [location.pathname, location.searchStr]);
  const mode = modeOf(location.pathname);
  return <SidebarProvider>
    <ShellHeader mode={mode} onModeChange={next => router.history.push(lastPlace(next))} />
    <div className="min-h-0 min-w-0 flex-1"><Outlet /></div>
    {!location.pathname.startsWith('/gallery') && <Toaster position="top-right" />}
  </SidebarProvider>;
}
