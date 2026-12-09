// Keep the CAD-only historical example outside the thermal product catalogue.
import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import type { CadCoverageEntry, CadDesignExample, CadLayer, DesignCad } from '@shared/cad';
import { compact } from '@shared/format';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Icon, Spinner } from '@/kit/icon';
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

const libraryRoute = getRouteApi('/library');

export function CadSampleEntry() {
  const { cad } = libraryRoute.useSearch();
  const navigate = useNavigate();
  const [manual, setManual] = useState(false);
  return <Dialog open={Boolean(cad) || manual} onOpenChange={next => {
    setManual(next);
    if (!next && cad) void navigate({ to: '/library', search: {}, replace: true });
  }}>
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
    <DialogContent showCloseButton={false} className="flex h-11/12 max-h-dvh w-11/12 max-w-none flex-row gap-0 overflow-hidden rounded-sheet p-0 motion-reduce:animate-none">
      <DialogTitle className="sr-only">CAD 样件</DialogTitle>
      <CadExampleBrowser />
    </DialogContent>
  </Dialog>;
}

function BackToLibrary({ compact = false }: { compact?: boolean }) {
  return <DialogClose aria-label="返回型号库" title="返回型号库" render={<Button size={compact ? 'icon-sm' : 'sm'} variant="ghost" />}><Icon name="action/close" />{!compact && '返回型号库'}</DialogClose>;
}

function CadExampleBrowser() {
  const catalog = useQuery({ queryKey: EXAMPLE_QUERY, queryFn: ({ signal }) => loadExamples(signal), staleTime: 60_000, retry: false });
  const [selected, setSelected] = useState<string>();
  const examples = catalog.data ?? [];
  const active = examples.find(example => example.id === selected) ?? examples[0];
  if (!active) return <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
    <div className="flex justify-end"><BackToLibrary /></div>
    {catalog.isPending
      ? <div role="status" aria-label="正在读取样例目录" className="grid gap-3"><Skeleton className="h-10 w-full motion-reduce:animate-none" /><Skeleton className="h-32 w-full motion-reduce:animate-none" /></div>
      : catalog.isError
        ? <Alert variant="destructive"><Icon name="status/error" /><AlertTitle>样例清单未加载</AlertTitle>
          <AlertDescription>{catalog.error.message}</AlertDescription>
          <Button size="sm" variant="outline" onClick={() => void catalog.refetch()}>重新读取清单</Button>
        </Alert>
        : <EmptyState icon="tool/view-3d" className="flex-1" title="没有可用的 CAD 样件" description="本机样件目录为空。" />}
  </div>;
  return <>
    <aside className="flex w-40 shrink-0 flex-col border-r border-line bg-surface xl:w-48" aria-label="样件图览">
      <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 px-3">
        <span className="text-sm font-medium text-ink">样件</span>
        <span className="text-xs text-ink-2" title="结构示意，不按比例">非比例示意</span>
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-1 overflow-y-auto px-2 pb-2">
        {examples.map(example => <SpecimenTile key={example.id} example={example} active={example.id === active.id} onSelect={() => setSelected(example.id)} />)}
      </div>
      <div className="shrink-0 border-t border-line p-2"><CatalogCadEntry /></div>
    </aside>
    <CadSampleBody key={active.id} example={active} />
  </>;
}

function CatalogCadEntry() {
  return <Popover>
    <PopoverTrigger render={<Button variant="outline" size="sm" className="w-full justify-start" />}>
      <Icon name="tool/view-3d" data-icon="inline-start" />型号库 CAD<Icon name="action/chevron-right" className="ml-auto" />
    </PopoverTrigger>
    <PopoverContent side="right" align="end" sideOffset={10} className="w-104 gap-2 p-2 motion-reduce:animate-none">
      <PopoverTitle className="sr-only">型号库 CAD</PopoverTitle>
      <CatalogCadPicker />
    </PopoverContent>
  </Popover>;
}

const catalogText = (value: string) => value.toLowerCase().replace(/[x*]/g, '×').replace(/\s/g, '');
const cableCoreName = (cores: number) => cores === 1 ? '单芯' : cores === 3 ? '三芯' : `${cores} 芯`;

/** Uses the same saved spec rows as the workbench; opening a link selects a version, never starts the CAD plugin. */
function CatalogCadPicker() {
  const catalog = useQuery({ queryKey: ['library', 'cad-coverage'], queryFn: api.cadCoverage, staleTime: 60_000 });
  const [search, setSearch] = useState('');
  const term = catalogText(search.trim());
  const groups = new Map<string, { title: string; u0: number; u: number | null; cores: number; entries: CadCoverageEntry[] }>();
  for (const row of catalog.data ?? []) {
    const voltage = `${compact(row.u0_v / 1000)}/${row.u_v === null ? '—' : compact(row.u_v / 1000)} kV`;
    const label = `${voltage} · ${cableCoreName(row.cores)}`;
    if (term && !catalogText(`${row.name} ${row.spec} ${label}`).includes(term)) continue;
    const key = `${row.u0_v}/${row.u_v}/${row.cores}`;
    const group = groups.get(key);
    if (group) group.entries.push(row);
    else groups.set(key, { title: label, u0: row.u0_v, u: row.u_v, cores: row.cores, entries: [row] });
  }
  const result = [...groups.values()].sort((a, b) => a.u0 - b.u0 || (a.u ?? 0) - (b.u ?? 0) || a.cores - b.cores);
  return <>
    <InputGroup>
      <InputGroupAddon><Icon name="action/search" /></InputGroupAddon>
      <InputGroupInput autoFocus aria-label="搜索 CAD 型号库" placeholder="搜索型号、电压或芯数" value={search} onChange={event => setSearch(event.target.value)} />
    </InputGroup>
    <div className="max-h-96 overflow-y-auto p-1">
      {result.map(group => <section key={group.title} className="pb-1">
        <h3 className="m-0 border-b border-line px-2 py-1 text-xs font-medium tabular-nums text-ink-2">{group.title}</h3>
        {group.entries.map(row => <Item key={row.spec} size="xs" className="min-w-0 flex-nowrap"
          render={<Link to="/library/$seriesId" params={{ seriesId: row.series }} search={{ spec: row.spec, version: row.version, cad: true }} />}
          aria-description={row.reason}>
          <ItemMedia variant="icon"><Icon name="tool/view-3d" className="text-ink-2" /></ItemMedia>
          <ItemContent><ItemTitle className="min-w-0 truncate text-sm" title={row.name}>{row.name}</ItemTitle></ItemContent>
          {row.status === 'reference_verified' && <Badge variant="secondary" title={`此版 STEP 已回读，${row.verified_solids} 个有效实体`}>已回读</Badge>}
          {row.status === 'missing_inputs' && <Badge variant="attention" title={row.reason}>需补参数</Badge>}
          {row.status === 'unsupported' && <Badge variant="outline" title={row.reason}>暂不支持</Badge>}
          <span className="shrink-0 text-xs tabular-nums text-ink-2" title={`第 ${row.version} 版`}>v{row.version}</span>
        </Item>)}
      </section>)}
      {catalog.isPending && <div aria-label="正在读取型号" role="status" className="grid gap-2 p-2"><Skeleton className="h-6 motion-reduce:animate-none" /><Skeleton className="h-6 motion-reduce:animate-none" /></div>}
      {catalog.isError && <div className="flex items-center justify-between gap-2 px-2 py-1">
        <span className="text-xs text-attention-ink">未能读取型号库。</span>
        <Button size="sm" variant="ghost" onClick={() => void catalog.refetch()}>重试</Button>
      </div>}
      {!catalog.isPending && !catalog.isError && !result.length && <p className="m-0 px-2 py-4 text-center text-sm text-ink-2">{term ? '没有匹配的型号' : '暂无保存的型号'}</p>}
    </div>
    <p className="m-0 border-t border-line px-2 pt-1 text-xs text-ink-2">按保存参数手动生成，未标记不代表已验证。</p>
  </>;
}

const SPECIMEN_FEATURES = new Map<string, string>([
  ['yjv72-1x120', '单芯 · 丝铠'],
  ['huayuan-yjv22-3x240', '三圆芯 · 双钢带'],
  ['yjq02-110kv-1x800', '高压单芯 · 平滑铅护套'],
  ['sectoral-4x240', '四扇形芯 · 无铠装'],
]);

const SHORT_NAMES = new Map<string, string>([
  ['yjv72-1x120', 'YJV72 · 1×120'], ['huayuan-yjv22-3x240', '华远 YJV22 · 3×240'],
  ['yjq02-110kv-1x800', 'YJQ02 · 1×800'], ['sectoral-4x240', '扇形 · 4×240'],
]);

function SpecimenTile({ example, active, onSelect }: { example: CadDesignExample; active: boolean; onSelect: () => void }) {
  const feature = SPECIMEN_FEATURES.get(example.id);
  return <Button variant="ghost" aria-pressed={active} aria-label={example.title} aria-description={feature ? `${feature}。结构示意，不按比例。` : '暂无结构示意。'} onClick={onSelect}
    className="h-auto min-w-0 flex-col items-stretch justify-start gap-0 rounded-xl border border-transparent p-1 whitespace-normal aria-pressed:border-line-strong aria-pressed:bg-canvas motion-reduce:transition-none">
    {feature ? <SpecimenSilhouette id={example.id} /> : <div className="flex h-16 items-center justify-center text-xs text-ink-2">暂无结构示意</div>}
    <span className="truncate px-1 pb-1 text-center text-xs text-ink">{SHORT_NAMES.get(example.id) ?? example.title}</span>
  </Button>;
}

/** Symbolic catalog legend (not a cross-section derived from kernel data, and not proportional). */
function SpecimenSilhouette({ id }: { id: string }) {
  return <div className="h-16 w-full"><svg aria-hidden="true" viewBox="0 0 160 80" className="size-full">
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

const ROLE_NAMES = { conductor: '导体', metallic_screen: '屏蔽层', binder: '扎带', armour: '铠装层' } as Record<string, string>;
const labelOf = (layer: CadLayer): string => layer.label || ROLE_NAMES[layer.role] || layer.role;
const mm = (value?: number | null) => typeof value === 'number' && Number.isFinite(value) ? `${compact(value * 1000)} mm` : undefined;

type SpecimenView = 'peel' | 'assembly' | 'layer';

const VIEW_MODES = {
  peel: { name: '阶梯剖切', description: '沿电缆轴向逐层让开，查看真实实体的长度和结构' },
  assembly: { name: '完整装配', description: '关闭显示裁剪，查看完整的原始装配' },
  layer: { name: '单层检视', description: '只显示所选的原始 CAD 部件' },
} as const;

function CadSampleBody({ example }: { example: CadDesignExample }) {
  const [mode, setMode] = useState<SpecimenView>('peel');
  const [part, setPart] = useState<string>();
  const [detail, setDetail] = useState(false);
  const [oneWire, setOneWire] = useState(false);
  const query = useQuery({
    queryKey: ['library', 'cad-design-sample', example.id], queryFn: () => api.op<DesignCad>('cad.example', { id: example.id }),
    enabled: false, staleTime: Infinity, gcTime: 5 * 60_000, retry: false,
  });
  const data = query.data;
  const layers = data?.model.layers ?? [];
  const picked = mode === 'layer' ? layers.find(layer => layer.entity === part)
    ?? layers.find(layer => layer.role === 'conductor') ?? layers[0] : undefined;
  const cutaway = mode === 'peel';
  const selectMode = (values: string[]) => {
    const next = values[0];
    if (next !== 'peel' && next !== 'assembly' && next !== 'layer') return;
    setMode(next);
    setOneWire(false);
    setDetail(false);
  };
  const canInspectWire = picked?.display_mesh.prototypes.some(prototype => prototype.instances.length > 1)
    && (picked.construction?.form === 'stranded_round' || picked.construction?.form === 'wires');
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <header className="flex min-h-12 shrink-0 items-center justify-between gap-3 border-b border-line px-3">
      <h2 className="m-0 min-w-0 truncate text-sm font-medium text-ink" title={example.title}>{example.title}</h2>
      <div className="flex shrink-0 items-center gap-1">
        <SpecimenSource key={example.id} example={example} data={data} picked={picked} />
        {data
          ? <Button size="sm" onClick={() => void import('@/components/product-cad').then(({ download }) =>
            download(data.model.step_text, `${example.id}.step`, 'application/step'))}>
              <Icon name="action/export" data-icon="inline-start" />下载原始 STEP
            </Button>
          : <Button size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
            {query.isFetching && <Spinner />}{query.isFetching ? '正在生成 CAD…' : query.isError ? '重试生成' : '生成 CAD 实体'}
          </Button>}
        <BackToLibrary compact />
      </div>
    </header>
    {!data
      ? <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-canvas px-4">
        {query.error
          ? <Alert variant="destructive" className="max-w-md"><Icon name="status/error" /><AlertTitle>未能生成该样件</AlertTitle><AlertDescription>{query.error.message}</AlertDescription></Alert>
          : <div role="status" className="flex flex-col items-center gap-2 text-sm text-ink-2">
            {query.isFetching ? <Spinner className="size-6" /> : <Icon name="tool/view-3d" className="size-7" />}
            {query.isFetching ? '本机正在生成实体' : '尚未生成实体'}
          </div>}
      </div>
      : <CanvasFrame className="min-h-0" status={<span className="truncate">
        {picked
          ? `${oneWire && canInspectWire ? '原模型单股' : labelOf(picked)}${picked.representation ? ` · ${picked.representation}` : ''}`
          : `${VIEW_MODES[mode].name} · Ø ${compact(data.model.outer_diameter_m * 1000)} mm · 名义长 ${compact(data.model.length_m * 1000)} mm`}
      </span>} tools={<div aria-label="样件检视" role="group" className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-1 shadow-menu">
        <ToggleGroup aria-label="实体显示模式" value={[mode]} onValueChange={selectMode}>
          {(Object.entries(VIEW_MODES) as [SpecimenView, (typeof VIEW_MODES)[SpecimenView]][]).map(([key, view]) =>
            <ToggleGroupItem key={key} value={key} size="sm" title={view.description}>{view.name}</ToggleGroupItem>)}
        </ToggleGroup>
        {picked && <Select value={picked.entity} items={layers.map(layer => ({ value: layer.entity, label: labelOf(layer) }))}
          onValueChange={value => { if (value) { setPart(value); setOneWire(false); setDetail(false); } }}>
          <SelectTrigger size="sm" aria-label="检视电缆层"><SelectValue /></SelectTrigger>
          <SelectContent align="start">
            {layers.map(layer => <SelectItem key={layer.entity} value={layer.entity}>{labelOf(layer)}</SelectItem>)}
          </SelectContent>
        </Select>}
        {picked && <Button aria-pressed={detail} size="sm" variant="ghost" onClick={() => setDetail(current => !current)}>端部特写</Button>}
        {canInspectWire && <Button aria-pressed={oneWire} size="sm" variant="ghost" onClick={() => setOneWire(current => !current)}>只看一股</Button>}
      </div>}>
        <Suspense fallback={<div className="p-4 text-ink-2" role="status">正在打开三维视图…</div>}>
          <CadViewport navigation className="absolute inset-0" data={data} cutaway={cutaway} selected="" isolatedEntity={picked?.entity} singleWire={Boolean(canInspectWire && oneWire)} detail={detail} />
        </Suspense>
      </CanvasFrame>}
  </div>;
}

function SpecimenSource({ example, data, picked }: { example: CadDesignExample; data?: DesignCad; picked?: CadLayer }) {
  const info = picked?.construction;
  const nominalTapeThickness = info && 'nominal_tape_thickness' in info && typeof info.nominal_tape_thickness === 'number'
    ? info.nominal_tape_thickness : undefined;
  const features = [
    typeof info?.wire_count === 'number' && info.wire_count > 0 ? `单丝 ${info.wire_count}` : undefined,
    mm(info?.wire_diameter) && `丝径 ${mm(info?.wire_diameter)}`,
    mm(info?.lay_length) && `节距 ${mm(info?.lay_length)}`,
    mm(info?.tape_width) && `带宽 ${mm(info?.tape_width)}`,
    mm(nominalTapeThickness) && `名义单带厚度 ${mm(nominalTapeThickness)}`,
    mm(info?.thickness) && `设计层厚 ${mm(info?.thickness)}`,
    info?.lay_direction === 'left' ? '左向' : info?.lay_direction === 'right' ? '右向' : undefined,
  ].filter((feature): feature is string => Boolean(feature));
  return <Sheet>
    <SheetTrigger render={<Button size="sm" variant="ghost" />}>
      模型信息{Boolean(data?.warnings.length) && <Badge title="模型提示" variant="attention">{data!.warnings.length}</Badge>}
    </SheetTrigger>
    <SheetContent side="right" className="gap-0 motion-reduce:transition-none">
      <SheetHeader className="shrink-0 border-b border-line pr-12">
        <SheetTitle>模型信息</SheetTitle><SheetDescription>{example.title}</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        {picked && <section aria-label="当前部件">
          <h3 className="m-0 font-medium text-ink">{labelOf(picked)}</h3>
          {picked.representation && <p className="m-0 text-ink-2">{picked.representation}</p>}
          {data?.presentation_meshes?.[picked.entity] && <p className="m-0 text-ink-2">原实体细分显示</p>}
          {features.length > 0 && <p className="m-0 text-ink-2">{features.join(' · ')}</p>}
        </section>}
        <section aria-label="来源与限制">
          <h3 className="m-0 font-medium text-ink">来源与限制</h3>
          <p className="mt-1 mb-2 break-words text-ink-2">{example.source}</p>
          <ul className="m-0 list-disc space-y-1 pl-4 text-ink-2">{example.limitations.map((limit, index) => <li key={index}>{limit}</li>)}</ul>
        </section>
        {data && <section aria-label="实体与出处">
          <h3 className="m-0 font-medium text-ink">实体与出处</h3>
          <dl className="my-2 grid gap-2 text-ink-2">
            <div><dt className="font-medium text-ink">装配</dt><dd className="m-0">{data.model.layers.length} 层或部件 · {data.solid_count} 个实体</dd></div>
            <div><dt className="font-medium text-ink">插件与版本</dt><dd className="m-0 wrap-anywhere">{data.method.plugin_id} · 插件 {data.method.plugin_version} / 方法 {data.method.method_version}</dd></div>
            <div><dt className="font-medium text-ink">STEP SHA-256</dt><dd className="m-0 break-all font-mono text-xs">{data.step_sha256}</dd></div>
            {Object.entries(data.provenance).map(([field, source]) => <div key={field}>
              <dt className="break-all font-mono text-xs">{field}</dt>
              <dd className="m-0 wrap-anywhere">{source.reference} · {source.reviewed ? '来源带复核标记' : '源记录无复核标记'}</dd>
            </div>)}
          </dl>
          {data.warnings.length > 0 && <ul className="m-0 list-disc space-y-1 pl-4 text-attention-ink">{data.warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}</ul>}
        </section>}
      </div>
    </SheetContent>
  </Sheet>;
}
