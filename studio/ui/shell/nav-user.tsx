/**
 * Adapted from the shadcn/ui Base UI sidebar-07 NavUser block (MIT).
 * https://github.com/shadcn-ui/ui/blob/f31ed81983653919dd4fe77aee4b4859f610f1dc/apps/v4/registry/bases/base/blocks/sidebar-07/components/nav-user.tsx
 * Copyright (c) 2023 shadcn. See licenses/shadcn-ui-MIT.txt.
 */
import { Avatar } from '@base-ui/react/avatar';
import { Menu } from '@base-ui/react/menu';
import { Link } from '@tanstack/react-router';
import { BadgeCheck, ChevronsUpDown, Gauge, LogIn, LogOut, Moon, Server, Sun, UserRound } from 'lucide-react';
import { useRef, type ComponentProps, type RefObject } from 'react';
import type { AccountSection } from '@/account/account-dialog';
import { useAccountAuth } from '@/account/auth';
import { useAccountProfile } from '@/account/queries';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import { useStatus } from '@/state/queries';
import { useTheme } from '@/state/theme';

type Identity = { name: string; detail: string; initials?: string };

function UserIdentity({ name, detail, initials }: Identity) {
  return <>
    <Avatar.Root data-slot="avatar" aria-hidden="true" className="relative flex size-8 shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-activity-blue-fill text-activity-blue-ink">
      <Avatar.Fallback data-slot="avatar-fallback" className="flex size-full items-center justify-center text-xs font-semibold">
        {initials || <UserRound className="size-4" />}
      </Avatar.Fallback>
    </Avatar.Root>
    <div className="grid min-w-0 flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
      <span className="truncate font-medium">{name}</span>
      <span className="truncate text-xs text-ink-2">{detail}</span>
    </div>
  </>;
}

function NavUserItem({ className, ...props }: ComponentProps<typeof Menu.Item>) {
  return <Menu.Item data-slot="dropdown-menu-item" closeOnClick
    className={cn('flex min-h-9 cursor-pointer select-none items-center gap-2 rounded-field px-2 py-1 text-sm font-medium outline-none data-highlighted:bg-activity-blue-fill data-highlighted:text-activity-blue-ink [&_svg]:size-4 [&_svg]:shrink-0', className)}
    {...props} />;
}

type NavUserProps = {
  active: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onOpenSection: (section: AccountSection) => void;
};

function NavUserMenu({ user, active, triggerRef, onOpenSection, signedIn }: NavUserProps & { user: Identity; signedIn: boolean }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const { config, logout, ready } = useAccountAuth();
  const { theme, toggle } = useTheme();
  const status = useStatus();
  // Wait for the menu to return focus before opening a separate modal.
  const pendingSection = useRef<AccountSection | null>(null);
  const agentStatus = status.data?.agent?.configured ? `Agent · ${status.data.agent.model ?? '已配置模型'}`
    : status.data ? 'Agent 模型未配置' : '模型状态未载入';
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu onOpenChangeComplete={open => {
          if (open || !pendingSection.current) return;
          const section = pendingSection.current;
          pendingSection.current = null;
          onOpenSection(section);
        }}>
          <DropdownMenuTrigger
            ref={triggerRef}
            aria-label="我的"
            render={<SidebarMenuButton size="lg" isActive={active} className="aria-expanded:bg-activity-blue-fill" />}
          >
            <UserIdentity {...user} />
            <ChevronsUpDown className="ml-auto size-4 text-ink-2 group-data-[collapsible=icon]:hidden" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="min-w-56 rounded-lg"
            side={isMobile ? 'top' : 'right'}
            align="end"
            sideOffset={4}
            aria-label="我的账号菜单"
          >
            <Menu.Group>
              <Menu.GroupLabel className="px-2 py-2 font-normal">
                <div className="flex items-center gap-2 text-left text-sm"><UserIdentity {...user} /></div>
              </Menu.GroupLabel>
            </Menu.Group>
            <DropdownMenuSeparator />
            <Menu.Group>
              <NavUserItem onClick={() => { pendingSection.current = 'account'; }}><BadgeCheck />账号</NavUserItem>
              <NavUserItem onClick={() => { pendingSection.current = 'quota'; }}><Gauge />组织额度</NavUserItem>
              <NavUserItem onClick={() => { pendingSection.current = 'compute'; }}><Server />超算与任务</NavUserItem>
            </Menu.Group>
            <DropdownMenuSeparator />
            <Menu.Group>
              <NavUserItem onClick={toggle}>{theme === 'light' ? <Moon /> : <Sun />}{theme === 'light' ? '切换深色' : '切换浅色'}</NavUserItem>
              <Menu.GroupLabel className="truncate px-2 py-1 text-xs text-ink-2">{agentStatus}</Menu.GroupLabel>
            </Menu.Group>
            {ready && (signedIn || config?.enabled) && <>
              <DropdownMenuSeparator />
              {signedIn
                ? <NavUserItem onClick={() => { setOpenMobile(false); void logout(); }}><LogOut />退出登录</NavUserItem>
                : <DropdownMenuLink render={<Link to="/login" onClick={() => setOpenMobile(false)} />}><LogIn className="size-4" />登录</DropdownMenuLink>}
            </>}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function SignedInNavUser({ sessionId, ...props }: NavUserProps & { sessionId: string }) {
  const { me, org } = useAccountProfile(sessionId);
  const name = me?.user.display_name?.trim() || me?.user.email || '已登录用户';
  const initials = me ? Array.from(name.split('@')[0].replace(/[^\p{L}\p{N}]/gu, '').toUpperCase()).slice(0, 2).join('') : undefined;
  return <NavUserMenu {...props} signedIn user={{ name, detail: org?.name || me?.user.email || '组织账号', initials }} />;
}

export function NavUser(props: NavUserProps) {
  const { config, ready, sessionId } = useAccountAuth();
  if (ready && config?.enabled && sessionId) return <SignedInNavUser key={sessionId} {...props} sessionId={sessionId} />;
  return <NavUserMenu {...props} signedIn={false} user={{
    name: '本机用户',
    detail: !ready ? '正在读取账号服务' : config?.enabled ? '尚未登录' : '本地工作模式',
  }} />;
}
