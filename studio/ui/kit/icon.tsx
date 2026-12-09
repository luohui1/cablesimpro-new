// The repository's own icons (design/icons/<group>/<name>.svg): a 24 px grid, 1.5 px stroke, drawn in the text colour.
// Agent artwork is chosen by the workspace, not by the message, label or server payload.
import { createContext, useContext, type ReactNode, type SVGProps } from 'react';
import { cn } from '@/lib/utils';

const AgentArtwork = createContext(false);
export function AgentIconScope({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return <AgentArtwork.Provider value={enabled}>{children}</AgentArtwork.Provider>;
}

const sources = import.meta.glob('../../../design/icons/*/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

// Repository-owned SVG only: the markup never comes from a URL, a user or the server.
const ICONS: Record<string, string> = Object.fromEntries(Object.entries(sources).map(([path, svg]) => [
  path.split('/').slice(-2).join('/').replace('.svg', ''),
  svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<title>[\s\S]*?<\/title>/, ''),
]));

type IconProps = { name: string } & Omit<SVGProps<SVGSVGElement>, 'dangerouslySetInnerHTML'>;

function original(name: string) {
  return `agent-custom/${name.replace('/', '-')}`;
}

/** `name` remains the semantic key (for example calc/ampacity), independent of artwork. */
export function Icon({ name, className, ...props }: IconProps) {
  const custom = useContext(AgentArtwork) && Object.hasOwn(ICONS, original(name));
  const body = ICONS[custom ? original(name) : name];
  if (!body) throw new Error(`缺少图标：${name}`);
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" data-icon={name} data-icon-artwork={custom ? 'agent-original' : 'studio'} className={cn('size-4 shrink-0', className)} {...props} dangerouslySetInnerHTML={{ __html: body }} />;
}

/** Re-skin the embedded shadcn control in Agent, without changing its Workbench icon or behaviour. */
export function WorkspaceIcon({ fallback, ...props }: IconProps & { fallback: ReactNode }) {
  const enabled = useContext(AgentArtwork);
  return enabled && Object.hasOwn(ICONS, original(props.name)) ? <Icon {...props} /> : fallback;
}

/** The product mark: a cable in section. */
export function ProductMark({ className }: { className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn('size-6 shrink-0', className)}>
    <circle cx="12" cy="12" r="9" stroke="var(--text)" strokeWidth="2" />
    <circle cx="12" cy="12" r="5.75" stroke="var(--text-secondary)" strokeWidth="1.5" />
    <circle cx="12" cy="12" r="3" fill="var(--conductor)" />
  </svg>;
}

/** A spinning arc, for work in progress. Stops spinning when the system asks for less motion. */
export function Spinner({ className }: { className?: string }) {
  return <Icon name="status/spinner" className={cn('animate-spin motion-reduce:animate-none', className)} />;
}
