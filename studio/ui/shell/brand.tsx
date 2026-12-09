// The static CableSimPro mark, using the same artwork and tokens as the startup screen.
import { useId } from 'react';

const strands = Array.from({ length: 6 }, (_, index) => [
  50 + 11.2 * Math.cos(index * Math.PI / 3), 50 + 11.2 * Math.sin(index * Math.PI / 3),
]);
export function StudioBrand({ iconOnly = false }: { iconOnly?: boolean }) {
  const mask = useId();
  return <>
    <svg viewBox="0 0 112 100" aria-hidden="true" className="size-9 shrink-0">
      <defs><clipPath id={mask}><path d="M0 0h49v100H0ZM51 0h61v100H51Z" /></clipPath></defs>
      <g clipPath={`url(#${mask})`}>
        <path d="M50 2A48 48 0 0 0 50 98V90.5A40.5 40.5 0 0 1 50 9.5Z" fill="var(--brand-ink)" />
        <path d="M50 13.5A36.5 36.5 0 0 0 50 86.5" fill="none" stroke="var(--brand-primary)" strokeWidth="2.2" />
        <path d="M50 3A47 47 0 0 1 50 97" fill="none" stroke="var(--brand-primary)" strokeWidth="2.6" />
        <path d="M50 8A42 42 0 0 1 50 92" fill="none" stroke="var(--brand-signal)" strokeWidth="1.8" opacity=".85" />
        <path d="M50 13A37 37 0 0 1 50 87" fill="none" stroke="var(--brand-signal)" strokeWidth="1.3" opacity=".6" />
      </g>
      <circle cx="50" cy="50" r="27" fill="var(--brand-insulation)" />
      <circle cx="50" cy="50" r="25.6" fill="none" stroke="var(--brand-insulation-edge)" strokeWidth="2" />
      <circle cx="50" cy="50" r="18.5" fill="var(--brand-core)" />
      {[[50, 50], ...strands].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i === 0 ? 5.4 : 5.1} fill="var(--conductor)" stroke="var(--brand-strand-edge)" strokeWidth=".9" />)}
      <path d="M77 50h4l2.2-6 3.2 12 3-9 2 3h11" fill="none" stroke="var(--brand-signal)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="105" cy="50" r="2.2" fill="var(--brand-primary)" />
    </svg>
    {!iconOnly && <span className="whitespace-nowrap text-lg font-semibold group-data-[collapsible=icon]:hidden">Cable<span className="text-studio-brand">Sim</span>Pro</span>}
  </>;
}
