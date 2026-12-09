import { useAui } from '@assistant-ui/react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import type { ProjectMeta, RunHeader, SeriesSummary, SpecRow } from '@shared/types';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Icon, Spinner } from '@/kit/icon';
import { api } from '@/state/api';
import { validateAgentSearch } from './project-draft';

type SourceTab = 'projects' | 'models';
// This handoff never serializes private catalogue text into a URL, browser storage or an old session.
let nextModelDraft: string | undefined;
function takeModelDraft(): string | undefined {
  const text = nextModelDraft;
  nextModelDraft = undefined;
  return text;
}

export function WorkbenchModelDraft() {
  const aui = useAui();
  useEffect(() => {
    // The external-store composer switches adapters as the new route mounts.
    const frame = requestAnimationFrame(() => {
      const text = takeModelDraft();
      if (!text) return;
      const composer = aui.composer();
      const existing = composer.getState().text.trim();
      composer.setText(existing ? `${existing}\n\n${text}` : text);
    });
    return () => cancelAnimationFrame(frame);
  }, [aui]);
  return null;
}

export function WorkbenchPicker({ newUnbound }: { newUnbound: boolean }) {
  const aui = useAui();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SourceTab>('projects');
  const [project, setProject] = useState<ProjectMeta>();
  const [series, setSeries] = useState<SeriesSummary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const onOpen = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    setError(undefined);
    if (next) { setTab('projects'); setProject(undefined); setSeries(undefined); }
  };

  async function openProject(projectId: string, runId?: string) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      // Resolve the current revision on click, even if the menu was open across a workbench edit.
      const latest = await api.project(projectId);
      if (runId && !latest.runs.some(run => run.id === runId)) throw new Error('这条记录已不在该工程中。请重新选择。');
      const search = validateAgentSearch({ project: latest.meta.id, revision: latest.meta.revision, run: runId, task: 'inspect' });
      if (!search.project || (runId && !search.run)) throw new Error('工程或运行记录标识不可用。');
      await navigate({ to: '/agent', search });
      setOpen(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法打开这个工程。');
    } finally { setBusy(false); }
  }

  async function fillSpec(spec: SpecRow) {
    if (busy) return;
    const reference = `型号引用：${spec.name}（型号 ID：${spec.id}，已保存版本：${spec.version}）。`;
    const prompt = `请读取这条已保存的型号及指定版本，说明其结构和来源；不要修改或运行计算。\n${reference}`;
    if (newUnbound) {
      const composer = aui.composer();
      const existing = composer.getState().text.trim();
      composer.setText(existing ? existing.includes(reference) ? existing : `${existing}\n\n${reference}` : prompt);
      setOpen(false);
      return;
    }
    setBusy(true);
    setError(undefined);
    nextModelDraft = prompt;
    try {
      await navigate({ to: '/agent', search: {} });
      setOpen(false);
    } catch (failure) {
      if (nextModelDraft === prompt) nextModelDraft = undefined;
      setError(failure instanceof Error ? failure.message : '无法打开新对话。');
    } finally { setBusy(false); }
  }

  return <Popover open={open} onOpenChange={onOpen}>
    <PopoverTrigger render={<Button size="sm" variant="outline" />}>
      <Icon name="nav/workbench" data-icon="inline-start" />选择工作台对象
      <Icon name="action/chevron-down" data-icon="inline-end" />
    </PopoverTrigger>
    <PopoverContent align="start" aria-label="工作台对象" className="w-96 gap-1 rounded-xl p-2 motion-reduce:animate-none">
      <Tabs value={tab} onValueChange={next => { if (!busy) { setTab(next as SourceTab); setError(undefined); } }} className="gap-1">
        <TabsList aria-label="对象类型"><TabsTrigger value="projects" disabled={busy}>工程</TabsTrigger><TabsTrigger value="models" disabled={busy}>型号</TabsTrigger></TabsList>
        <TabsContent value="projects">
          {open && tab === 'projects' && (project
            ? <ProjectRuns project={project} busy={busy} onBack={() => { setError(undefined); setProject(undefined); }} onOpen={openProject} />
            : <ProjectList onPick={setProject} />)}
        </TabsContent>
        <TabsContent value="models">
          {open && tab === 'models' && (series
            ? <SavedSpecs series={series} busy={busy} newUnbound={newUnbound} onBack={() => { setError(undefined); setSeries(undefined); }} onPick={fillSpec} />
            : <SeriesList onPick={setSeries} />)}
        </TabsContent>
      </Tabs>
      {error && <p role="alert" className="m-0 rounded-lg bg-error-fill px-2 py-1 text-sm text-error">{error}</p>}
      {busy && <span role="status" className="flex items-center gap-2 px-2 py-1 text-xs text-ink-2"><Spinner />正在确认对象…</span>}
    </PopoverContent>
  </Popover>;
}

function QueryIssue({ loading, error, retry }: { loading: boolean; error: Error | null; retry: () => void }) {
  if (loading) return <span role="status" className="flex items-center gap-2 p-2 text-ink-2"><Spinner />正在读取工作台</span>;
  if (error) return <div role="alert" className="flex flex-wrap items-center gap-1 p-2 text-error">
    <span>{error.message}</span><Button variant="ghost" size="xs" onClick={retry}>重试</Button>
  </div>;
  return null;
}

function ProjectList({ onPick }: { onPick: (project: ProjectMeta) => void }) {
  const query = useQuery({ queryKey: ['projects'], queryFn: api.projects });
  if (!query.data) return <QueryIssue loading={query.isPending} error={query.error} retry={() => void query.refetch()} />;
  if (!query.data.length) return <p className="m-0 p-2 text-ink-2">工作台还没有保存的工程。</p>;
  return <Command>
    <CommandInput aria-label="搜索工程" placeholder="搜索已保存工程" autoFocus />
    <CommandList>
      <CommandEmpty>没有匹配的工程</CommandEmpty>
      <CommandGroup aria-label="已保存工程">
        {query.data.map(project => <CommandItem key={project.id} value={project.id} keywords={[project.name]} onSelect={() => onPick(project)}>
          <Icon name="nav/workbench" />
          <span className="min-w-0 flex-1 truncate" title={project.name}>{project.name}</span>
          <Icon name="action/chevron-right" />
        </CommandItem>)}
      </CommandGroup>
    </CommandList>
  </Command>;
}

function ProjectRuns({ project, busy, onBack, onOpen }: {
  project: ProjectMeta; busy: boolean; onBack: () => void; onOpen: (project: string, run?: string) => Promise<void>;
}) {
  const query = useQuery({ queryKey: ['project', project.id], queryFn: () => api.project(project.id) });
  const view = query.data;
  return <>
    <PickerBack title={view?.meta.name ?? project.name} label="返回工程列表" busy={busy} onBack={onBack} />
    {view ? <Command>
      <CommandInput aria-label="搜索运行记录" placeholder="搜索保存的运行记录" autoFocus disabled={busy} />
      <CommandList>
        <CommandEmpty>没有匹配的记录</CommandEmpty>
        <CommandGroup>
          <CommandItem value="current-input-new-chat" keywords={['当前输入', '新对话']} disabled={busy} onSelect={() => void onOpen(project.id)}>
            <Icon name="action/add" />用当前输入开启新对话<span className="ml-auto text-xs text-ink-2">修订 {view.meta.revision}</span>
          </CommandItem>
        </CommandGroup>
        {view.runs.length > 0 && <CommandGroup heading="保存的运行 · 开启新对话">
          {view.runs.map(run => <RunChoice key={run.id} run={run} current={run.inputs_sha256 === view.inputs_sha256} busy={busy}
            onPick={() => void onOpen(project.id, run.id)} />)}
        </CommandGroup>}
      </CommandList>
    </Command> : <QueryIssue loading={query.isPending} error={query.error} retry={() => void query.refetch()} />}
  </>;
}

function RunChoice({ run, current, busy, onPick }: { run: RunHeader; current: boolean; busy: boolean; onPick: () => void }) {
  const title = `#${run.sequence} ${run.title}`;
  return <CommandItem value={run.id} keywords={[title, run.title, String(run.sequence)]} disabled={busy} onSelect={onPick}>
    <Icon name="action/history" /><span className="min-w-0 flex-1 truncate" title={title}>{title}</span>
    <span className="shrink-0 text-xs text-ink-2">{run.status === 'failed' ? '运行失败' : current ? '当前输入' : '历史输入'}</span>
  </CommandItem>;
}

function SeriesList({ onPick }: { onPick: (series: SeriesSummary) => void }) {
  const query = useQuery({ queryKey: ['library', 'series'], queryFn: () => api.op<SeriesSummary[]>('library.series', {}) });
  if (!query.data) return <QueryIssue loading={query.isPending} error={query.error} retry={() => void query.refetch()} />;
  if (!query.data.length) return <p className="m-0 p-2 text-ink-2">型号库还没有保存的系列。</p>;
  return <Command>
    <CommandInput aria-label="搜索型号系列" placeholder="搜索系列或型号" autoFocus />
    <CommandList><CommandEmpty>没有匹配的系列</CommandEmpty>
      <CommandGroup>{query.data.map(series => <CommandItem key={series.id} value={series.id}
        keywords={[series.name, series.designation, series.manufacturer]} onSelect={() => onPick(series)}>
        <Icon name="nav/cable-type" /><span className="min-w-0 flex-1 truncate" title={series.name}>{series.name}</span><Icon name="action/chevron-right" />
      </CommandItem>)}</CommandGroup>
    </CommandList>
  </Command>;
}

function SavedSpecs({ series, newUnbound, busy, onBack, onPick }: {
  series: SeriesSummary; newUnbound: boolean; busy: boolean; onBack: () => void; onPick: (spec: SpecRow) => Promise<void>;
}) {
  const query = useQuery({ queryKey: ['library', 'series', series.id], queryFn: () => api.op<{ specs: SpecRow[] }>('library.series.get', { series: series.id }) });
  return <>
    <PickerBack title={series.name} label="返回型号系列" busy={busy} onBack={onBack} />
    {query.data ? <Command>
      <CommandInput aria-label="搜索已保存型号" placeholder="搜索截面或型号" autoFocus />
      <CommandList>
        <CommandEmpty>没有匹配的型号</CommandEmpty>
        <CommandGroup heading={newUnbound ? '填入草稿 · 不发送' : '填入新对话 · 不发送'}>
          {query.data.specs.map(spec => <CommandItem key={spec.id} value={spec.id} keywords={[spec.name, String(spec.area_mm2)]}
            disabled={busy} onSelect={() => void onPick(spec)}>
            <Icon name="nav/cable-type" /><span className="min-w-0 flex-1 truncate" title={spec.name}>{spec.name}</span>
            <span className="shrink-0 text-xs text-ink-2">v{spec.version} · 填入型号</span>
          </CommandItem>)}
        </CommandGroup>
      </CommandList>
    </Command> : <QueryIssue loading={query.isPending} error={query.error} retry={() => void query.refetch()} />}
  </>;
}

function PickerBack({ title, label, busy, onBack }: { title: string; label: string; busy: boolean; onBack: () => void }) {
  return <div className="flex items-center gap-1 px-1 py-1">
    <Button variant="ghost" size="icon-xs" aria-label={label} title={label} disabled={busy} onClick={onBack}><Icon name="action/chevron-left" /></Button>
    <span className="min-w-0 truncate text-sm font-medium text-ink" title={title}>{title}</span>
  </div>;
}
