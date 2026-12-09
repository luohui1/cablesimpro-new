// Keep the CAD-only historical example outside the thermal product catalogue.
import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CadLayer, DesignCad } from '@shared/cad';
import { compact } from '@shared/format';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Icon } from '@/kit/icon';
import { CanvasFrame } from '@/kit/workbench/canvas';
import { EmptyState } from '@/kit/workbench/premise';
import { api } from '@/state/api';

const CadViewport = lazy(() => import('@/components/product-cad').then(module => ({ default: module.CadViewport })));

export function CadSampleEntry() {
  return <Dialog>
    <section className="mx-auto mb-3 w-full max-w-2xl" aria-label="独立设计样例">
      <DialogTrigger render={<Item size="sm" className="h-auto w-full flex-nowrap justify-start whitespace-normal p-2 text-left" render={<Button variant="ghost" />} />}>
        <ItemMedia variant="tile"><Icon name="tool/view-3d" /></ItemMedia>
        <ItemContent>
          <ItemTitle>CAD 设计样例</ItemTitle>
          <ItemDescription className="text-xs">YJV72 历史设计 · 仅几何，不参与载流量计算</ItemDescription>
        </ItemContent>
        <ItemActions className="ml-auto"><Icon name="action/chevron-right" /></ItemActions>
      </DialogTrigger>
    </section>
    <DialogContent showCloseButton={false} className="flex h-dvh w-full max-w-none rounded-none sm:h-11/12 sm:w-11/12 sm:rounded-sheet flex-col gap-0 overflow-hidden p-0 motion-reduce:animate-none">
      <DialogHeader className="flex-row flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <DialogTitle>YJV72 CAD 设计样例</DialogTitle>
          <DialogDescription>历史设计档案 · 不属于载流量型号库</DialogDescription>
        </div>
        <DialogClose render={<Button size="sm" variant="ghost" />}>返回型号库</DialogClose>
      </DialogHeader>
      <CadSampleBody />
    </DialogContent>
  </Dialog>;
}

function CadSampleBody() {
  const [cutaway, setCutaway] = useState(true);
  const [part, setPart] = useState('all');
  const [detail, setDetail] = useState(false);
  const [oneWire, setOneWire] = useState(false);
  const query = useQuery({
    queryKey: ['library', 'cad-design-sample', 'yjv72'], queryFn: () => api.op<DesignCad>('cad.example', { id: 'yjv72-1x120' }),
    enabled: false, staleTime: Infinity, gcTime: 0, retry: false,
  });
  const data = query.data;
  const generate = <Button onClick={() => void query.refetch()} disabled={query.isFetching}>
    {query.isFetching ? '正在生成 CAD…' : query.isError ? '重新生成 CAD' : '生成 CAD 实体'}
  </Button>;
  if (!data) return <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-canvas">
    {query.error && <Alert variant="destructive" className="mx-4 mt-4 w-auto">
      <AlertTitle>未能生成 CAD 样例</AlertTitle><AlertDescription>{query.error.message}</AlertDescription>
    </Alert>}
    <EmptyState className="flex-1 border-none" icon="tool/view-3d"
      title={query.isFetching ? '正在生成 CAD 实体' : '查看原始设计的三维结构'}
      description="按需生成实体。完成后可旋转、查看端面或保存原始 STEP；不会添加任何型号或热算项目。"
      action={generate} />
  </div>;
  const counts = data.counts;
  const picked = data.model.layers.find(layer => layer.entity === part);
  const canInspectWire = picked?.display_mesh.prototypes.some(prototype => prototype.instances.length > 1)
    && (picked.construction?.form === 'stranded_round' || picked.construction?.form === 'wires');
  const labelOf = (layer: CadLayer) => ({
    conductor: '圆绞导体', metallic_screen: '铜丝屏蔽', binder: '反向扎带', armour: '铝丝铠装',
  } as Record<string, string>)[layer.role] ?? layer.label ?? layer.role;
  const mm = (value?: number | null) => typeof value === 'number' ? `${compact(value * 1000)} mm` : undefined;
  const info = picked?.construction;
  const features = [
    typeof info?.wire_count === 'number' ? `单丝 ${info.wire_count}` : undefined,
    mm(info?.wire_diameter) && `丝径 ${mm(info?.wire_diameter)}`,
    mm(info?.lay_length) && `节距 ${mm(info?.lay_length)}`,
    mm(info?.tape_width) && `带宽 ${mm(info?.tape_width)}`,
    info?.lay_direction === 'left' ? '左向' : info?.lay_direction === 'right'
      ? info.form === 'stranded_round' ? '外层右向 · 其余层交替' : '右向' : undefined,
  ].filter((feature): feature is string => Boolean(feature));
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">导体 {counts.conductor_strands} 股</Badge>
        <Badge variant="secondary">屏蔽 {counts.screen_wires} 根</Badge>
        <Badge variant="secondary">铠装 {counts.armour_wires} 根</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={part} onValueChange={value => { if (value) { setPart(value); setOneWire(false); setDetail(false); } }}>
          <SelectTrigger size="sm" aria-label="检视电缆层"><SelectValue>{picked ? labelOf(picked) : '全部装配'}</SelectValue></SelectTrigger>
          <SelectContent align="start">
            <SelectItem value="all">全部装配</SelectItem>
            {data.model.layers.map(layer => <SelectItem key={layer.entity} value={layer.entity}>{labelOf(layer)}</SelectItem>)}
          </SelectContent>
        </Select>
        {!picked && <Button aria-pressed={cutaway} size="sm" variant="ghost" onClick={() => setCutaway(current => !current)}>显示剖切</Button>}
        {picked && <Button aria-pressed={detail} size="sm" variant="ghost" onClick={() => setDetail(current => !current)}>端部特写</Button>}
        {canInspectWire && <Button aria-pressed={oneWire} size="sm" variant="ghost" onClick={() => setOneWire(current => !current)}>只看一股</Button>}

        <Button size="sm" variant="outline" onClick={() => void import('@/components/product-cad').then(({ download }) =>
          download(data.model.step_text, 'YJV72.step', 'application/step'))}>
          <Icon name="action/export" data-icon="inline-start" />下载原始 STEP
        </Button>
      </div>
    </div>
    {picked && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-subtle px-4 py-2 text-sm" role="status">
      <span className="font-medium">{oneWire && canInspectWire ? '原模型单股' : `仅显示：${labelOf(picked)}`}</span>
      {picked.representation && <Badge variant="outline">{picked.representation}</Badge>}
      {data.presentation_meshes?.[picked.entity] && <Badge variant="outline">原实体细分显示</Badge>}
      {features.map(feature => <span key={feature} className="text-ink-2">{feature}</span>)}
      <span className="text-ink-2">设计样例设定</span>
    </div>}
    <CanvasFrame status={<span>装配 Ø {compact(data.model.outer_diameter_m * 1000)} mm · 名义长度 {compact(data.model.length_m * 1000)} mm · 材质预览 · STEP 不受视图影响</span>}>
      <Suspense fallback={<div className="p-4 text-ink-2" role="status">正在打开三维视图…</div>}>
        <CadViewport navigation className="absolute inset-0" data={data} cutaway={cutaway} selected="" isolatedEntity={picked?.entity} singleWire={Boolean(canInspectWire && oneWire)} detail={detail} />
      </Suspense>
    </CanvasFrame>
    <Card size="sm" className="max-h-40 shrink-0 overflow-y-auto rounded-none border-t border-line ring-0">
      <CardContent className="px-4">
        <Collapsible>
          <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>设计来源与模型限制<Icon name="action/chevron-down" data-icon="inline-end" /></CollapsibleTrigger>
          <CollapsibleContent>
            <p className="mt-2 font-medium">{data.example.title}</p>
            <p className="mt-1 break-words text-ink-2">来源：{data.example.source}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-2">{data.example.limitations.map(limit => <li key={limit}>{limit}</li>)}</ul>
            <p className="mt-2 text-ink-2">CAD 输出：{data.solid_count} 个实体 · {data.method.plugin_id} / {data.method.method_version}</p>
            <p className="mt-1 break-all font-mono text-xs text-ink-2">STEP SHA-256：{data.step_sha256}</p>
            {data.warnings.length > 0 && <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-2">{data.warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}</ul>}
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  </>;
}
