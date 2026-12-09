import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { mainstreamFamilies, type MainstreamFamily } from '@shared/mainstream-catalogue';
import { Badge } from '@/components/ui/badge';
import { Button, ButtonLink, buttonVariants } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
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
  const [expanded, setExpanded] = useState<string>();
  const keyword = normalize(query);
  const rows = mainstreamFamilies.filter(row => (voltage === 'all' || row.voltage === voltage)
    && (evidence === 'all' || row.evidence === evidence)
    && (!keyword || [row.designation, row.voltage, row.cores, row.scope, row.source.label, evidenceLabel[row.evidence], cadLabel[row.cad], ...(row.seriesLinks?.map(series => series.label) ?? [])].some(value => normalize(value).includes(keyword))));
  const groups = voltageOptions.flatMap(option => {
    const entries = rows.filter(row => row.voltage === option.value);
    return entries.length ? [{ voltage: option.value, entries }] : [];
  });
  return <Sheet>
    <SheetTrigger render={<Item variant="outline" size="sm" className="mb-3 h-auto w-full max-w-md flex-nowrap justify-start whitespace-normal p-2 text-left" render={<Button variant="ghost" />} />}>
      <ItemMedia variant="tile"><Icon name="nav/library" /></ItemMedia>
      <ItemContent>
        <ItemTitle>主流型号覆盖</ItemTitle>
        <ItemDescription className="text-xs">查型号、证据和适用范围</ItemDescription>
      </ItemContent>
      <ItemActions className="ml-auto"><Icon name="action/chevron-right" /></ItemActions>
    </SheetTrigger>
    <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-3xl">
      <SheetHeader className="gap-1 px-6 pt-6 pb-4 pr-14">
        <SheetTitle className="text-xl font-semibold">主流型号覆盖</SheetTitle>
        <SheetDescription>展开型号查看来源和适用边界。参考复算不是厂家保证值。</SheetDescription>
      </SheetHeader>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-6 pb-4">
        <div className="min-w-48 flex-1"><EntrySearch label="搜索主流型号" placeholder="搜索型号、芯数或厂商" value={query} onChange={setQuery} /></div>
        <Pick className="w-32" label="覆盖目录电压" value={voltage} options={voltageOptions} onValueChange={setVoltage} />
        <Pick className="w-36" label="覆盖目录证据" value={evidence} options={evidenceOptions} onValueChange={value => setEvidence(value as typeof evidence)} />
        <span role="status" className="text-xs text-ink-2 tabular-nums">{rows.length} 项</span>
      </div>
      <div aria-label="主流型号覆盖清单" className="min-h-0 flex-1 overflow-auto px-6 pb-6">
        {groups.map(group => <section key={group.voltage} aria-label={group.voltage} className="pb-2">
          <h3 className="m-0 border-b border-line bg-surface pt-4 pb-2 text-xs font-semibold text-ink-2">{group.voltage}</h3>
          {group.entries.map(row => {
            const links = row.seriesLinks?.filter(series => localSeries.has(series.id));
            return <Collapsible key={row.id} open={expanded === row.id} onOpenChange={next => setExpanded(next ? row.id : undefined)} className="border-b border-line">
              <CollapsibleTrigger render={<Button variant="ghost" className="h-auto min-h-12 w-full justify-start gap-3 px-2 py-2 text-left" />}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{row.designation}</span>
                  <span className="block truncate text-xs font-normal text-ink-2">{row.cores}</span>
                </span>
                <Badge variant={row.evidence === 'catalogue' ? 'outline' : 'secondary'}>{evidenceLabel[row.evidence]}</Badge>
                <Icon name="action/chevron-right" className={expanded === row.id ? 'rotate-90' : undefined} />
              </CollapsibleTrigger>
              <CollapsibleContent className="rounded-card bg-subtle px-3 py-3">
                <p className="m-0 text-xs leading-relaxed text-ink">{row.scope}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-xs text-ink-2">三维：{cadLabel[row.cad]}</span>
                  <ButtonLink variant="ghost" size="xs" className="max-w-full" href={row.source.url} target="_blank" rel="noreferrer">
                    <span className="truncate">{row.source.label}</span><Icon name="action/external" data-icon="inline-end" />
                  </ButtonLink>
                </div>
                {(Boolean(links?.length) || row.next === 'import') && <div className="mt-2 flex flex-wrap items-center gap-2">
                  {links?.map(series => <SheetClose key={series.id} nativeButton={false}
                    render={<Link to="/library/$seriesId" params={{ seriesId: series.id }} search={{}} className={buttonVariants({ variant: 'outline', size: 'xs' })} />}>
                    {series.label}<Icon name="action/chevron-right" data-icon="inline-end" />
                  </SheetClose>)}
                  {row.next === 'import' && <SheetClose nativeButton={false} render={<Link to="/library/import" className={buttonVariants({ variant: 'outline', size: 'xs' })} />}>
                    <Icon name="action/import" data-icon="inline-start" />打开导入页
                  </SheetClose>}
                </div>}
              </CollapsibleContent>
            </Collapsible>;
          })}
        </section>)}
        {!groups.length && <p className="py-10 text-center text-ink-2">没有匹配的型号</p>}
      </div>
    </SheetContent>
  </Sheet>;
}
