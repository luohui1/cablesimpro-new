import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import { fixed } from '@shared/format';
import type { CardRef, RunRecord } from '@shared/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Disclosure } from '@/kit/disclosure';
import { Icon, Spinner } from '@/kit/icon';
import { api, ApiError } from '@/state/api';
import { useProject, useRun } from '@/state/queries';
import { inputForPreflightPath, inputLabel } from '../preflight-input';

type Preflight = Extract<CardRef, { kind: 'rating_preflight' }>;
type Check = Preflight['checks'][number];
const OUTCOME = {
  ready: { title: '已通过输入预检', tone: 'outline', icon: 'action/check' },
  limited: { title: '可运行，证据有限', tone: 'attention', icon: 'status/warning' },
  blocked: { title: '缺项或超出适用范围', tone: 'attention', icon: 'status/error' },
} as const;
const CHECK = {
  pass: { title: '通过', icon: 'action/check', className: 'text-success' },
  note: { title: '提示', icon: 'status/warning', className: 'text-attention-ink' },
  blocked: { title: '阻塞', icon: 'status/error', className: 'text-error' },
} as const;

const SOURCE: Record<string, string> = { demo: '演示型号', public: '公开型号', factory: '厂家型号' };
const REVIEW: Record<string, string> = { draft: '草稿', submitted: '已送审', reviewed: '已复核', published: '已发布' };

export function RatingPreflightResult({ card }: { card: Preflight }) {
  const liveProject = useProject(card.project).data;
  const manifest = card.evidence?.manifest_sha256;
  const inputs = card.evidence?.inputs_sha256;
  const current = liveProject?.meta.revision === card.expectedRevision && (!inputs || liveProject.inputs_sha256 === inputs);
  const stale = Boolean(liveProject && !current);
  const canRun = card.status !== 'blocked' && Boolean(inputs && manifest);
  const saved = inputs ? liveProject?.runs.find(run =>
    run.kind === 'rating' && run.by === 'human' && run.preflight_revision === card.expectedRevision && run.inputs_sha256 === inputs) : undefined;
  const state = OUTCOME[card.status];
  const blockers = card.checks.filter(check => check.status === 'blocked');
  const notes = card.checks.filter(check => check.status === 'note');
  const passed = card.checks.filter(check => check.status === 'pass');
  return <Card size="sm" data-card="rating-preflight" className="min-w-0 gap-3 rounded-2xl border border-line bg-surface motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
    <CardHeader>
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="module/standard-check" className="text-ink-2" />
        <CardTitle>载流量工程预检</CardTitle>
        <Badge variant={state.tone}><Icon name={state.icon} data-icon="inline-start" />{state.title}</Badge>
        {stale && <Badge variant="attention">历史预检</Badge>}
      </div>
      <CardDescription className="wrap-anywhere">修订 {card.expectedRevision} · {card.method.name}{card.method.version ? ` ${card.method.version}` : ''}{card.method.tier ? ` · 方法等级：${card.method.tier}` : ''}</CardDescription>
    </CardHeader>
    <CardContent className="flex min-w-0 flex-col gap-2">
      {blockers.length > 0 && <div className="flex flex-col gap-1" aria-label="阻塞项">
        {blockers.map((check, index) => <CheckRow key={index} check={check} card={card} current={current} />)}
      </div>}
      {notes.length > 0 && <Disclosure title={`${notes.length} 项注意事项`} className="rounded-xl border border-line">
        <div className="flex flex-col gap-1 p-2">{notes.map((check, index) => <CheckRow key={index} check={check} />)}</div>
      </Disclosure>}
      {passed.length > 0 && <Disclosure title={`${passed.length} 项已通过`} className="rounded-xl border border-line">
        <div className="flex flex-col gap-1 p-2">{passed.map((check, index) => <CheckRow key={index} check={check} />)}</div>
      </Disclosure>}
      {card.constraints.length > 0 && <Disclosure title="方法范围与限制" className="rounded-xl border border-line">
        <ul className="m-0 list-disc space-y-1 px-5 pb-3 text-sm text-ink-2">{card.constraints.map((text, index) => <li key={index}>{text}</li>)}</ul>
      </Disclosure>}
      {card.evidence && <Disclosure title="预检数据来源" className="rounded-xl border border-line">
        <dl className="m-0 grid gap-2 px-4 pb-3 text-sm">
          <div><dt className="text-ink-2">结构来源</dt><dd className="m-0 wrap-anywhere">{SOURCE[card.evidence.source_state] ?? card.evidence.source_state}{card.evidence.source_review ? ` · ${REVIEW[card.evidence.source_review] ?? card.evidence.source_review}` : ''}</dd></div>
          <div><dt className="text-ink-2">输入 SHA-256</dt><dd className="m-0 break-all font-mono text-xs">{card.evidence.inputs_sha256}</dd></div>
          <div><dt className="text-ink-2">电缆结构 SHA-256</dt><dd className="m-0 break-all font-mono text-xs">{card.evidence.cable_content_sha256}</dd></div>
          {card.evidence.manifest_sha256 && <div><dt className="text-ink-2">方法清单 SHA-256</dt><dd className="m-0 break-all font-mono text-xs">{card.evidence.manifest_sha256}</dd></div>}
        </dl>
      </Disclosure>}
      <Item variant="muted" size="sm"><ItemContent><ItemDescription className="line-clamp-none">预检本身不运行求解器、不修改工程，也不代表设计认证。</ItemDescription></ItemContent></Item>
    </CardContent>
    <CardFooter className="flex flex-wrap justify-end gap-2 border-line bg-surface">
      <Link to="/p/$projectId" params={{ projectId: card.project }} search={{ input: 'all', revision: card.expectedRevision }}
        className={buttonVariants({ variant: 'ghost', size: 'sm' })}><Icon name="action/external" data-icon="inline-start" />打开工程输入</Link>
      {stale && liveProject && <Link to="/agent" search={{ project: card.project, revision: liveProject.meta.revision, task: 'preflight' }}
        className={buttonVariants({ variant: 'outline', size: 'sm' })}>按当前输入重新预检</Link>}
    {canRun && inputs && manifest && <CheckedRatingAction
      key={JSON.stringify([card.project, card.expectedRevision, inputs, manifest, card.status])}
      current={current} limited={card.status === 'limited'} project={card.project} revision={card.expectedRevision} inputs={inputs} manifest={manifest} savedId={saved?.id}
    />}
    </CardFooter>
  </Card>;
}

function CheckedRatingAction({ current, limited, project, revision, inputs, manifest, savedId }: {
  current: boolean; limited: boolean; project: string; revision: number; inputs: string; manifest: string; savedId?: string;
}) {
  const locked = useRef(false);
  const cache = useQueryClient();
  const archived = useRun(project, savedId).data;
  const run = useMutation({
    mutationFn: () => api.op<RunRecord>('run.rate_checked', {
      project, expected_revision: revision, inputs_sha256: inputs, manifest_sha256: manifest,
    }),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: ['project', project] }); },
    onSettled: () => { locked.current = false; },
  });
  const matches = (item: RunRecord | undefined) => item && item.kind === 'rating' && item.project.id === project
    && item.preflight_revision === revision && item.inputs_sha256 === inputs && item.manifest_sha256 === manifest;
  const result = matches(run.data) ? run.data : matches(archived) ? archived : undefined;
  const allowed = result?.status === 'succeeded' ? result.summary?.ampacity?.value_a : undefined;
  const hasCurrent = typeof allowed === 'number' && Number.isFinite(allowed);
  const issue = run.error instanceof ApiError ? run.error.issue : undefined;
  const unreadable = Boolean(run.data && !result);
  const failure = result?.status === 'failed' ? result.result.cases.find(item => item.error)?.error : undefined;
  if (!current && run.isIdle && !result) return null;
  return <>
    {unreadable && <Alert variant="destructive"><Icon name="status/error" /><AlertTitle>运行记录与预检不匹配</AlertTitle><AlertDescription>请在工程运行记录中核对，不在此显示允许电流。</AlertDescription></Alert>}
    {run.error && <Alert variant="destructive" role="alert">
      <Icon name="status/error" />
      <AlertTitle>未能运行校核</AlertTitle>
      <AlertDescription>
        <span className="wrap-anywhere">{issue?.message ?? '本机没有返回可读的校核结果。'}</span>
        {issue?.path && <span className="wrap-anywhere font-mono text-xs">{issue.path}</span>}
      </AlertDescription>
    </Alert>}
    {result && <Item size="sm" variant="muted" role="status" className="order-first min-w-0 basis-full">
      <ItemContent>
        <ItemTitle>{hasCurrent ? `${limited ? '参考允许电流' : '允许电流'} ${fixed(allowed)} A` : result.status === 'failed' ? '校核未通过' : '运行已保存，未返回允许电流'}</ItemTitle>
        <ItemDescription className="line-clamp-none wrap-anywhere">运行 #{result.sequence}{failure ? ` · ${failure.message}` : limited ? ' · 参考结果，证据有限' : ''}</ItemDescription>
      </ItemContent>
      <Link to="/p/$projectId" params={{ projectId: result.project.id }} search={{ run: result.id }} className={buttonVariants({ variant: 'outline', size: 'xs' })}>
        查看运行<Icon name="action/chevron-right" data-icon="inline-end" />
      </Link>
    </Item>}
    {!result && !unreadable && !savedId && (current || run.isPending) && <div className="flex flex-wrap items-center justify-end gap-2">
      {limited && <span className="text-xs text-ink-2">仅作参考，不用于工程批准</span>}
      <Button size="sm" disabled={!current || run.isPending} onClick={() => {
        if (!current || locked.current) return;
        locked.current = true;
        run.mutate();
      }}>
        {run.isPending && <Spinner />}
        {run.isPending ? '正在运行校核' : limited ? '运行参考校核' : '运行载流量校核'}
      </Button>
    </div>}
  </>;
}

function CheckRow({ check, card, current }: { check: Check; card?: Preflight; current?: boolean }) {
  const status = CHECK[check.status];
  const field = inputForPreflightPath(check.path);
  const target = current && field ? field : 'all';
  return <Item size="sm" variant="muted" className="min-w-0 flex-nowrap items-start">
    <ItemMedia variant="icon" className={status.className}><Icon name={status.icon} /></ItemMedia>
    <ItemContent>
      <ItemTitle className="line-clamp-none flex-wrap">{check.label}<Badge variant={check.status === 'blocked' ? 'attention' : 'outline'}>{status.title}</Badge></ItemTitle>
      <ItemDescription className="line-clamp-none wrap-anywhere">{check.detail}</ItemDescription>
      {check.path && <ItemDescription className="line-clamp-none wrap-anywhere font-mono text-xs">{check.path}</ItemDescription>}
      {check.status === 'blocked' && card && check.path && <div className="mt-1 flex flex-wrap items-center gap-1">
        <Link to="/p/$projectId" params={{ projectId: card.project }} search={{ input: target, revision: card.expectedRevision }}
          className={buttonVariants({ variant: 'outline', size: 'xs' })}><Icon name="action/external" data-icon="inline-start" />{target === 'all' ? '查看工程参数' : `定位${inputLabel(target)}`}</Link>
        {!field && <ItemDescription className="line-clamp-none">该项没有对应的编辑控件。</ItemDescription>}
      </div>}
    </ItemContent>
  </Item>;
}
