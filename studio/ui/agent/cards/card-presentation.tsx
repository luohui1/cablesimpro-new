import type { ReactNode } from 'react';
import type { CardRef } from '@shared/types';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/kit/icon';
import { cn } from '@/lib/utils';

const CATEGORIES = {
  calculation: {
    label: '工程计算', icon: 'calc/electrical-params',
    rail: 'border-activity-blue-line', badge: 'border-activity-blue-line bg-activity-blue-fill text-activity-blue-ink',
  },
  visualization: {
    label: '工程视图', icon: 'result/field',
    rail: 'border-activity-violet-line', badge: 'border-activity-violet-line bg-activity-violet-fill text-activity-violet-ink',
  },
  reference: {
    label: '依据与核对', icon: 'result/evidence',
    rail: 'border-agent-fill', badge: 'bg-agent-fill text-agent-ink',
  },
  delivery: {
    label: '已生成文件', icon: 'object/delivery',
    rail: 'border-success/30', badge: 'bg-success-fill text-success',
  },
} as const;

type Category = keyof typeof CATEGORIES;

/** Result categories only: approval, refusal and evidentiary status belong to the inner cards. */
function categoryFor(card: CardRef): Category | undefined {
  switch (card.kind) {
    case 'run': return card.presentation === 'chart' ? 'visualization' : 'calculation';
    case 'rating_comparison': return 'visualization';
    case 'rating_table':
    case 'correction': return 'calculation';
    case 'model3d': return 'visualization';
    case 'rating_preflight':
    case 'check':
    case 'standard': return 'reference';
    case 'file': return 'delivery';
  }
}

/** A small category marker and open-sided rail, not a second card. */
export function CardPresentation({ card, children }: { card: CardRef; children: ReactNode }) {
  const kind = categoryFor(card);
  if (!kind) return children;
  const category = CATEGORIES[kind];
  return <div data-agent-result-category={kind} className={cn('flex min-w-0 flex-col gap-2 border-s-2 ps-3', category.rail)}>
    <Badge variant="secondary" className={category.badge}><Icon name={category.icon} data-icon="inline-start" />{category.label}</Badge>
    {children}
  </div>;
}
