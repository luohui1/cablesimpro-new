// One brand asset for splash, login, favicon, workbench, and Agent surfaces.
import mark from './cablesimpro-mark.svg?no-inline';
import { cn } from '@/lib/utils';

export function StudioBrandMark({ className }: { className?: string }) {
  return <img data-cablesimpro-mark src={mark} alt="" width={112} height={100} className={cn('h-auto w-9 shrink-0', className)} />;
}

export function StudioBrand({ iconOnly = false }: { iconOnly?: boolean }) {
  return <>
    <StudioBrandMark />
    {!iconOnly && <span className="whitespace-nowrap text-lg font-semibold group-data-[collapsible=icon]:hidden">Cable<span className="text-studio-brand">Sim</span>Pro</span>}
  </>;
}
