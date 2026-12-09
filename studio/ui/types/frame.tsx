// Page contents only. The one shadcn sidebar and inset live in the global shell.
import type { ReactNode } from 'react';
import type { SideAt } from './side';

export function TypeFrame({ at, children }: { at: SideAt; children: ReactNode }) {
  const label = at.kind === 'series' ? '系列工作区' : at.kind === 'project' ? (at.id ? '工程工作区' : '载流量工程') : '型号库';
  return <section aria-label={label} className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</section>;
}
