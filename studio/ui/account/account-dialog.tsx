/**
 * Adapted from shadcn/ui sidebar-13 (Base UI), "A sidebar in a dialog".
 * https://github.com/shadcn-ui/ui/blob/f31ed81983653919dd4fe77aee4b4859f610f1dc/apps/v4/registry/bases/base/blocks/sidebar-13/components/settings-dialog.tsx
 * Copyright (c) 2023 shadcn. MIT; see SHADCN-SIDEBAR-13-LICENSE.txt.
 */
import type { RefObject } from 'react';
import { Link } from '@tanstack/react-router';
import { Gauge, Server, UserRound } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider } from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { useAccountAuth } from './auth';
import { AccountPanels, type AccountSection } from './account-page';
export type { AccountSection } from './account-page';

const sections = [
  { id: 'account', name: '账号', icon: UserRound },
  { id: 'quota', name: '组织额度', icon: Gauge },
  { id: 'compute', name: '超算与任务', icon: Server },
] as const;

export function AccountDialog({ open, onOpenChange, current, onSectionChange, returnFocus, onLeaveForLogin }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: AccountSection;
  onSectionChange: (section: AccountSection) => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
  onLeaveForLogin: () => void;
}) {
  const auth = useAccountAuth();
  const section = sections.find(item => item.id === current)!;
  const signedIn = auth.ready && !!auth.config?.enabled && !!auth.sessionId;
  const leaveDialog = () => { onOpenChange(false); onLeaveForLogin(); };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent finalFocus={returnFocus} className="studio-account-brand block w-11/12 max-w-none overflow-hidden p-0 md:max-w-3xl lg:max-w-4xl">
      <DialogTitle className="sr-only">我的</DialogTitle>
      <DialogDescription className="sr-only">查看账号、组织额度和超算任务。</DialogDescription>
      <SidebarProvider className="flex-row items-start bg-surface">
        <Sidebar collapsible="none" className="hidden h-auto w-48 shrink-0 self-stretch border-r border-line bg-canvas md:flex">
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu aria-label="账号设置">
                  {sections.map(item => (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton isActive={current === item.id} aria-current={current === item.id ? 'page' : undefined} onClick={() => onSectionChange(item.id)}>
                        <item.icon />
                        <span>{item.name}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <main className="flex studio-account-dialog-main min-w-0 flex-1 flex-col overflow-hidden">
          <header className="flex h-16 shrink-0 items-center gap-2 transition-all ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
            <div className="flex items-center gap-2 px-4">
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem className="hidden md:block">我的</BreadcrumbItem>
                  <BreadcrumbSeparator className="hidden md:block" />
                  <BreadcrumbItem><BreadcrumbPage>{section.name}</BreadcrumbPage></BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>
          </header>
          <nav aria-label="账号设置" className="flex shrink-0 items-center gap-1 overflow-x-auto px-4 pb-3 md:hidden">
            {sections.map(item => <Button key={item.id} size="sm" variant={current === item.id ? 'secondary' : 'ghost'} aria-current={current === item.id ? 'page' : undefined} onClick={() => onSectionChange(item.id)}>{item.name}</Button>)}
          </nav>
          <div key={current} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 pt-0">
            {!auth.ready ? <Skeleton className="h-12 w-full" aria-label="正在读取账号服务配置" />
              : signedIn && auth.sessionId
                ? <AccountPanels sessionId={auth.sessionId} current={current} />
                : <>
                  <Alert>
                    <AlertTitle>{auth.config?.enabled ? '尚未登录' : '云端账号未连接'}</AlertTitle>
                    <AlertDescription>{auth.config?.enabled ? '使用组织管理员提供的账号登录。'
                      : auth.config?.message || auth.error || '控制面不可用；本地工程和计算不受影响。'}</AlertDescription>
                  </Alert>
                  {auth.config?.enabled && <Link to="/login" onClick={leaveDialog} className={buttonVariants({ className: 'self-start' })}>登录</Link>}
                </>}
          </div>
        </main>
      </SidebarProvider>
    </DialogContent>
  </Dialog>;
}
