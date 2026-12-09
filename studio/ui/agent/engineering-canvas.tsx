import {
  createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Icon } from '@/kit/icon';

export type EngineeringCanvasEntry = {
  id: string;
  title: string;
  description?: string;
  content: ReactNode;
};

type EngineeringCanvas = {
  open: (entry: EngineeringCanvasEntry) => void;
  activeId: string | null;
  close: () => void;
};

const CanvasContext = createContext<EngineeringCanvas | null>(null);
const desktopQuery = '(min-width: 1024px)';

function desktopSnapshot() {
  return window.matchMedia(desktopQuery).matches;
}

function subscribeDesktop(onChange: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export function useEngineeringCanvas() {
  return useContext(CanvasContext);
}

export function EngineeringCanvasLayout({ sessionKey, children }: { sessionKey: string; children: ReactNode }) {
  const desktop = useSyncExternalStore(subscribeDesktop, desktopSnapshot, () => false);
  const [selection, setSelection] = useState<{ sessionKey: string; entry: EngineeringCanvasEntry } | null>(null);
  const active = desktop && selection?.sessionKey === sessionKey ? selection.entry : null;
  const panel = useRef<PanelImperativeHandle>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const previousSession = useRef(sessionKey);
  const width = useRef(44);
  const titleId = useId();

  const close = useCallback(() => {
    const button = opener.current;
    opener.current = null;
    setSelection(null);
    if (button?.isConnected) button.focus({ preventScroll: true });
  }, []);

  const open = useCallback((entry: EngineeringCanvasEntry) => {
    if (!desktop) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== document.body && !heading.current?.closest('aside')?.contains(focused)) {
      opener.current = focused;
    }
    setSelection({ sessionKey, entry });
  }, [desktop, sessionKey]);

  const isOpen = active !== null;
  useLayoutEffect(() => {
    if (previousSession.current !== sessionKey || !desktop) {
      previousSession.current = sessionKey;
      opener.current = null;
      width.current = 44;
      setSelection(null);
    }
  }, [desktop, sessionKey]);

  useLayoutEffect(() => {
    if (isOpen && panel.current?.isCollapsed()) panel.current.resize(`${width.current}%`);
    else if (!isOpen) panel.current?.collapse();
  }, [isOpen]);

  const activeId = active?.id ?? null;
  useLayoutEffect(() => {
    if (activeId) heading.current?.focus({ preventScroll: true });
  }, [activeId]);

  const api = useMemo<EngineeringCanvas | null>(() => desktop ? { open, activeId, close } : null, [desktop, open, activeId, close]);

  return <CanvasContext.Provider value={api}>
    <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
      <ResizablePanel id="agent-conversation" minSize="39%">
        {children}
      </ResizablePanel>
      <ResizableHandle aria-label="调整工程画布宽度" withHandle disabled={!isOpen} className={isOpen ? 'hover:bg-foreground/30' : 'invisible w-0 bg-transparent'} />
      <ResizablePanel id="agent-engineering-canvas" panelRef={panel} defaultSize="0%" collapsedSize="0%"
        minSize="31%" maxSize="61%" collapsible
        onResize={(size, _id, previous) => {
          if (!isOpen) return;
          if (size.asPercentage > 0) width.current = size.asPercentage;
          else if (previous && previous.asPercentage > 0) close();
        }}>
        {active && <aside data-engineering-canvas aria-labelledby={titleId} className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background"
          onKeyDown={event => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            event.stopPropagation();
            close();
          }}>
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-activity-violet-line bg-activity-violet-fill px-4 py-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-field bg-surface text-activity-violet-ink"><Icon name="tool/view-3d" /></span>
              <div className="min-w-0 space-y-1">
                <span className="block text-xs font-medium text-activity-violet-ink">工程画布</span>
                <h2 id={titleId} ref={heading} tabIndex={-1} className="break-words text-sm font-semibold outline-none">{active.title}</h2>
                {active.description && <p className="text-xs text-ink-2">{active.description}</p>}
              </div>
            </div>
            <Button aria-label="关闭工程画布" title="关闭工程画布 (Esc)" variant="ghost" size="icon-sm" onClick={close}>
              <Icon name="action/close" />
            </Button>
          </header>
          <div key={active.id} className="flex min-h-0 flex-1 flex-col overflow-hidden [&_[data-slot=tabs-trigger][data-active]]:bg-activity-violet-fill [&_[data-slot=tabs-trigger][data-active]]:text-activity-violet-ink [&_[data-slot=tabs-trigger][data-active]]:ring-activity-violet-line">{active.content}</div>
        </aside>}
      </ResizablePanel>
    </ResizablePanelGroup>
  </CanvasContext.Provider>;
}
