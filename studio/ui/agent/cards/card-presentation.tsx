import type { ReactNode } from 'react';
import type { CardRef } from '@shared/types';
import { Icon } from '@/kit/icon';

const CATEGORIES = {
  calculation: { label: '工程计算', icon: 'calc/electrical-params' },
  visualization: { label: '工程视图', icon: 'result/field' },
  reference: { label: '依据与核对', icon: 'result/evidence' },
  delivery: { label: '已生成文件', icon: 'object/delivery' },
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
  return <div data-agent-result-category={kind} className="flex min-w-0 flex-col gap-2 border-s-2 border-line ps-3">
    <div className="flex w-fit items-center gap-2 text-xs font-medium text-ink-2">
      <Icon name={category.icon} className="size-3.5" />{category.label}
    </div>
    {children}
  </div>;
}
