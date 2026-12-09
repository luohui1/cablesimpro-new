// Chat history reads saved artifacts only. Opening a message never builds or fetches CAD;
// the preview explicitly reads one version and mounts the same viewer as the workbench.
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import type { CardRef } from '@shared/types';
import { compact } from '@shared/format';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CardAction, CardFrame, OpenInWorkbench } from '@/kit/chat/cards';
import { Icon, Spinner } from '@/kit/icon';
import { ApiError, api } from '@/state/api';
import { useEngineeringCanvas } from '../engineering-canvas';
import { useOpen } from './open';

const CadViewport = lazy(() => import('@/components/product-cad').then(module => ({ default: module.CadViewport })));
type ModelRef = Extract<CardRef, { kind: 'model3d' }>;

function workbenchHref(card: ModelRef) {
  // Older cards already pinned spec and version but opened the 2D workspace tab.
  // Only adjust that known local route. Never infer a version or substitute an artifact pin.
  if (card.artifact_sha256 || !/^\/library\/[A-Za-z0-9._-]+\?/.test(card.href)) return card.href;
  const url = new URL(card.href, 'http://local');
  const specs = url.searchParams.getAll('spec');
  const versions = url.searchParams.getAll('version');
  if (specs.length !== 1 || specs[0] !== card.spec || versions.length !== 1 || versions[0] !== String(card.version)
      || url.searchParams.has('artifact') || url.searchParams.has('cad')) return card.href;
  url.searchParams.set('cad', 'true');
  return `${url.pathname}${url.search}${url.hash}`;
}


export function ModelResult({ card, subject }: { card: ModelRef; subject?: string }) {
  const openWorkbench = useOpen();
  const [preview, setPreview] = useState(false);
  const canvas = useEngineeringCanvas();
  const id = JSON.stringify(['model', card.spec, card.version, card.artifact_sha256]);
  const title = `三维结构${subject ? ` · ${subject}` : ''}`;
  if (canvas) return <CardFrame icon="tool/view-3d" title={title} data-card="model3d" data-state="archive"
    aside={<Badge variant="outline">第 {card.version} 版</Badge>}
    actions={<>
      <Button size="sm" variant="outline" aria-expanded={canvas.activeId === id} onClick={() => {
        if (canvas.activeId === id) canvas.close();
        else canvas.open({ id, title, description: `第 ${card.version} 版 · 只读存档`, content: <ArchivedCad card={card} /> });
      }}>
        <Icon name="tool/view-3d" data-icon="inline-start" />查看三维存档
      </Button>
      <OpenInWorkbench onClick={() => openWorkbench(workbenchHref(card))} />
    </>} />;
  return <Dialog open={preview} onOpenChange={setPreview}>
    <CardFrame icon="tool/view-3d" title={title} data-card="model3d" data-state="archive"
      aside={<Badge variant="outline">第 {card.version} 版</Badge>}
      actions={<>
        <DialogTrigger render={<Button size="sm" variant="outline" />}>
          <Icon name="action/visible" data-icon="inline-start" />查看三维存档
        </DialogTrigger>
        <OpenInWorkbench onClick={() => openWorkbench(workbenchHref(card))} />
      </>} />
    <DialogContent className="flex h-5/6 min-h-0 w-11/12 max-w-5xl flex-col gap-0 overflow-hidden p-0 motion-reduce:animate-none">
      <DialogHeader className="shrink-0 gap-1 border-b border-line px-4 py-3 pr-14">
        <DialogTitle className="truncate" title={title}>{title}</DialogTitle>
        <DialogDescription>第 {card.version} 版 · 只读存档</DialogDescription>
      </DialogHeader>
      {preview && <ArchivedCad card={card} />}
    </DialogContent>
  </Dialog>;
}

function WorkbenchLink({ href }: { href: string }) {
  const openWorkbench = useOpen();
  const canvas = useEngineeringCanvas();
  const link = <OpenInWorkbench onClick={() => openWorkbench(href)} />;
  return canvas ? link : <DialogClose render={link} />;
}

function ArchiveLoading({ label = '正在读取三维存档…' }: { label?: string }) {
  return <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-ink-2" role="status">
    <Spinner />{label}
  </div>;
}

function ArchivedCad({ card }: { card: ModelRef }) {
  const [cutaway, setCutaway] = useState(true);
  const solid = useQuery({
    queryKey: ['library', 'cad-archive', card.spec, card.version, card.artifact_sha256 ?? null],
    staleTime: card.artifact_sha256 ? Infinity : 0, gcTime: 60_000, retry: false,
    queryFn: async () => {
      const data = await api.productCad(card.spec, card.version, card.artifact_sha256);
      if (data.spec !== card.spec || data.version !== card.version || (card.artifact_sha256 && data.artifact_sha256 !== card.artifact_sha256)) {
        throw new ApiError({ code: 'CAD_ARCHIVE_MISMATCH', message: '存档与该对话记录不符，未显示或下载。' }, 409);
      }
      return data;
    },
  });
  if (solid.isPending) return <ArchiveLoading />;
  if (solid.error) {
    const missing = solid.error instanceof ApiError && solid.error.status === 404;
    return <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto px-4 py-5">
      <Alert variant={missing ? 'default' : 'destructive'} className="max-w-xl">
        <Icon name={missing ? 'status/warning' : 'status/error'} />
        <AlertTitle>{missing ? '找不到这版保存的三维工件。' : '无法读取三维存档'}</AlertTitle>
        <AlertDescription>{missing ? '可在工作台手动生成。' : solid.error.message}</AlertDescription>
      </Alert>
      <div className="flex flex-wrap justify-center gap-2">
        {!missing && <Button variant="outline" size="sm" onClick={() => void solid.refetch()}>重新读取</Button>}
        <WorkbenchLink href={workbenchHref(card)} />
      </div>
    </div>;
  }
  const data = solid.data;
  return <>
    <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
      <ToggleGroup value={[cutaway ? 'peel' : 'solid']} onValueChange={values => values[0] && setCutaway(values[0] === 'peel')} aria-label="存档显示方式">
        <ToggleGroupItem value="peel">分层剖切</ToggleGroupItem>
        <ToggleGroupItem value="solid">完整装配</ToggleGroupItem>
      </ToggleGroup>
      <span className="text-xs text-ink-2 tabular-nums" title={`工件 SHA-256：${data.artifact_sha256}`}>
        Ø {compact(data.model.outer_diameter_m * 1000)} mm · {data.model.layers.length} 层
      </span>
    </div>
    <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-canvas">
      <Suspense fallback={<ArchiveLoading label="正在打开三维视图…" />}>
        <CadViewport navigation className="absolute inset-0" data={data} cutaway={cutaway} selected="" />
      </Suspense>
    </div>
    <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-3 py-2">
      <WorkbenchLink href={workbenchHref(card)} />
      <CardAction icon="action/export" onClick={() => void import('@/components/product-cad').then(({ download }) =>
        download(data.model.step_text, `${card.spec}-第${card.version}版.step`, 'application/step'))}>
        下载原始 STEP
      </CardAction>
    </div>
  </>;
}
