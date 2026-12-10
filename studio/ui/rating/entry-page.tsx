// The rating entry remembers the last opened project per browser; ?list shows the project picker without redirecting.
// With a model or ?new, the existing project-start flow handles choosing a model and checking its conditions.
import { getRouteApi, Link, Navigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Icon } from '@/kit/icon';
import { EntryHero, EntrySearch } from '@/kit/workbench/entry';
import { EmptyState } from '@/kit/workbench/premise';
import { useProjects } from '@/state/queries';
import type { ProjectMeta } from '@shared/types';
import { messageOf } from './edit';
import { RatingFrame } from './frame';
import { LAST_PROJECT } from './last';
import { StartScreen } from './project-start';

const route = getRouteApi('/workbench');
const editedAt = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function lastOpened() {
  try { return localStorage.getItem(LAST_PROJECT); } catch { return null; }
}

function ProjectTime({ updated }: { updated: string }) {
  const date = new Date(updated);
  return Number.isNaN(date.getTime()) ? <span>未记录修改时间</span> : <time dateTime={updated}>{editedAt.format(date)}</time>;
}

function NewCalculation() {
  return <Link to="/workbench" search={{ new: true }} className={buttonVariants()}>
    <Icon name="action/add" data-icon="inline-start" />新建工程
  </Link>;
}

function ProjectList({ items, remembered }: { items: ProjectMeta[]; remembered?: ProjectMeta }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const matches = items.filter(item => !term || item.name.toLocaleLowerCase().includes(term));
  const recent = matches.find(item => item.id === remembered?.id);
  const shown = recent ? [recent, ...matches.filter(item => item.id !== recent.id)] : matches;
  return <RatingFrame>
    <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 pb-6 sm:px-6">
      <EntryHero title="载流量工程"
        search={<EntrySearch label="搜索载流量工程" placeholder="搜索已保存的工程" value={query} onChange={setQuery} />}
        actions={<><NewCalculation /><Link to="/air-rating" className={buttonVariants({ variant: 'outline' })}><Icon name="run/run" data-icon="inline-start" />空气敷设计算</Link><Link to="/periodic-rating" className={buttonVariants({ variant: 'outline' })}><Icon name="action/add" data-icon="inline-start" />周期负荷温升</Link><Link to="/emergency-rating" className={buttonVariants({ variant: 'outline' })}><Icon name="run/run" data-icon="inline-start" />应急负荷校核</Link><Link to="/library" className={buttonVariants({ variant: 'outline' })}><Icon name="nav/library" data-icon="inline-start" />打开型号库</Link></>} />
      <section className="mx-auto w-full max-w-2xl" aria-labelledby="saved-projects">
        <div className="mb-1 flex min-w-0 items-center justify-between gap-3 border-b border-line px-2 pb-2">
          <h2 id="saved-projects" className="m-0 text-sm font-semibold text-ink">{term ? '搜索结果' : '最近工程'}</h2>
          <span role="status" className="text-xs text-ink-2 tabular-nums">{shown.length} 个工程</span>
        </div>
        {shown.length ? <ItemGroup aria-labelledby="saved-projects" className="gap-0">
          {shown.map(item => <div key={item.id} role="listitem">
            <Item size="sm" className="flex-nowrap rounded-lg p-2"
              render={<Link to="/p/$projectId" params={{ projectId: item.id }} search={{}} />}
              aria-label={`进入工程：${item.name}`}>
              <ItemMedia variant="tile"><Icon name="object/study" /></ItemMedia>
              <ItemContent>
                <ItemTitle className="block w-full truncate text-ink">{item.name}</ItemTitle>
                <ItemDescription className="min-w-0 truncate text-xs tabular-nums">修订 {item.revision} · <ProjectTime updated={item.updated} /></ItemDescription>
              </ItemContent>
              <ItemActions className="ml-auto shrink-0">
                {item.id === recent?.id && <Badge variant="secondary" className="hidden sm:inline-flex">上次打开</Badge>}
                <Icon name="action/chevron-right" />
              </ItemActions>
            </Item>
          </div>)}
        </ItemGroup> : <p className="m-0 px-2 py-8 text-center text-sm text-ink-2">
          {term ? '没找到匹配的工程。' : '还没有载流量工程。'}
        </p>}
      </section>
    </div>
  </RatingFrame>;
}

export function EntryPage() {
  const { model, layout, new: starting, list: listing } = route.useSearch();
  const projects = useProjects();
  if (model || starting) return <RatingFrame creating><StartScreen key={`${model ?? 'new'}:${layout ?? ''}`} model={model} layout={layout} /></RatingFrame>;
  if (projects.isPending) return <RatingFrame><EmptyState icon="status/pending" title="正在读取工程" description="从本机工作区载入已保存的工程。" /></RatingFrame>;
  if (projects.error) return <RatingFrame><EmptyState icon="status/error" title="连不上本机服务" description={messageOf(projects.error)}
    action={<Button variant="outline" onClick={() => void projects.refetch()}>重新读取</Button>} /></RatingFrame>;
  const items = [...projects.data].sort((a, b) => b.updated.localeCompare(a.updated));
  const remembered = items.find(item => item.id === lastOpened());
  if (listing) return <ProjectList items={items} remembered={remembered} />;
  const target = remembered ?? items[0];
  if (!target) return <RatingFrame creating><StartScreen /></RatingFrame>;
  return <Navigate to="/p/$projectId" params={{ projectId: target.id }} search={{}} replace />;
}
