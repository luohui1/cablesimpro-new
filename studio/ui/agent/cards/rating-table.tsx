// A saved ampacity table: the chart and table both read the same versioned host artifact, never the model's prose.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import type { RatingTable, RatingTableRow } from '@shared/model-types';
import type { CardRef } from '@shared/types';
import { compact, fixed } from '@shared/format';
import { buttonVariants } from '@/components/ui/button';
import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CardFrame, CardLoading, OpenInWorkbench, RefusalCard } from '@/kit/chat/cards';
import { TierMark, type Tier } from '@/kit/marks';
import { api } from '@/state/api';
import { useOpen } from './open';

const CHART_ROWS = 8;
const chartConfig = { current: { label: '允许电流', color: 'var(--copper)' } } satisfies ChartConfig;
const conditionLabel = (i: number) => `工况 ${i + 1}`;
const hasCurrent = (row: RatingTableRow): row is RatingTableRow & { ampacity_a: number } =>
  row.status === 'succeeded' && typeof row.ampacity_a === 'number' && Number.isFinite(row.ampacity_a);

export function RatingTableResult({ card }: { card: Extract<CardRef, { kind: 'rating_table' }> }) {
  const open = useOpen();
  const tables = useQuery({ queryKey: ['rating-tables', card.spec, card.version], staleTime: 5_000,
    queryFn: () => api.op<RatingTable[]>('library.rating.tables', { spec: card.spec, version: card.version }) });
  if (tables.isPending) return <CardLoading icon="module/rating-table" title="载流量表" height="h-40" />;
  if (tables.error) return <RefusalCard kind="error" title="载流量表" reason={`读不出这张载流量表：${tables.error.message}`} />;
  const table = tables.data.find(item => item.id === card.table);
  if (!table) return <RefusalCard kind="error" title="载流量表" reason="这张载流量表已经不在这个版本上。" />;
  const observations = table.rows.flatMap((row, index) => hasCurrent(row) ? [{
    condition: conditionLabel(index), current: row.ampacity_a, row,
  }] : []);
  const missing = table.rows.length - observations.length;
  return <CardFrame icon="module/rating-table" title={`${table.title} · 第 ${table.version} 版`} actions={<OpenInWorkbench onClick={() => open(card.href)} />} data-card="rating-table">
    {observations.length >= 2
      ? <Tabs defaultValue="chart" className="w-full">
        <TabsList aria-label="载流量结果视图">
          <TabsTrigger value="chart">图表</TabsTrigger><TabsTrigger value="table">数据表</TabsTrigger>
        </TabsList>
        <TabsContent value="chart" className="min-w-0">
          <RatingTableChart rows={observations.slice(0, CHART_ROWS)} />
          {(missing > 0 || observations.length > CHART_ROWS) && <p className="m-0 text-xs text-ink-2">
            {observations.length > CHART_ROWS && `图中显示前 ${CHART_ROWS} 个有读数的工况。 `}
            {missing > 0 && `${missing} 个工况没有电流结果，未绘制。 `}
            在数据表中查看全部工况、原因与原始记录。
          </p>}
        </TabsContent>
        <TabsContent value="table" className="min-w-0"><SavedRows rows={table.rows} /></TabsContent>
      </Tabs>
      : <SavedRows rows={table.rows} />}
  </CardFrame>;
}

const namedCondition = (row: RatingTableRow) =>
  row.label && row.label !== row.layout_label && !row.label.startsWith(`${row.layout} · `) ? row.label : null;

function SavedRows({ rows }: { rows: RatingTableRow[] }) {
  return <Table aria-label="已保存载流量工况">
    <TableHeader><TableRow>
      <TableHead>工况 / 敷设</TableHead><TableHead numeric>埋深 m</TableHead><TableHead numeric>土壤热阻率 K·m/W</TableHead><TableHead numeric>环境 °C</TableHead>
      <TableHead numeric>允许电流 A</TableHead><TableHead>可信分档 / 口径</TableHead><TableHead>来源</TableHead>
    </TableRow></TableHeader>
    <TableBody>{rows.map((row, index) => <TableRow key={row.id}>
      <TableCell><span className="font-medium">{conditionLabel(index)}</span> · {row.layout_label}
        {namedCondition(row) && <span className="block text-xs text-ink-2">{namedCondition(row)}</span>}
      </TableCell>
      <TableCell numeric>{compact(row.depth_m)}</TableCell>
      <TableCell numeric>{compact(row.soil_thermal_resistivity)}</TableCell>
      <TableCell numeric>{compact(row.ambient_temperature_c)}</TableCell>
      {hasCurrent(row)
        ? <>
          <TableCell numeric className="font-medium">{fixed(row.ampacity_a)}</TableCell>
          <TableCell>{row.tier && <TierMark tier={row.tier as Tier} label={row.tier_label ?? undefined} />}
            {row.basis_name && <span className="block text-xs text-ink-2">{row.basis_name}</span>}</TableCell>
        </>
        : <TableCell colSpan={2} className="whitespace-normal text-attention-ink">未得出结果：{row.error?.message ?? '保存记录没有允许电流'}</TableCell>}
      <TableCell>
        <Link to="/p/$projectId" params={{ projectId: row.run.project }} search={{ run: row.run.run }}
          className={buttonVariants({ size: 'sm', variant: 'link' })} aria-label={`${conditionLabel(index)}的运行记录 #${row.run.sequence}`}>
          记录 #{row.run.sequence}
        </Link>
      </TableCell>
    </TableRow>)}</TableBody>
  </Table>;
}

interface Observation { condition: string; current: number; row: RatingTableRow }
function RatingTableChart({ rows }: { rows: Observation[] }) {
  return <ChartContainer config={chartConfig} className={`aspect-auto w-full ${rows.length > 4 ? 'h-72' : 'h-48'}`}>
    <BarChart data={rows} layout="vertical" accessibilityLayer title="已保存工况的允许电流（A）" margin={{ top: 6, right: 12, bottom: 22, left: 2 }}>
      <CartesianGrid horizontal={false} />
      <XAxis type="number" domain={[0, 'auto']} tickFormatter={value => compact(value)} tickLine={false} axisLine={false}
        label={{ value: '允许电流（A）', position: 'insideBottom', offset: -14 }} />
      <YAxis type="category" dataKey="condition" width={63} tickLine={false} axisLine={false} />
      <ChartTooltip cursor={{ fill: 'var(--control-border)', opacity: .25 }} content={({ active, payload }) => {
        if (!active || !payload?.length) return null;
        const { row, condition, current } = payload[0].payload as Observation;
        return <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-menu">
          <span className="text-ink-2">{condition} · {namedCondition(row) ?? row.layout_label}</span>
          <span className="font-semibold text-ink tabular-nums">允许电流 {fixed(current)} A</span>
          <span className="text-xs text-ink-2">{compact(row.depth_m)} m · {compact(row.soil_thermal_resistivity)} K·m/W · {compact(row.ambient_temperature_c)} °C</span>
          <span className="text-xs text-ink-2">口径：{row.basis_name ?? '记录未标注'}</span>
          <span className="text-xs text-ink-2">记录 #{row.run.sequence} · 方法 {row.run.method_version}</span>
        </div>;
      }} />
      <Bar dataKey="current" name="允许电流（A）" fill="var(--color-current)" radius={4} maxBarSize={18} isAnimationActive={false} />
    </BarChart>
  </ChartContainer>;
}
