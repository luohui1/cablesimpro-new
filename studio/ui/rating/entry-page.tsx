// /workbench: where the rating workbench is entered. With a cable in the address (/workbench?model=<library id>) or on the
// way to a new project (?new), it is the new-project screen; otherwise it opens the project used last, and with no project
// yet it offers to make the first.
import { getRouteApi, Link, Navigate } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Icon } from '@/kit/icon';
import { PageHeader } from '@/kit/workbench/page';
import { EmptyState } from '@/kit/workbench/premise';
import { useProjects } from '@/state/queries';
import { messageOf } from './edit';
import { RatingFrame } from './frame';
import { LAST_PROJECT } from './last';
import { StartScreen } from './project-start';

const route = getRouteApi('/workbench');

export function EntryPage() {
  const { model, new: starting, list: listing } = route.useSearch();
  const projects = useProjects();
  if (model || starting) return <RatingFrame creating><StartScreen key={model ?? 'new'} model={model} /></RatingFrame>;
  if (projects.isPending) return <RatingFrame />;
  if (projects.error) return <RatingFrame><EmptyState icon="status/error" title="连不上本机服务" description={messageOf(projects.error)} /></RatingFrame>;
  const list = projects.data;
  if (listing) return <RatingFrame>
    <PageHeader title="全部工程" primary={<Button render={<Link to="/workbench" search={{ new: true }} />} nativeButton={false}><Icon name="action/add" data-icon="inline-start" />新建工程</Button>} />
    {list.length === 0 ? <EmptyState icon="object/study" title="还没有工程" description="新建第一个载流量计算工程。" />
      : <div className="min-h-0 flex-1 overflow-auto p-4 md:px-6">
        <div className="overflow-hidden rounded-card border border-line">
          <Table aria-label="已保存的载流量工程">
            <TableHeader><TableRow><TableHead>工程名称</TableHead><TableHead>最近修改</TableHead></TableRow></TableHeader>
            <TableBody>{[...list].sort((a, b) => b.updated.localeCompare(a.updated)).map(item => <TableRow key={item.id}>
              <TableCell><Link to="/p/$projectId" params={{ projectId: item.id }} search={{}} className="font-medium text-ink underline-offset-4 hover:underline">{item.name}</Link></TableCell>
              <TableCell className="text-ink-2 tabular-nums">{new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.updated))}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </div>
      </div>}
  </RatingFrame>;
  if (list.length === 0) return <RatingFrame creating><StartScreen /></RatingFrame>;
  let last: string | null = null;
  try { last = localStorage.getItem(LAST_PROJECT); } catch { /* private browsing */ }
  const target = list.find(item => item.id === last) ?? [...list].sort((a, b) => b.updated.localeCompare(a.updated))[0];
  return <Navigate to="/p/$projectId" params={{ projectId: target.id }} search={{}} replace />;
}
