import { Link } from '@tanstack/react-router';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { compact } from '@shared/format';
import { rememberOpened } from './model';
import type { CadCoverageEntry } from '@shared/cad';
import type { SpecRow } from '@shared/types';

export type Availability = 'reference' | 'candidate' | 'blocked' | 'unknown';
export type LibraryRow = SpecRow & { series: string; availability: Availability; cad?: CadCoverageEntry };

export function ratingAvailability(row: SpecRow, candidates: ReadonlyMap<string, string> | undefined): Availability {
  if (row.rating_restriction || (candidates && !candidates.has(row.id))) return 'blocked';
  if (row.computed.rating === 'done' && row.ampacity_a != null) return 'reference';
  return candidates?.get(row.id) === String(row.version) ? 'candidate' : 'unknown';
}

export function RatingAvailability({ row }: { row: LibraryRow }) {
  const warning = row.warnings.find(issue => /RATING|METHOD|SCREEN_R20/i.test(issue.code));
  const saved = row.computed.rating === 'done' && row.ampacity_a != null;
  const restriction = row.rating_restriction;
  const reason = (row.availability === 'blocked' && (restriction || warning?.message)) || null;
  const notes = reason || (row.computed.rating === 'error' ? '已保存的工况计算未成功；打开规格，查看载流量缺项。' :
    row.availability === 'blocked' ? '此版不在工程型号选择器中；可打开规格核对结构和来源。' :
    row.availability === 'candidate' ? '可作为工程输入；须按选定工况预检，不代表已验证或已批准。' :
    row.availability === 'reference' ? '已保存的指定工况计算；打开规格查看边界，不是厂家额定值。' : '未确认是否在工程选择器中。');
  return <span className="flex flex-col items-start gap-1 whitespace-normal py-1" title={notes}>
    <Badge variant={row.availability === 'reference' ? 'secondary' : 'outline'}>
      {row.availability === 'blocked' ? '不作载流量输入' : row.availability === 'reference' ? '已存工况参考' :
        row.availability === 'candidate' ? '工程候选' : '入口未确认'}
    </Badge>
    {saved && <span className="text-xs text-ink-2">{compact(row.ampacity_a)} A · 工况参考</span>}
    {!saved && row.computed.rating === 'error' && <span className="text-xs text-ink-2">有计算未通过</span>}
    {reason && <span className="line-clamp-2 max-w-52 text-xs text-ink-2">{reason}{warning?.path && <span className="sr-only">（{warning.path}）</span>}</span>}
  </span>;
}

export function SpecActions({ row }: { row: LibraryRow }) {
  const cadNote = row.cad?.status === 'reference_verified'
    ? `此版本参考 STEP 已回读（${row.cad.verified_solids ?? '—'} 个实体）；不代表此工作台已保存几何。`
    : row.cad?.reason || (row.cad?.status === 'unverified' ? '此版本未做独立 STEP 回读。' : '未确认此版本的 STEP 验证记录。');
  return <span className="inline-flex gap-1" onClick={event => { event.stopPropagation(); rememberOpened(row.id); }} onKeyDown={event => event.stopPropagation()}>
    <Link to="/library/$seriesId" params={{ seriesId: row.series }} search={{ spec: row.id, version: row.version }}
      className={buttonVariants({ variant: 'outline', size: 'xs' })} aria-label={`${row.name}：2D 与规格`}>规格 / 2D</Link>
    <Link to="/library/$seriesId" params={{ seriesId: row.series }} search={{ spec: row.id, version: row.version, cad: true }}
      className={buttonVariants({ variant: 'ghost', size: 'xs' })} aria-label={`${row.name}：打开 3D 查看器`} title={cadNote} aria-description={cadNote}>3D</Link>
  </span>;
}
