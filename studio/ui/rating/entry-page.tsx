// The rating entry remembers the last opened project per browser; ?list shows the project list without redirecting.
// With a model or ?new, the existing project-start flow handles choosing a model and checking its conditions.
import { getRouteApi, Link, Navigate } from '@tanstack/react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Icon } from '@/kit/icon';
import { PageHeader } from '@/kit/workbench/page';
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

function NewCalculation({ compact = false }: { compact?: boolean }) {
  return <Button size={compact ? 'sm' : 'default'} render={<Link to="/workbench" search={{ new: true }} />} nativeButton={false}>
    <Icon name="action/add" data-icon="inline-start" />{compact ? '新建工程' : '从型号库开始校核'}
  </Button>;
}

function ProjectList({ items, remembered }: { items: ProjectMeta[]; remembered?: ProjectMeta }) {
  const next = remembered ?? items[0];
  return <RatingFrame>
    <PageHeader title="载流量工程" marks={<Badge variant="outline">{items.length} 个</Badge>}
      className="gap-2 px-3 sm:gap-4 sm:px-6" primary={next && <NewCalculation compact />} />
    {next ? <div className="min-h-0 min-w-0 flex-1 overflow-auto px-3 py-4 sm:px-6 sm:py-6">
      <section aria-labelledby="resume-project" className="mb-5 flex min-w-0 flex-col items-start gap-3 rounded-card border border-line bg-subtle p-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between sm:p-4">
        <div className="min-w-0">
          <h2 id="resume-project" className="m-0 text-xs font-medium text-ink-2">{remembered ? '本机上次打开' : '最近修改'}</h2>
          <p className="my-1 break-words text-h2 text-ink">{next.name}</p>
          <p className="m-0 text-xs text-ink-2 tabular-nums">修改于 <ProjectTime updated={next.updated} /></p>
        </div>
        <Button variant="outline" className="max-sm:w-full" render={<Link to="/p/$projectId" params={{ projectId: next.id }} search={{}} />} nativeButton={false}>
          继续校核
        </Button>
      </section>
      <h2 id="saved-projects" className="mb-2 mt-0 text-h3 text-ink">已保存的工程</h2>
      <div className="overflow-hidden rounded-card border border-line">
        <Table aria-labelledby="saved-projects" className="table-fixed">
          <TableHeader><TableRow>
            <TableHead scope="col">工程名称</TableHead>
            <TableHead scope="col" className="hidden w-44 sm:table-cell">最近修改</TableHead>
            <TableHead scope="col" className="w-20 text-right sm:w-24">操作</TableHead>
          </TableRow></TableHeader>
          <TableBody>{items.map(item => <TableRow key={item.id}>
            <TableCell className="whitespace-normal py-2">
              <p className="m-0 break-words font-medium text-ink">{item.name}</p>
              <p className="m-0 mt-1 break-words text-xs text-ink-2 tabular-nums">
                修订 {item.revision}<span className="sm:hidden"> · <ProjectTime updated={item.updated} /></span>
              </p>
            </TableCell>
            <TableCell className="hidden text-ink-2 tabular-nums sm:table-cell"><ProjectTime updated={item.updated} /></TableCell>
            <TableCell className="px-2 text-right sm:px-3">
              <Button variant="ghost" size="sm" render={<Link to="/p/$projectId" params={{ projectId: item.id }} search={{}} />}
                nativeButton={false} aria-label={`进入工程：${item.name}`}>进入</Button>
            </TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </div>
    </div> : <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon"><Icon name="object/study" /></EmptyMedia>
        <EmptyTitle>还没有载流量工程</EmptyTitle>
        <EmptyDescription>选一款电缆型号，填写敷设和工况，就能开始载流量校核。</EmptyDescription>
      </EmptyHeader>
      <EmptyContent><NewCalculation /></EmptyContent>
    </Empty>}
  </RatingFrame>;
}

export function EntryPage() {
  const { model, new: starting, list: listing } = route.useSearch();
  const projects = useProjects();
  if (model || starting) return <RatingFrame creating><StartScreen key={model ?? 'new'} model={model} /></RatingFrame>;
  if (projects.isPending) return <RatingFrame><EmptyState icon="status/pending" title="正在读取工程" description="从本机工作区载入已保存的工程。" /></RatingFrame>;
  if (projects.error) return <RatingFrame><EmptyState icon="status/error" title="连不上本机服务" description={messageOf(projects.error)} /></RatingFrame>;
  const items = [...projects.data].sort((a, b) => b.updated.localeCompare(a.updated));
  const remembered = items.find(item => item.id === lastOpened());
  if (listing) return <ProjectList items={items} remembered={remembered} />;
  const target = remembered ?? items[0];
  if (!target) return <RatingFrame creating><StartScreen /></RatingFrame>;
  return <Navigate to="/p/$projectId" params={{ projectId: target.id }} search={{}} replace />;
}
