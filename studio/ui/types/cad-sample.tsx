// Keep the CAD-only historical example outside the thermal product catalogue.
import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CadDesignExample, CadLayer, DesignCad } from '@shared/cad';
import { compact } from '@shared/format';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Icon } from '@/kit/icon';
import { CanvasFrame } from '@/kit/workbench/canvas';
import { EmptyState } from '@/kit/workbench/premise';
import { api } from '@/state/api';

const CadViewport = lazy(() => import('@/components/product-cad').then(module => ({ default: module.CadViewport })));

const EXAMPLE_QUERY = ['library', 'cad-design-examples'];
const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

async function loadExamples(signal: AbortSignal): Promise<CadDesignExample[]> {
  const reply = await fetch(API_BASE + '/api/cad-examples', { signal });
  if (!reply.ok) throw new Error('本机服务无法读取 CAD 样例清单。');
  const items: unknown = await reply.json();
  if (!Array.isArray(items)) throw new Error('本机样例清单格式不正确。');
  return items;
}

export function CadSampleEntry() {
  return <Dialog>
    <section className="mx-auto mb-3 w-full max-w-2xl" aria-label="独立设计样例">
      <DialogTrigger render={<Item variant="outline" size="sm" className="h-auto w-full flex-nowrap justify-start whitespace-normal p-2 text-left" render={<Button variant="ghost" />} />}>
        <ItemMedia variant="tile"><Icon name="tool/view-3d" /></ItemMedia>
        <ItemContent>
          <ItemTitle>CAD 设计样例</ItemTitle>
          <ItemDescription className="text-xs">查看本机几何样件、来源与 STEP · 不参与载流量计算</ItemDescription>
        </ItemContent>
        <ItemActions className="ml-auto"><Icon name="action/chevron-right" /></ItemActions>
      </DialogTrigger>
    </section>
    <DialogContent showCloseButton={false} className="flex h-dvh w-full max-w-none flex-col gap-0 overflow-y-auto rounded-none p-0 motion-reduce:animate-none sm:h-11/12 sm:w-11/12 sm:rounded-sheet">
      <DialogHeader className="shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <DialogTitle>CAD 设计样例</DialogTitle>
          <DialogDescription>独立样件目录 · 不会将样件加入载流量型号库</DialogDescription>
        </div>
        <DialogClose render={<Button size="sm" variant="ghost" />}>返回型号库</DialogClose>
      </DialogHeader>
      <CadExampleBrowser />
    </DialogContent>
  </Dialog>;
}

function CadExampleBrowser() {
  const catalog = useQuery({ queryKey: EXAMPLE_QUERY, queryFn: ({ signal }) => loadExamples(signal), staleTime: 60_000, retry: false });
  const [selected, setSelected] = useState<string>();
  const [galleryVisibility, setGalleryVisibility] = useState<Record<string, boolean>>({});
  const examples = catalog.data ?? [];
  const active = examples.find(example => example.id === selected) ?? examples[0];
  if (!active) {
    if (catalog.isPending) return <div role="status" aria-label="正在读取样例目录" className="grid gap-3 p-4"><Skeleton className="h-10 w-full motion-reduce:animate-none" /><Skeleton className="h-32 w-full motion-reduce:animate-none" /></div>;
    if (catalog.isError) return <div className="p-4"><Alert variant="destructive"><Icon name="status/error" />
      <AlertTitle>样例清单未加载</AlertTitle><AlertDescription>{catalog.error.message}</AlertDescription>
      <Button size="sm" variant="outline" onClick={() => void catalog.refetch()}>重新读取清单</Button>
    </Alert></div>;
    return <EmptyState icon="tool/view-3d" className="flex-1" title="没有可用的 CAD 设计样例" description="当前本机服务未发布设计样件。"/>;
  }
  const showGallery = galleryVisibility[active.id] ?? true;
  const showFor = (show: boolean) => setGalleryVisibility(visibility => ({ ...visibility, [active.id]: show }));
  return <>
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-4 py-2">
      <span className="text-sm font-medium text-ink">样件</span>
      <Select value={active.id} items={examples.map(example => ({ label: example.title, value: example.id }))}
        onValueChange={value => { if (value !== null) setSelected(value); }}>
        <SelectTrigger size="sm" aria-label="选择 CAD 样件" className="max-w-full"><SelectValue /></SelectTrigger>
        <SelectContent align="start">
          {examples.map(example => <SelectItem key={example.id} value={example.id}>{example.title}</SelectItem>)}
        </SelectContent>
      </Select>
      <Badge variant="outline">{examples.length} 个已登记样件</Badge>
      <Button size="sm" variant="ghost" aria-expanded={showGallery} aria-controls="cad-specimen-gallery" onClick={() => showFor(!showGallery)}>
        {showGallery ? '收起图览' : '展开图览'}<Icon name={showGallery ? 'action/chevron-up' : 'action/chevron-down'} data-icon="inline-end" />
      </Button>
    </div>
    <div id="cad-specimen-gallery" hidden={!showGallery} className="shrink-0 border-b border-line bg-canvas px-3 py-2 sm:px-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs text-ink-2">
        <span className="font-medium text-ink">样件图览</span>
        <span>结构示意 · 非比例 · 不等于 CAD 截面或实体</span>
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {examples.map(example => <SpecimenTile key={example.id} example={example} active={example.id === active.id} onSelect={() => setSelected(example.id)} />)}
      </div>
    </div>
    <CadSampleBody key={active.id} example={active} onReady={() => showFor(false)} />
  </>;
}

const SPECIMEN_FEATURES = new Map<string, string>([
  ['yjv72-1x120', '单芯 · 丝铠'],
  ['huayuan-yjv22-3x240', '三圆芯 · 双钢带'],
  ['yjq02-110kv-1x800', '高压单芯 · 平滑铅护套'],
  ['sectoral-4x240', '四扇形芯 · 无铠装'],
]);

function SpecimenTile({ example, active, onSelect }: { example: CadDesignExample; active: boolean; onSelect: () => void }) {
  const feature = SPECIMEN_FEATURES.get(example.id);
  return <Card size="sm" className={active ? 'min-w-0 gap-0 rounded-xl bg-surface py-0 ring-2 ring-ink' : 'min-w-0 gap-0 rounded-xl bg-surface py-0'}>
    <Button variant="ghost" aria-pressed={active} aria-label={example.title} aria-description={feature ? `${feature}。结构示意，不按比例。` : '暂无结构示意。'} onClick={onSelect}
      className="h-full min-w-0 flex-col items-stretch justify-start gap-0 overflow-hidden rounded-xl p-0 text-left whitespace-normal motion-reduce:transition-none">
      {feature ? <SpecimenSilhouette id={example.id} /> : <div className="flex h-16 items-center justify-center bg-canvas px-2 text-xs text-ink-2 sm:h-24">暂无结构示意</div>}
      <div className="flex min-w-0 flex-col gap-1 p-2">
        <span className="line-clamp-2 wrap-anywhere text-xs text-ink sm:text-sm">{example.title}</span>
        {feature && <span className="text-xs text-ink-2">{feature}</span>}
      </div>
    </Button>
  </Card>;
}

/** Symbolic catalog legend (not a cross-section derived from kernel data, and not proportional). */
function SpecimenSilhouette({ id }: { id: string }) {
  return <div className="h-16 w-full bg-canvas sm:h-24"><svg aria-hidden="true" viewBox="0 0 160 80" className="size-full">
    <g transform="translate(80 40)">
      <circle r="34" className="fill-subtle stroke-ink-2" />
      <circle r="30" className="fill-surface stroke-line-strong" />
      {id === 'yjv72-1x120' && <>
        <circle r="25" className="fill-subtle stroke-ink-2" strokeWidth="3" strokeDasharray="1 4" />
        <circle r="19" className="fill-surface stroke-ink-2" />
        <circle r="11" className="fill-copper-fill stroke-copper" />
        <path d="M-7-5 7 5M-7 5 7-5M-9 0H9M0-8V8" className="fill-none stroke-copper" />
      </>}
      {id === 'huayuan-yjv22-3x240' && <>
        <circle r="28" className="fill-none stroke-ink-2" />
        <circle r="25" className="fill-none stroke-ink-3" />
        {[[0,-12],[-11,8],[11,8]].map(([x,y]) => <g key={x} transform={`translate(${x} ${y})`}>
          <circle r="9" className="fill-subtle stroke-ink-2" />
          <circle r="5" className="fill-copper-fill stroke-copper" />
        </g>)}
      </>}
      {id === 'yjq02-110kv-1x800' && <>
        <circle r="27" className="fill-subtle stroke-ink-2" strokeWidth="2" />
        <circle r="24" className="fill-surface stroke-line-strong" />
        <circle r="12" className="fill-copper-fill stroke-copper" />
        <path d="M-27 0h-5M27 0h5" className="fill-none stroke-ink-3" />
      </>}
      {id === 'sectoral-4x240' && [0,90,180,270].map(degrees => <path key={degrees} transform={`rotate(${degrees})`}
        d="M-14-19Q0-30 14-19L2-4Q0-2-2-4Z" className="fill-copper-fill stroke-copper" strokeWidth="1.2" />)}
    </g>
  </svg></div>;
}

function CadSampleBody({ example, onReady }: { example: CadDesignExample; onReady: () => void }) {
  const [cutaway, setCutaway] = useState(true);
  const [part, setPart] = useState('all');
  const [detail, setDetail] = useState(false);
  const [oneWire, setOneWire] = useState(false);
  const query = useQuery({
    queryKey: ['library', 'cad-design-sample', example.id], queryFn: () => api.op<DesignCad>('cad.example', { id: example.id }),
    enabled: false, staleTime: Infinity, gcTime: 0, retry: false,
  });
  const data = query.data;
  const generate = <Button onClick={() => void query.refetch().then(result => { if (result.isSuccess) onReady(); })} disabled={query.isFetching}>
    {query.isFetching ? '正在生成 CAD…' : query.isError ? '重新生成 CAD' : '生成 CAD 实体'}
  </Button>;
  if (!data) return <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto bg-canvas p-4">
    {query.error && <Alert variant="destructive">
      <Icon name="status/error" /><AlertTitle>未能生成该样件</AlertTitle><AlertDescription>{query.error.message}</AlertDescription>
    </Alert>}
    <Card size="sm" className="mx-auto my-auto w-full max-w-2xl border-line bg-surface">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">仅几何</Badge>
          <Badge variant="secondary" role="status">{query.isFetching ? '本机正在生成实体' : query.isError ? '生成未完成' : '尚未生成实体'}</Badge>
          {generate}
        </div>
        <CardTitle className="mt-1 text-h2">{example.title}</CardTitle>
        <CardDescription>{example.subtitle}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Item size="sm" variant="muted">
          <ItemMedia variant="icon"><Icon name="object/file" /></ItemMedia>
          <ItemContent><ItemTitle>样件出处</ItemTitle><ItemDescription className="line-clamp-none">{example.source}</ItemDescription></ItemContent>
        </Item>
        <Limits example={example} />
      </CardContent>
    </Card>
  </div>;
  const picked = data.model.layers.find(layer => layer.entity === part);
  const canInspectWire = picked?.display_mesh.prototypes.some(prototype => prototype.instances.length > 1)
    && (picked.construction?.form === 'stranded_round' || picked.construction?.form === 'wires');
  const labelOf = (layer: CadLayer) => layer.label || ({
    conductor: '导体', metallic_screen: '屏蔽层', binder: '扎带', armour: '铠装层',
  } as Record<string, string>)[layer.role] || layer.role;
  const mm = (value?: number | null) => typeof value === 'number' ? `${compact(value * 1000)} mm` : undefined;
  const info = picked?.construction;
  const features = [
    typeof info?.wire_count === 'number' && info.wire_count > 0 ? `单丝 ${info.wire_count}` : undefined,
    mm(info?.wire_diameter) && `丝径 ${mm(info?.wire_diameter)}`,
    mm(info?.lay_length) && `节距 ${mm(info?.lay_length)}`,
    mm(info?.tape_width) && `带宽 ${mm(info?.tape_width)}`,
    info?.lay_direction === 'left' ? '左向' : info?.lay_direction === 'right'
      ? '右向' : undefined,
  ].filter((feature): feature is string => Boolean(feature));
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
      <div className="flex flex-wrap gap-2">
        <Badge variant="secondary">实体已生成</Badge>
        <Badge variant="outline">{data.model.layers.length} 层或部件 · {data.solid_count} 个 CAD 实体</Badge>
        {data.warnings.length > 0 && <Badge variant="attention">{data.warnings.length} 项模型提示</Badge>}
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
          download(data.model.step_text, `${example.id}.step`, 'application/step'))}>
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
    <CanvasFrame className="min-h-64" status={<span>装配 Ø {compact(data.model.outer_diameter_m * 1000)} mm · 名义长度 {compact(data.model.length_m * 1000)} mm · 材质预览 · STEP 不受视图影响</span>}>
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
            <Limits example={data.example} />
            <dl className="mt-2 grid gap-1 text-sm">
              <div><dt className="inline font-medium">插件与版本：</dt><dd className="inline">{data.method.plugin_id} · 插件 {data.method.plugin_version} / 方法 {data.method.method_version}</dd></div>
              <div><dt className="inline font-medium">STEP SHA-256：</dt><dd className="inline break-all font-mono text-xs">{data.step_sha256}</dd></div>
            </dl>
            {Object.keys(data.provenance).length > 0 && <Collapsible>
              <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>字段与出处对照<Icon name="action/chevron-down" data-icon="inline-end" /></CollapsibleTrigger>
              <CollapsibleContent>
                <dl className="grid gap-2">
                  {Object.entries(data.provenance).map(([field, source]) => <div key={field} className="border-t border-line pt-2">
                    <dt className="break-all font-mono text-xs">{field}</dt>
                    <dd className="m-0 break-words text-sm text-ink-2">{source.reference} · {source.reviewed ? '来源带复核标记' : '源记录无复核标记'}</dd>
                  </div>)}
                </dl>
              </CollapsibleContent>
            </Collapsible>}
            {data.warnings.length > 0 && <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-2">{data.warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}</ul>}
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  </>;
}


function Limits({ example }: { example: CadDesignExample }) {
  return <Collapsible>
    <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>样件使用限制<Icon name="action/chevron-down" data-icon="inline-end" /></CollapsibleTrigger>
    <CollapsibleContent><ul className="m-0 list-disc space-y-1 pl-5 text-sm text-ink-2">
      {example.limitations.map((limit, index) => <li key={index}>{limit}</li>)}
    </ul></CollapsibleContent>
  </Collapsible>;
}
