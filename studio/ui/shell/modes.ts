// Two modes work on the same data: the conversation (Agent) and the professional screens (workbench). The shell remembers where
// each was left, so switching back returns to the same place.
export type Mode = 'agent' | 'workbench';

const KEY = 'cable-studio.last';
const HOME: Record<Mode, string> = { agent: '/agent', workbench: '/library' };

export const modeOf = (path: string): Mode => (path === '/agent' || path.startsWith('/chat/') ? 'agent' : 'workbench');

export function remember(path: string, search: string): void {
  if (path === '/' || path.startsWith('/gallery')) return;
  try { localStorage.setItem(`${KEY}.${modeOf(path)}`, path + search); } catch { /* private browsing: the shell goes home instead */ }
}

export function lastPlace(mode: Mode): string {
  try {
    const value = localStorage.getItem(`${KEY}.${mode}`);
    const path = value?.split(/[?#]/, 1)[0];
    if (!value || !path?.startsWith('/') || path.startsWith('//') || path.startsWith('/gallery') || path === '/' || modeOf(path) !== mode) return HOME[mode];
    return value;
  } catch { return HOME[mode]; }
}
