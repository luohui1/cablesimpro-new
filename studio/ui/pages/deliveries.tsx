// Read-only delivery centre over original stored files; opening a card never exports or approves anything.
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download, Ellipsis, ExternalLink, FileCode2, FileText, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { REVIEW_NAMES } from '@shared/format';
import type { DeliveryIndexEntry } from '@shared/types';
import { CalculationDownloads } from '@/components/calculation-download';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/kit/workbench/premise';
import { api, type DeliveryArchiveItem } from '@/state/api';

const types = {
  calculation: { name: '计算书', format: 'HTML', icon: FileCode2, tone: 'bg-agent-fill text-agent-ink' },
  specification: { name: '规格书', format: 'PDF', icon: FileText, tone: 'bg-attention-fill text-attention-ink' },
} as const;
type DeliveryKind = keyof typeof types;
type DeliveryTab = DeliveryKind | 'all';
const kinds = ['calculation', 'specification'] as const;
const tabs = ['all', ...kinds] as const;
const date = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const PAGE_SIZE = 15;
const ARCHIVE_LIMIT = 20;
const heading = (row: DeliveryIndexEntry) => row.kind === 'calculation' ? row.title : row.report.title;
const provenance = (row: DeliveryIndexEntry) => row.kind === 'calculation' ? row.project.name : `第 ${row.report.version} 版`;

const identity = (row: DeliveryIndexEntry) => row.kind === 'calculation' ? `calculation/${row.project.id}/${row.run}` : `specification/${row.report.id}`;
const archiveItem = (row: DeliveryIndexEntry): DeliveryArchiveItem => row.kind === 'calculation'
  ? { kind: 'calculation', project: row.project.id, run: row.run }
  : { kind: 'specification', document: row.report.id };

function startArchiveDownload(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'CableStudio-交付文件.zip';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function DeliveryRow({ row, checked, disabled, onCheck }: {
  row: DeliveryIndexEntry; checked: boolean; disabled: boolean; onCheck: (value: boolean) => void;
}) {
  const calculation = row.kind === 'calculation';
  const { icon: FileIcon, name, format, tone } = types[row.kind];
  const title = heading(row);
  const href = calculation ? row.url : row.report.url;
  const created = calculation ? row.created : row.report.created;
  const preview = calculation ? href : `${href}?preview=1`;
  const download = calculation ? `${href}?download` : href;
  const sourceLink = buttonVariants({ variant: 'ghost', size: 'sm', className: 'justify-start' });
  return <Item role="listitem" aria-label={title} data-delivery-format={format} size="sm"
    data-delivery-selected={checked ? 'true' : undefined}
    className="min-w-0 flex-nowrap gap-3 rounded-none border-0 border-b border-line px-3 last:border-b-0 hover:bg-subtle data-[delivery-selected=true]:bg-activity-blue-fill">
    <Checkbox aria-label={`选择${name}：${title}`} checked={checked} disabled={disabled} onCheckedChange={onCheck}
      className="ml-1 after:-inset-x-2 data-checked:border-activity-blue-strong data-checked:bg-activity-blue-strong data-checked:text-activity-blue-on" />
    <ItemMedia variant="tile" className={tone} aria-label={format} role="img" title={format}><FileIcon aria-hidden="true" /></ItemMedia>
    <ItemContent className="gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <ItemTitle className="min-w-0">
          <a className="truncate text-ink underline-offset-4 hover:underline" href={preview} target="_blank" rel="noopener noreferrer" title={title}>{title}</a>
        </ItemTitle>
        {calculation ? row.run_status === 'failed' && <Badge variant="attention">计算失败记录</Badge>
          : <Badge variant="outline">{REVIEW_NAMES[row.report.review]}</Badge>}
      </div>
      {calculation && <ItemDescription className="truncate text-xs">
        <Link to="/p/$projectId" params={{ projectId: row.project.id }} search={{ run: row.run }}
          className="underline-offset-4 hover:text-ink hover:underline">{row.project.name} · #{row.sequence}</Link>
      </ItemDescription>}
    </ItemContent>
    <ItemActions className="gap-1">
      <Tooltip>
        <TooltipTrigger render={<a aria-label={`预览${name}：${title}`} className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} href={preview} target="_blank" rel="noopener noreferrer" />}>
          <ExternalLink />
        </TooltipTrigger>
        <TooltipContent>预览</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<a aria-label={`下载${name}：${title}`} className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} href={download} download />}>
          <Download />
        </TooltipTrigger>
        <TooltipContent>下载</TooltipContent>
      </Tooltip>
      <Popover>
        <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`更多：${title}`} />}><Ellipsis /></PopoverTrigger>
        <PopoverContent align="end" className="w-52 gap-1 p-2">
          <span className="px-2 pb-2 pt-1 text-xs text-ink-2">{Number.isNaN(Date.parse(created)) ? '时间未记录' : <time dateTime={created}>{date.format(new Date(created))}</time>}</span>
          {calculation ? <>
            <Link to="/p/$projectId" params={{ projectId: row.project.id }} search={{ run: row.run }} className={sourceLink}>打开运行记录 #{row.sequence}</Link>
            <CalculationDownloads project={row.project.id} run={row.run} />
          </> : <>
            {row.series && <Link to="/library/$seriesId" params={{ seriesId: row.series }} search={{ spec: row.report.spec, version: row.report.version }}
              className={sourceLink}>查看型号版本</Link>}
            <a className={sourceLink} href={`${href}/snapshot`} download><ShieldCheck />下载来源快照</a>
          </>}
        </PopoverContent>
      </Popover>
    </ItemActions>
  </Item>;
}

export function DeliveriesPage() {
  const query = useQuery({ queryKey: ['delivery-index'], queryFn: api.deliveries, staleTime: 15_000 });
  const [tab, setTab] = useState<DeliveryTab>('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const archive = useMutation({ mutationFn: api.deliveryArchive, onSuccess: startArchiveDownload });
  const term = search.trim().toLocaleLowerCase();
  const filtered = (query.data ?? []).filter(row => [
    heading(row), provenance(row), types[row.kind].name, types[row.kind].format,
  ].join(' ').toLocaleLowerCase().includes(term));
  const matches = tab === 'all' ? filtered : filtered.filter(row => row.kind === tab);
  const visible = matches.slice(0, limit);
  // Export only rows that are displayed now, even if a background index change removes a selected entry.
  const selectedRows = visible.filter(row => selected.has(identity(row)));
  const clearSelection = () => { setSelected(new Set()); archive.reset(); };
  const allChecked = visible.length > 0 && selectedRows.length === visible.length;
  const toggle = (row: DeliveryIndexEntry, checked: boolean) => {
    if (archive.isError) archive.reset();
    setSelected(previous => {
      const ids = new Set(previous);
      if (checked) ids.add(identity(row)); else ids.delete(identity(row));
      return ids;
    });
  };
  return <section className="min-h-0 min-w-0 flex-1 overflow-auto px-3 py-5 sm:px-6 sm:py-8" aria-label="交付文件">
    <div className="mx-auto flex min-w-0 max-w-6xl flex-col gap-5">
      <header className="flex min-w-0 items-center justify-between gap-3">
        <h1 className="m-0 text-h1 text-ink">交付文件</h1>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="刷新" onClick={() => { clearSelection(); void query.refetch(); }} disabled={query.isFetching || archive.isPending} />}><RefreshCw /></TooltipTrigger>
          <TooltipContent>刷新</TooltipContent>
        </Tooltip>
      </header>
      <InputGroup className="w-full max-w-md">
        <InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="搜索交付文件" placeholder="搜索文件" value={search} onChange={event => { setSearch(event.target.value); setLimit(PAGE_SIZE); clearSelection(); }} disabled={archive.isPending} />
      </InputGroup>
      <Tabs className="gap-4" value={tab} onValueChange={value => { setTab(value as DeliveryTab); setLimit(PAGE_SIZE); clearSelection(); }}>
        <TabsList variant="line" aria-label="交付文件类型" className="w-full gap-4">
          {tabs.map(value => {
            const label = value === 'all' ? '全部' : types[value].name;
            return <TabsTrigger key={value} value={value} disabled={archive.isPending}>{label}</TabsTrigger>;
          })}
        </TabsList>
        {tabs.map(value => <TabsContent key={value} value={value} className="min-w-0">
          {value === tab && (query.isPending
            ? <Skeleton aria-label="正在载入交付文件" className="h-28 w-full" />
            : query.isError ? <Alert variant="destructive"><AlertDescription>无法读取本机交付文件。请尝试刷新。</AlertDescription></Alert>
              : matches.length === 0 ? <EmptyState icon="object/file" title={term ? '没有匹配的文件' : '还没有交付文件'}
                description={term ? '试试其他关键词。' : value === 'calculation' ? '在工程运行里导出计算书。' : value === 'specification' ? '在型号工作区生成规格书。' : '在工程运行或型号工作区生成。'} />
                : <div className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2" aria-label="批量下载">
                    <label className="ml-4 flex items-center gap-3 text-sm text-ink-2">
                      <Checkbox aria-label="全选当前列表" checked={allChecked} indeterminate={selectedRows.length > 0 && !allChecked} disabled={archive.isPending || visible.length > ARCHIVE_LIMIT}
                        onCheckedChange={checked => {
                          if (archive.isError) archive.reset();
                          setSelected(checked ? new Set(visible.map(identity)) : new Set());
                        }} className="after:-inset-x-2 data-checked:border-activity-blue-strong data-checked:bg-activity-blue-strong data-checked:text-activity-blue-on" />
                      全选当前列表
                    </label>
                    {visible.length > ARCHIVE_LIMIT && <span className="text-xs text-ink-2">每次最多 {ARCHIVE_LIMIT} 份，请逐个勾选</span>}
                    <span className="ml-auto text-xs text-ink-2" role="status">{archive.isPending ? '正在打包原件…' : `已选 ${selectedRows.length} 份`}</span>
                    {selectedRows.length > 0 && <Button variant="ghost" size="sm" disabled={archive.isPending} onClick={clearSelection}>清除选择</Button>}
                    <Button variant="outline" size="sm" disabled={selectedRows.length === 0 || archive.isPending}
                      onClick={() => archive.mutate(selectedRows.map(archiveItem))}>
                      <Download data-icon="inline-start" />下载所选 ZIP
                    </Button>
                  </div>
                  {archive.isError && <Alert variant="destructive"><AlertDescription>{archive.error.message}</AlertDescription></Alert>}
                  <ItemGroup aria-label="保存的交付文件" className="gap-0 overflow-hidden rounded-xl border border-line">
                    {visible.map(row => <DeliveryRow key={identity(row)} row={row} checked={selected.has(identity(row))}
                      disabled={archive.isPending || (!selected.has(identity(row)) && selectedRows.length >= ARCHIVE_LIMIT)} onCheck={checked => toggle(row, checked)} />)}
                  </ItemGroup>
                </div>)}
        </TabsContent>)}
      </Tabs>
      {matches.length > limit && <Button className="self-center" variant="outline" onClick={() => setLimit(value => value + PAGE_SIZE)}>加载更多（已显示 {limit} / {matches.length}）</Button>}
    </div>
  </section>;
}
