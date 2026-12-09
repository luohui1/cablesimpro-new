// The comparison opens actual CAD archives for the two saved run inputs. Opening a chat,
// or opening this viewer, never requests construction; only the explicit generation button can.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { lazy, Suspense, useState } from 'react';
import type { ProductCad } from '@shared/cad';
import type { RunRecord } from '@shared/types';
import { compact } from '@shared/format';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CardAction } from '@/kit/chat/cards';
import { Icon, Spinner } from '@/kit/icon';
import { ApiError, api } from '@/state/api';

const CadViewport = lazy(() => import('@/components/product-cad').then(module => ({ default: module.CadViewport })));

type ComparisonProps = { project: string; baseline: RunRecord; candidate: RunRecord };
type Side = 'baseline' | 'candidate';
type Inspection =
  | { status: 'ready'; cad: ProductCad; spec: string; version: number }
  | { status: 'missing'; reason: string; spec: string; version: number }
  | { status: 'unavailable'; reason: string };
type Ready = Extract<Inspection, { status: 'ready' }>;

const sides = { baseline: '基准', candidate: '对照' } as const;
const runName = (side: Side, run: RunRecord) => `${sides[side]} #${run.sequence}`;

function sameInput(a: RunRecord, b: RunRecord) {
  const left = a.inputs.cable, right = b.inputs.cable;
  return Boolean(left.content_sha256 && left.id === right.id && left.version === right.version && left.content_sha256 === right.content_sha256);
}

function sameArchive(a?: Inspection, b?: Inspection): a is Ready {
  return Boolean(a?.status === 'ready' && b?.status === 'ready' && a.spec === b.spec && a.version === b.version
    && a.cad.content_sha256 === b.cad.content_sha256 && a.cad.artifact_sha256 && a.cad.artifact_sha256 === b.cad.artifact_sha256);
}

const archiveKey = ({ project, baseline, candidate }: ComparisonProps, side: Side) =>
  ['run-comparison-cad', project, baseline.id, candidate.id, side] as const;

async function inspect(props: ComparisonProps, side: Side, generate = false) {
  const { project, baseline, candidate } = props;
  const response = await api.op<Inspection>('run.comparison_cad', {
    project, baseline: baseline.id, candidate: candidate.id, side, ...(generate && { generate: true }),
  });
  const saved = props[side].inputs.cable;
  if (response.status !== 'unavailable' && (response.spec !== saved.id || String(response.version) !== saved.version
    || (response.status === 'ready' && (response.cad.spec !== response.spec || response.cad.version !== response.version
      || response.cad.content_sha256 !== saved.content_sha256)))) {
    throw new ApiError({ code: 'COMPARISON_CAD_MISMATCH', message: '工件与运行保存的规格版本不同，未展示。' }, 409);
  }
  return response;
}

export function ComparisonCad(props: ComparisonProps) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant="outline" size="sm" />}>
      <Icon name="tool/view-3d" data-icon="inline-start" />三维结构对比
    </DialogTrigger>
    <DialogContent className="flex h-5/6 min-h-0 w-11/12 max-w-7xl flex-col gap-0 overflow-hidden p-0 motion-reduce:animate-none">
      <DialogHeader className="shrink-0 gap-1 border-b border-line px-4 py-3 pr-14">
        <DialogTitle>三维结构对比</DialogTitle>
        <DialogDescription>只展示与各次记录保存的型号版本一致的工件。</DialogDescription>
      </DialogHeader>
      {open && <ComparisonBody {...props} />}
    </DialogContent>
  </Dialog>;
}

export function ComparisonBody(props: ComparisonProps) {
  const [peel, setPeel] = useState(true);
  const client = useQueryClient();
  const baseline = useArchivedSide(props, 'baseline');
  const candidate = useArchivedSide(props, 'candidate');
  const left = baseline.error ? undefined : baseline.data;
  const right = candidate.error ? undefined : candidate.data;
  const shared = sameArchive(left, right) ? left : undefined;
  const comparable = left?.status === 'ready' && right?.status === 'ready';
  function generated(side: Side, data: Inspection) {
    client.setQueryData(archiveKey(props, side), data);
    if (data.status === 'ready' && sameInput(props.baseline, props.candidate)) {
      // Confirm the other's readout with the host before collapsing two records into a shared view.
      const other = side === 'baseline' ? 'candidate' : 'baseline';
      void client.invalidateQueries({ queryKey: archiveKey(props, other) });
    }
  }
  return <>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
      <ToggleGroup value={[peel ? 'peel' : 'solid']} onValueChange={value => value[0] && setPeel(value[0] === 'peel')} aria-label="结构显示方式">
        <ToggleGroupItem value="peel">分层剖切</ToggleGroupItem><ToggleGroupItem value="solid">完整装配</ToggleGroupItem>
      </ToggleGroup>
      {shared
        ? <Badge variant="secondary">两次记录共用同一工件</Badge>
        : comparable && <span className="text-xs text-ink-2">均从斜视打开，视角与缩放独立</span>}
    </div>
    <div className="@container min-h-0 flex-1 overflow-y-auto p-4" data-cad-comparison={shared ? 'shared' : 'sides'}>
      <div className={`grid grid-cols-1 gap-3 ${shared ? '' : '@2xl:grid-cols-2'}`}>
        {shared ? <Card size="sm" className="min-w-0 gap-0 py-0">
          <CardHeader className="gap-1 px-3 py-2">
            <CardTitle>{props.baseline.inputs.cable.name}</CardTitle>
            <CardDescription title={`工件 SHA-256：${shared.cad.artifact_sha256}`}>
              基准 #{props.baseline.sequence} 与对照 #{props.candidate.sequence} · 第 {shared.version} 版
            </CardDescription>
          </CardHeader>
          <ArchivedViewport data={shared.cad} peel={peel} tall />
          <CardFooter className="flex-wrap justify-end gap-2 bg-surface px-3 py-2">
            <RunLink project={props.project} side="baseline" run={props.baseline} />
            <RunLink project={props.project} side="candidate" run={props.candidate} />
            <StepDownload cad={shared.cad} />
          </CardFooter>
        </Card> : <>
          <ArchiveSide props={props} side="baseline" query={baseline} peel={peel} onFinished={generated} />
          <ArchiveSide props={props} side="candidate" query={candidate} peel={peel} onFinished={generated} />
        </>}
      </div>
    </div>
  </>;
}

function useArchivedSide(props: ComparisonProps, side: Side) {
  return useQuery({
    queryKey: archiveKey(props, side), queryFn: () => inspect(props, side), staleTime: Infinity, gcTime: 0, retry: false,
  });
}

function ArchiveSide({ props, side, query, peel, onFinished }: {
  props: ComparisonProps; side: Side; query: ReturnType<typeof useArchivedSide>; peel: boolean;
  onFinished: (side: Side, data: Inspection) => void;
}) {
  const run = props[side];
  const source = run.inputs.cable;
  const build = useMutation({ mutationFn: () => inspect(props, side, true), onSuccess: data => onFinished(side, data) });
  const saved = query.error ? undefined : query.data;
  const error = build.error ?? query.error;
  const hardError = error instanceof ApiError && error.status === 409;
  return <Card size="sm" aria-label={runName(side, run)} className="min-w-0 gap-0 py-0">
    <CardHeader className="gap-1 px-3 py-2">
      <CardTitle>{runName(side, run)}</CardTitle>
      <CardDescription title={saved?.status === 'ready' ? `工件 SHA-256：${saved.cad.artifact_sha256}` : undefined}>
        {source.name} · 第 {source.version} 版
      </CardDescription>
    </CardHeader>
    {saved?.status === 'ready' ? <ArchivedViewport data={saved.cad} peel={peel} /> : <CardContent className="flex min-h-48 min-w-0 flex-col items-center justify-center gap-2 border-t border-line bg-canvas px-3 py-4">
      {query.isPending || build.isPending ? <Working label={build.isPending ? '正在生成该版本工件…' : '正在读取工件…'} /> : <>
        <Alert variant={error && !hardError ? 'destructive' : 'default'}>
          <Icon name={error && !hardError ? 'status/error' : 'status/warning'} />
          <AlertTitle>{error ? '此工件未展示' : saved?.status === 'missing' ? '此版本尚无三维存档' : '无法使用三维工件'}</AlertTitle>
          <AlertDescription>{error?.message ?? saved?.reason ?? '没有可核对的原始工件。'}</AlertDescription>
        </Alert>
        {!hardError && saved?.status === 'missing' && <Button variant="outline" size="sm"
          aria-label={`为${runName(side, run)}生成此版 CAD`} disabled={query.isFetching} onClick={() => build.mutate()}>生成此版 CAD</Button>}
        {!hardError && query.isError && <Button variant="outline" size="sm" onClick={() => void query.refetch()}>重新读取</Button>}
      </>}
    </CardContent>}
    <CardFooter className="flex-wrap justify-end gap-2 bg-surface px-3 py-2">
      <RunLink project={props.project} side={side} run={run} />
      {saved?.status === 'ready' && <StepDownload cad={saved.cad} />}
    </CardFooter>
  </Card>;
}

function Working({ label }: { label: string }) {
  return <div role="status" className="flex items-center justify-center gap-2 text-sm text-ink-2"><Spinner />{label}</div>;
}

function ArchivedViewport({ data, peel, tall }: { data: ProductCad; peel: boolean; tall?: boolean }) {
  return <>
    <div className={`relative flex items-center justify-center overflow-hidden border-y border-line bg-canvas ${tall ? 'h-120' : 'h-88'}`}>
      <Suspense fallback={<Working label="正在打开三维视图…" />}>
        <CadViewport navigation className="absolute inset-0" data={data} cutaway={peel} selected="" />
      </Suspense>
    </div>
    <p className="m-0 px-3 pt-2 text-xs text-ink-2 tabular-nums">Ø {compact(data.model.outer_diameter_m * 1000)} mm · {data.model.layers.length} 层</p>
  </>;
}

function RunLink({ project, side, run }: { project: string; side: Side; run: RunRecord }) {
  return <Link to="/p/$projectId" params={{ projectId: project }} search={{ run: run.id }}
    className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
    <Icon name="action/external" data-icon="inline-start" />打开{runName(side, run)}
  </Link>;
}

function StepDownload({ cad }: { cad: ProductCad }) {
  return <CardAction icon="action/export" onClick={() => void import('@/components/product-cad').then(({ download }) =>
    download(cad.model.step_text, `${cad.spec}-第${cad.version}版.step`, 'application/step'))}>下载 STEP</CardAction>;
}
