// Composes shadcn Input Group, Button and Item primitives for both workbench entry routes.
import type { ReactNode } from 'react';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { Icon } from '@/kit/icon';
import copperOrbit from '../../../../design/brand/copper-orbit.webp';

export function EntryHero({ title, search, actions, illustrated = false }: { title: string; search: ReactNode; actions: ReactNode; illustrated?: boolean }) {
  return <section aria-label={title} className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 px-1 pb-6 pt-8 text-center motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200 sm:gap-5 sm:pb-8 sm:pt-12">
    {illustrated && <img src={copperOrbit} width={448} height={299} decoding="async" alt="" aria-hidden="true"
      className="pointer-events-none -mb-2 hidden h-24 w-auto select-none object-contain sm:block" />}
    <h1 className="m-0 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{title}</h1>
    {search}
    <div className="flex flex-wrap justify-center gap-2">{actions}</div>
  </section>;
}

export function EntrySearch({ label, placeholder, value, onChange }: {
  label: string; placeholder: string; value: string; onChange: (value: string) => void;
}) {
  return <InputGroup className="h-12 max-w-xl rounded-full shadow-composer motion-reduce:transition-none">
    <InputGroupAddon className="pl-4"><Icon name="action/search" /></InputGroupAddon>
    <InputGroupInput className="min-w-0 text-base" aria-label={label} placeholder={placeholder} value={value}
      onChange={event => onChange(event.currentTarget.value)}
      onKeyDown={event => { if (event.key === 'Escape' && value) { event.stopPropagation(); onChange(''); } }} />
    {value && <InputGroupAddon align="inline-end">
      <InputGroupButton
        size="sm"
        onPointerDown={event => event.preventDefault()}
        onClick={event => {
          const field = event.currentTarget.closest('[data-slot="input-group"]')?.querySelector('input');
          onChange('');
          field?.focus();
        }}
        aria-label={`清空${label}`}
      >清空</InputGroupButton>
    </InputGroupAddon>}
  </InputGroup>;
}
