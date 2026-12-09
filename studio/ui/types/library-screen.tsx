// The product library: every series with its sizes in one table. Find a type, see where each size stands in review and in the
// standard check, and open it. Opening is one click on the row; the size opened last stays marked when you come back.
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { compact, fixed, REVIEW_NAMES } from '@shared/format';
import type { ReviewState, SeriesSummary, SeriesView, SpecRow } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Icon, Spinner } from '@/kit/icon';
import { ReviewMark, VerdictBar } from '@/kit/marks';
import { DataTable, type Column } from '@/kit/workbench/data-table';
import { EntrySearch } from '@/kit/workbench/entry';
import { EmptyState } from '@/kit/workbench/premise';
import { api } from '@/state/api';
import { useLibrary, useProductLibrary } from '@/state/queries';
import { TypeFrame } from './frame';
import { CadSampleEntry } from './cad-sample';
import { MainstreamCatalogueEntry } from './mainstream-catalogue';
import { Pick } from './forms';
import { RatingAvailability, SpecActions, ratingAvailability, type Availability, type LibraryRow as Row } from './library-availability';
import { lastOpened, ORIGIN_NAMES, originOf, rememberOpened } from './model';

const CORES: Record<number, string> = { 1: '单芯', 3: '三芯' };
const ORIGIN_ORDER = ['factory', 'public', 'demo'];
const seriesOrigin = (series: SeriesSummary) => originOf(series.origin);
const dimension = (row: SpecRow, key: string) => row.dimensions?.[key]?.value ?? null;
const voltageKey = (series: SeriesSummary) => `${series.u0_v}/${series.u_v ?? ''}`;
const voltageLabel = (series: SeriesSummary) => `${compact(series.u0_v / 1000)}/${series.u_v == null ? '—' : compact(series.u_v / 1000)} kV`;
const coreLabel = (cores: number) => CORES[cores] ?? `${cores} 芯`;

// Keep the quick comparison compact; catalogue weight and field provenance stay on the specification page.
const COLUMNS: Column<Row>[] = [
  { key: 'key', header: '规格', width: 'w-28', cell: row => <span className="font-medium">{row.key}</span> },
  { key: 'version', header: '版本', width: 'w-20', cell: row => `第 ${row.version} 版` },
  { key: 'review', header: '审核', width: 'w-20', cell: row => <ReviewMark state={row.review} /> },
  { key: 'conductor', header: '导体外径', unit: 'mm', numeric: true, width: 'w-28', cell: row => fixed(dimension(row, 'conductor_diameter')) },
  { key: 'insulation', header: '绝缘', unit: 'mm', numeric: true, width: 'w-24', cell: row => fixed(dimension(row, 'insulation_thickness')) },
  { key: 'sheath', header: '护套', unit: 'mm', numeric: true, width: 'w-24', cell: row => fixed(dimension(row, 'oversheath_thickness')) },
  { key: 'od', header: '外径', unit: 'mm', numeric: true, width: 'w-24', cell: row => fixed(row.outer_diameter_mm) },
  { key: 'r20', header: 'R₂₀', unit: 'Ω/km', numeric: true, width: 'w-28', cell: row => compact(row.r20_ohm_km) },
  { key: 'check', header: '标准核对', width: 'w-24', cell: row => row.check ? <VerdictBar counts={row.check} /> : <span className="text-ink-2">未核对</span> },
  { key: 'rating', header: '载流量', cell: row => <RatingAvailability row={row} /> },
  { key: 'open', header: '查看', width: 'w-32', cell: row => <SpecActions row={row} /> },
];

function SeriesHeader({ series, source }: { series: SeriesSummary; source?: string }) {
  return <span className="flex min-w-0 items-center gap-3">
    <span className="truncate font-medium text-ink" title={source || series.manufacturer || undefined}>{series.name}</span>
    <span className="shrink-0 text-ink-2">{voltageLabel(series)} · {coreLabel(series.cores)}</span>
  </span>;
}

export function LibraryScreen() {
  const navigate = useNavigate();
  const library = useProductLibrary();
  const rating = useLibrary();
  const cadCoverage = useQuery({ queryKey: ['library', 'cad-coverage'], queryFn: api.cadCoverage, staleTime: 60_000 });
  const cadByVersion = useMemo(() => new Map((cadCoverage.isError ? [] : cadCoverage.data ?? []).map(row => [`${row.spec}:${row.version}`, row])), [cadCoverage.data, cadCoverage.isError]);
  const candidateIds = useMemo(() => rating.data && !rating.isError ? new Map(rating.data.map(entry => [entry.id, entry.version])) : undefined, [rating.data, rating.isError]);
  // The factory's own tables first, then published ones, then the structures that come with the software; the freshest first.
  const list = useMemo(() => [...(library.data ?? [])].sort((a, b) =>
    (ORIGIN_ORDER.indexOf(seriesOrigin(a)) - ORIGIN_ORDER.indexOf(seriesOrigin(b))) || b.updated.localeCompare(a.updated)), [library.data]);
  const views = useQueries({ queries: list.map(item => ({ queryKey: ['library', 'series', item.id], queryFn: () => api.op<SeriesView>('library.series.get', { series: item.id }) })) });
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState('all');
  const [review, setReview] = useState<'all' | ReviewState>('all');
  const [voltage, setVoltage] = useState('all');
  const [availability, setAvailability] = useState<'all' | Availability>('all');
  const [cores, setCores] = useState('all');
  const [selected, setSelected] = useState(lastOpened);
  const [opened, setOpened] = useState<string[] | null>(null);

  const normalize = (text: string) => text.toLowerCase().replace(/[x*]/g, '×').replace(/\s+/g, '');
  const raw = normalize(query);
  const has = (haystack: string) => !raw || normalize(haystack).includes(raw);
  const filtering = Boolean(raw) || review !== 'all' || availability !== 'all';
  const classificationCount = Number(voltage !== 'all') + Number(cores !== 'all');
  const filterCount = classificationCount + Number(origin !== 'all') + Number(review !== 'all') + Number(availability !== 'all');
  const narrowed = filtering || origin !== 'all' || classificationCount > 0;
  const matchesSeries = (item: SeriesSummary) => (origin === 'all' || seriesOrigin(item) === origin)
    && (voltage === 'all' || voltageKey(item) === voltage) && (cores === 'all' || String(item.cores) === cores);
  // With nothing opened by hand, the series of the size opened last is open, or else the first one.
  const firstMatching = list.find(matchesSeries);
  const initial = list.find((item, index) => matchesSeries(item) && views[index]?.data?.specs.some(row => row.id === selected))?.id ?? firstMatching?.id;
  const defaultOpened = initial === undefined ? [] : [initial];
  const groups = list.flatMap((item, index) => {
    if (!matchesSeries(item)) return [];
    const loaded = views[index]?.data;
    const rows: Row[] = (loaded?.specs ?? []).map(row => ({ ...row, series: item.id, availability: ratingAvailability(row, candidateIds), cad: cadByVersion.get(`${row.id}:${row.version}`) }));
    const seriesHit = has(`${item.name} ${item.manufacturer} ${item.designation} ${voltageLabel(item)}`.toLowerCase());
    const shown = rows.filter(row => (review === 'all' || row.review === review) && (availability === 'all' || row.availability === availability) && (seriesHit || has(`${row.key} ${row.name}`.toLowerCase())));
    if (filtering && loaded && shown.length === 0) return [];
    const isOpen = filtering || (opened ?? defaultOpened).includes(item.id);
    return [{
      key: item.id,
      header: <SeriesHeader series={item} source={loaded?.declaration.source?.title} />,
      aside: <>
        <Badge variant="outline">{ORIGIN_NAMES[seriesOrigin(item)]}</Badge>
        <span className="flex w-24 items-center justify-end gap-2 text-sm text-ink-2 tabular-nums">
          {views[index]?.isPending && <Spinner />}
          {views[index]?.isError && <span className="text-error" title={views[index].error.message}>读不到</span>}
          {filtering && loaded ? `${shown.length} 个匹配` : null}
        </span>
      </>,
      rows: shown,
      open: isOpen,
      onToggle: () => setOpened(current => {
        const base = current ?? defaultOpened;
        return base.includes(item.id) ? base.filter(id => id !== item.id) : [...base, item.id];
      }),
    }];
  });

  const recent = !narrowed && selected
    ? views.flatMap((view, index) => (view.data?.specs ?? []).flatMap(row => row.id === selected
      ? [{ series: list[index], row: { ...row, series: list[index].id, availability: ratingAvailability(row, candidateIds), cad: cadByVersion.get(`${row.id}:${row.version}`) } }]
      : [])).at(0)
    : undefined;
  const origins = ORIGIN_ORDER.filter(key => list.some(item => seriesOrigin(item) === key));
  const sourceChoices = origins.length > 1 && <ToggleGroup value={[origin]} onValueChange={value => setOrigin(value[0] ?? 'all')} aria-label="来源" className="max-w-full flex-wrap">
    <ToggleGroupItem value="all">全部来源</ToggleGroupItem>
    {origins.map(key => <ToggleGroupItem key={key} value={key}>{ORIGIN_NAMES[key]}</ToggleGroupItem>)}
  </ToggleGroup>;
  const voltageOptions = [{ value: 'all', label: '全部电压' }, ...[...new Map(list.map(item => [voltageKey(item), item])).values()]
    .sort((a, b) => a.u0_v - b.u0_v || (a.u_v ?? 0) - (b.u_v ?? 0))
    .map(item => ({ value: voltageKey(item), label: voltageLabel(item) }))];
  const coreOptions = [{ value: 'all', label: '全部芯数' }, ...[...new Set(list.map(item => item.cores))]
    .sort((a, b) => a - b).map(count => ({ value: String(count), label: coreLabel(count) }))];
  const clear = () => { setQuery(''); setOrigin('all'); setReview('all'); setVoltage('all'); setCores('all'); setAvailability('all'); setOpened(null); };
  const open = (row: Row) => {
    rememberOpened(row.id);
    setSelected(row.id);
    void navigate({ to: '/library/$seriesId', params: { seriesId: row.series }, search: { spec: row.id, version: row.version } });
  };

  let body;
  if (library.error) {
    body = <EmptyState icon="status/error" title="读不到型号库" description={library.error.message}
      action={<Button variant="outline" onClick={() => void library.refetch()}>重新读取</Button>} />;
  } else if (library.isPending) {
    body = <div role="status" aria-label="正在读取型号库" className="flex flex-col gap-2 p-4">{[0, 1, 2].map(index => <Skeleton key={index} className="h-9 w-full" />)}</div>;
  } else {
    body = <DataTable framed columns={COLUMNS} groups={groups} rowKey={row => row.id} selected={selected} onSelect={open}
      empty={list.length === 0
        ? <EmptyState icon="nav/library" title="型号库还是空的" description="导入结构表或新建型号。"
          action={<Button variant="outline" onClick={() => void navigate({ to: '/library/import' })}><Icon name="action/import" data-icon="inline-start" />导入结构表</Button>} />
        : views.some(view => view.isPending)
          ? <div role="status" aria-label="正在读取规格" className="flex flex-col gap-2 p-4">{[0, 1, 2].map(index => <Skeleton key={index} className="h-9 w-full" />)}</div>
          : views.some(view => view.isError)
            ? <EmptyState icon="status/error" title="有的系列读不到" description={views.find(view => view.isError)!.error!.message}
              action={<Button variant="outline" onClick={() => views.filter(view => view.isError).forEach(view => void view.refetch())}>重新读取</Button>} />
            : narrowed
              ? <EmptyState icon="action/search" title="没有符合条件的规格" description="换个关键词，或者清除筛选。" action={<Button variant="outline" onClick={clear}>清除筛选</Button>} />
              : <EmptyState icon="nav/cable-type" title="这些系列里还没有规格" description="导入结构表或新建型号后，规格出现在这里。" />} />;
  }

  return <TypeFrame at={{ kind: 'library' }}>
    <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 pb-6 sm:px-6">
      <section className="mx-auto flex w-full max-w-6xl flex-col gap-4 pt-8 pb-5" aria-labelledby="catalogue-heading">
        <h1 id="catalogue-heading" className="m-0 text-3xl font-semibold tracking-tight text-ink">型号库</h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <EntrySearch label="搜索型号库" placeholder="搜索型号、规格或制造商" value={query} onChange={setQuery} />
          <div className="flex flex-wrap items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => void navigate({ to: '/library/import' })}><Icon name="action/import" data-icon="inline-start" />导入结构表</Button>
            <Button variant="ghost" size="sm" onClick={() => void navigate({ to: '/library/new', search: {} })}><Icon name="action/add" data-icon="inline-start" />新建型号</Button>
          </div>
        </div>
      </section>
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-start gap-2">
        <div className="w-full max-w-md"><CadSampleEntry /></div>
        <MainstreamCatalogueEntry />
      {recent && <section className="mb-3 min-w-0 max-w-md flex-1" aria-label="上次打开的规格">
        <Item size="sm" className="flex-nowrap rounded-lg p-2"
          render={<Link to="/library/$seriesId" params={{ seriesId: recent.row.series }} search={{ spec: recent.row.id, version: recent.row.version }} />}
          aria-label={`继续查看：${recent.row.name}`}>
            <ItemMedia variant="tile"><Icon name="nav/cable-type" /></ItemMedia>
            <ItemContent>
              <ItemTitle className="block w-full truncate text-ink">{recent.row.name}</ItemTitle>
              <ItemDescription className="truncate text-xs">{ORIGIN_NAMES[seriesOrigin(recent.series)]} · 第 {recent.row.version} 版</ItemDescription>
            </ItemContent>
            <ItemActions className="ml-auto shrink-0">
              <Badge variant="secondary" className="hidden sm:inline-flex">上次打开</Badge>
              <Icon name="action/chevron-right" />
            </ItemActions>
        </Item>
      </section>}
      </div>
      <section className="mx-auto w-full max-w-6xl" aria-labelledby="catalogue-results">
        <div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-line px-1 pt-2 pb-2">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="catalogue-results" className="m-0 text-sm font-semibold text-ink">{narrowed ? '搜索结果' : '型号与规格'}</h2>
            {narrowed && !library.isPending && !library.error && <span role="status" className="text-xs text-ink-2 tabular-nums">
              {groups.length} 个系列 · {groups.reduce((sum, group) => sum + group.rows.length, 0)} 个规格{views.some(view => view.isPending) && ' · 读取中'}
            </span>}
          </div>
          {list.length > 0 && <div className="flex min-w-0 flex-wrap items-center gap-2">
            {narrowed && sourceChoices}
            <Popover>
              <PopoverTrigger render={<Button variant="outline" size="sm" />}>
                型号筛选{filterCount > 0 && <span aria-label={`${filterCount} 个筛选条件`} className="tabular-nums">· {filterCount}</span>}
              </PopoverTrigger>
              <PopoverContent align="end" className="p-3">
                <PopoverTitle>型号筛选</PopoverTitle>
                {!narrowed && sourceChoices}
              <div className="flex flex-col gap-1">
                <span className="text-xs text-ink-2">额定电压 U₀/U</span>
                <Pick label="额定电压 U₀/U" value={voltage} options={voltageOptions} onValueChange={value => { setVoltage(value); setOpened(null); }} />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-ink-2">芯数</span>
                <Pick label="芯数" value={cores} options={coreOptions} onValueChange={value => { setCores(value); setOpened(null); }} />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-ink-2">审核状态</span>
                <Pick label="审核状态" value={review} options={[{ value: 'all', label: '全部状态' }, ...Object.entries(REVIEW_NAMES).map(([value, label]) => ({ value, label }))]}
                  onValueChange={value => setReview(value as 'all' | ReviewState)} />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-ink-2">载流量入口</span>
                <Pick label="载流量入口" value={availability}
                  options={[{ value: 'all', label: '全部' }, { value: 'reference', label: '已存工况参考' },
                    { value: 'candidate', label: '工程候选' }, { value: 'blocked', label: '不作载流量输入' },
                    { value: 'unknown', label: '入口未确认' }]}
                  onValueChange={value => setAvailability(value as 'all' | Availability)} />
              </div>
            </PopoverContent>
            </Popover>
            {narrowed && <Button variant="ghost" size="sm" onClick={clear}>重置</Button>}
          </div>}
        </div>
        {!library.isPending && list.length > 0 && <p className="my-2 px-1 text-xs text-ink-2">
          目录尺寸按来源登记。工程候选不代表已算通；已存参考仅适用于原工况，不是厂方额定值。
        </p>}
        {body}
      </section>
    </div>
  </TypeFrame>;
}
