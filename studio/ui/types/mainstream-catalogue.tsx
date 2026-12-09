import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { mainstreamFamilies, type MainstreamFamily } from '@shared/mainstream-catalogue';
import { Badge } from '@/components/ui/badge';
import { Button, ButtonLink, buttonVariants } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Icon } from '@/kit/icon';
import { EntrySearch } from '@/kit/workbench/entry';
import { useProductLibrary } from '@/state/queries';
import { Pick } from './forms';

const evidenceLabel = { catalogue: '目录范围', structure: '结构草稿', steady: '稳态参考已复算' } as const;
const cadLabel = { verified: '样例已验 STEP', nominal: '名义包络', 'nominal-step': '名义 STEP 样例', 'not-verified': '未验证' } as const;
const evidenceOptions = [{ value: 'all', label: '全部证据' }, ...Object.entries(evidenceLabel).map(([value, label]) => ({ value, label }))];
const voltageOptions = [
  { value: 'all', label: '全部电压' },
  ...Array.from(new Set(mainstreamFamilies.map(row => row.voltage)), value => ({ value, label: value })),
];
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[x*×]/g, '×').replace(/\s/g, '');

export function MainstreamCatalogueEntry() {
  const library = useProductLibrary();
  const localSeries = new Set(library.data?.map(series => series.id));
  const [query, setQuery] = useState('');
  const [voltage, setVoltage] = useState('all');
  const [evidence, setEvidence] = useState<MainstreamFamily['evidence'] | 'all'>('all');
  const keyword = normalize(query);
  const rows = mainstreamFamilies.filter(row => (voltage === 'all' || row.voltage === voltage)
    && (evidence === 'all' || row.evidence === evidence)
    && (!keyword || [row.designation, row.voltage, row.cores, row.scope, row.source.label].some(value => normalize(value).includes(keyword))));
  return <Sheet>
    <SheetTrigger render={<Item variant="outline" size="sm" className="mb-3 h-auto w-full max-w-md flex-nowrap justify-start whitespace-normal p-2 text-left" render={<Button variant="ghost" />} />}>
      <ItemMedia variant="tile"><Icon name="nav/library" /></ItemMedia>
      <ItemContent>
        <ItemTitle>主流型号覆盖</ItemTitle>
        <ItemDescription className="text-xs">按电压和型号查目录来源、结构草稿及复算范围</ItemDescription>
      </ItemContent>
      <ItemActions className="ml-auto"><Icon name="action/chevron-right" /></ItemActions>
    </SheetTrigger>
    <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-3xl">
      <SheetHeader className="gap-1 px-6 pt-6 pb-4 pr-14">
        <SheetTitle className="text-xl font-semibold">主流型号覆盖</SheetTitle>
        <SheetDescription>厂家目录、可看结构和已复算参考分开标记；复算不等于型式试验或厂家保证。</SheetDescription>
      </SheetHeader>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-6 pb-4">
        <div className="min-w-48 flex-1"><EntrySearch label="搜索主流型号" placeholder="搜索型号、芯数或厂商" value={query} onChange={setQuery} /></div>
        <Pick className="w-32" label="覆盖目录电压" value={voltage} options={voltageOptions} onValueChange={setVoltage} />
        <Pick className="w-36" label="覆盖目录证据" value={evidence} options={evidenceOptions} onValueChange={value => setEvidence(value as typeof evidence)} />
        <span role="status" className="text-xs text-ink-2 tabular-nums">{rows.length} 个系列条目</span>
      </div>
      <Table aria-label="主流型号覆盖清单" className="min-w-xl" containerClassName="min-h-0 flex-1">
        <TableHeader className="sticky top-0 z-10">
          <TableRow>
            <TableHead scope="col" className="pl-6">型号 / 范围</TableHead>
            <TableHead scope="col">计算与结构证据</TableHead>
            <TableHead scope="col">三维</TableHead>
            <TableHead scope="col" className="pr-6">来源 / 下一步</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(row => <TableRow key={row.id}>
            <TableCell className="w-2/5 py-3 pl-6 align-top whitespace-normal">
              <p className="m-0 font-semibold text-ink">{row.designation}</p>
              <p className="mt-1 mb-0 text-xs text-ink-2">{row.voltage} · {row.cores}</p>
              <p className="mt-2 mb-0 text-xs leading-relaxed text-ink-2">{row.scope}</p>
            </TableCell>
            <TableCell className="pt-3 align-top"><Badge variant={row.evidence === 'catalogue' ? 'outline' : 'secondary'}>{evidenceLabel[row.evidence]}</Badge></TableCell>
            <TableCell className="pt-3 align-top text-xs text-ink-2">{cadLabel[row.cad]}</TableCell>
            <TableCell className="py-2 pr-6 align-top whitespace-normal">
              <div className="flex flex-col items-start gap-1">
                <ButtonLink variant="ghost" size="xs" className="max-w-full" href={row.source.url} target="_blank" rel="noreferrer">
                  <span className="truncate">{row.source.label}</span><Icon name="action/external" data-icon="inline-end" />
                </ButtonLink>
                {row.seriesLinks?.filter(series => localSeries.has(series.id)).map(series => <SheetClose key={series.id} nativeButton={false}
                  render={<Link to="/library/$seriesId" params={{ seriesId: series.id }} search={{}} className={buttonVariants({ variant: 'ghost', size: 'xs' })} />}>
                  {series.label}<Icon name="action/chevron-right" data-icon="inline-end" />
                </SheetClose>)}
                {row.next === 'import' && <SheetClose nativeButton={false} render={<Link to="/library/import" className={buttonVariants({ variant: 'ghost', size: 'xs' })} />}>
                  <Icon name="action/import" data-icon="inline-start" />打开导入页
                </SheetClose>}
              </div>
            </TableCell>
          </TableRow>)}
          {!rows.length && <TableRow><TableCell colSpan={4} className="py-10 text-center text-ink-2">没有找到符合条件的条目</TableCell></TableRow>}
        </TableBody>
      </Table>
    </SheetContent>
  </Sheet>;
}
