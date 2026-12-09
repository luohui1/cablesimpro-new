import { useAui, useAuiState } from '@assistant-ui/react';
import { Link } from '@tanstack/react-router';
import type { CardRef } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Disclosure } from '@/kit/disclosure';
import { Icon } from '@/kit/icon';
import { useProject } from '@/state/queries';
import { PROJECT_TASKS } from '../project-draft';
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
  const aui = useAui();
  const canDraft = useAuiState(state => !state.composer.text.trim() && !state.thread.isRunning);
  const liveProject = useProject(card.project).data;
  const current = liveProject?.meta.revision === card.expectedRevision;
  const stale = Boolean(liveProject && !current);
  const state = OUTCOME[card.status];
  const concerns = card.checks.filter(check => check.status !== 'pass');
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
      {concerns.length > 0 && <div className="flex flex-col gap-1" aria-label="需要留意的检查项">
        {concerns.map((check, index) => <CheckRow key={index} check={check} card={card} current={current} />)}
      </div>}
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
      <Item variant="muted" size="sm"><ItemContent><ItemDescription className="line-clamp-none">只检查已保存输入。未运行求解器、未修改工程，也不代表设计认证。</ItemDescription></ItemContent></Item>
    </CardContent>
    <CardFooter className="flex flex-wrap justify-end gap-2 border-line bg-surface">
      <Link to="/p/$projectId" params={{ projectId: card.project }} search={{ input: 'all', revision: card.expectedRevision }}
        className={buttonVariants({ variant: 'ghost', size: 'sm' })}><Icon name="action/external" data-icon="inline-start" />打开工程输入</Link>
      {card.status === 'ready' && current && <Button size="sm" disabled={!canDraft} onClick={() => aui.composer().setText(PROJECT_TASKS.rate.prompt)}>填入校核任务</Button>}
    </CardFooter>
  </Card>;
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
