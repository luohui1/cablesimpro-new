import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/state/api';
import type { HpcCase } from './hpc-contract';

export type StudioFemPlan = {
  schema: 'cablesim.studio.hpc-plan/1';
  method: { plugin_id: string; capability: string; version: string; method_version: string; manifest_sha256: string };
  cases: HpcCase[];
  studio_plan: { project: string; run: string; request_sha256: string; domain_sha256: string;
    scope: string; geometry_preparation: 'passed'; native_preflight: 'not_run'; solve: 'not_run'; submission: 'not_sent' };
};

function numericList(value: string, count: number, min = count): number[] {
  const rows = value.split(/[,，]/).map(field => field.trim());
  if (rows.length < min || rows.length > count || !rows.every(field =>
    /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(field) && Number.isFinite(Number(field))))
    throw new Error('请按要求填写用逗号分隔的有限数值。');
  return rows.map(Number);
}

function download(plan: StudioFemPlan): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'CableStudio-FEM-' + plan.studio_plan.run.replace(/[^\w-]/g, '_').slice(0, 100) + '.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SavedFemPlan({ onPlan, acceptPlan = false }: {
  onPlan?: (plan: StudioFemPlan) => void; acceptPlan?: boolean;
}) {
  const runs = useQuery({ queryKey: ['studio-fem-plan-source-runs'], queryFn: api.runIndex, retry: false });
  const eligible = runs.data?.filter(row => row.kind === 'rating' && row.status === 'succeeded') ?? [];
  const [runKey, setRunKey] = useState('');
  const chosen = eligible.find(row => row.project.id + ':' + row.id === runKey);
  const frozen = useQuery({
    queryKey: ['studio-fem-plan-source-record', chosen?.project.id, chosen?.id], enabled: !!chosen, retry: false,
    queryFn: () => api.run(chosen!.project.id, chosen!.id),
  });
  const [bounds, setBounds] = useState('');
  const [near, setNear] = useState('');
  const [far, setFar] = useState('');
  const [transition, setTransition] = useState('');
  const [nodes, setNodes] = useState('');
  const [source, setSource] = useState('');
  const [missing, setMissing] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<StudioFemPlan | null>(null);
  const missingRows = frozen.data?.document?.materials.filter(row => row.thermal_resistivity == null) ?? [];
  const clearPlan = () => { setPlan(null); setError(''); };

  async function prepare(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    clearPlan();
    if (!chosen) { setError('请先选择一条已保存的成功校核。'); return; }
    setWorking(true);
    try {
      if (!acknowledged || !source.trim()) throw new Error('请确认二维等效层并填写来源。');
      const domainBounds = numericList(bounds, 4);
      const nearSizes = numericList(near, 5, 1);
      const named = (value: string, label: string) => {
        const number = numericList(value, 1)[0];
        if (number <= 0) throw new Error(label + '必须为正数。');
        return number;
      };
      const maximum = named(nodes, '网格节点上限');
      if (!Number.isInteger(maximum) || maximum < 100 || maximum > 4_000_000) throw new Error('网格节点上限须为 100–4000000 的整数。');
      setPlan(await api.op<StudioFemPlan>('fem-plan.prepare', {
        project: chosen.project.id, run: chosen.id, bounds_m: domainBounds, mesh_sizes_m: nearSizes,
        far_size_m: named(far, '远场网格尺寸'), transition_m: named(transition, '网格过渡宽度'),
        max_nodes: maximum, source: source.trim(), equivalent_layers_acknowledged: acknowledged,
        material_thermal_resistivity_json: missing,
      }));
    } catch (failure) { setError(failure instanceof Error ? failure.message : '无法准备 FEM 计划。'); }
    finally { setWorking(false); }
  }

  return <section aria-label="从保存校核准备 FEM 计划" className="grid gap-4 rounded-xl border border-line bg-surface p-5">
    <header className="grid gap-1">
      <h2 className="m-0 text-base font-semibold text-ink">从保存校核准备 FEM 计划</h2>
      <p className="m-0 text-sm text-ink-2">仅均匀土壤直埋稳态；按源校核的几何、材料、负荷和损耗参数准备温度场。不同近场尺寸形成独立工况，不自动证明网格收敛。不会生成网格、启动求解或调用超算。</p>
    </header>
    <form className="grid gap-4" onSubmit={event => void prepare(event)} onChange={clearPlan}>
      <div className="grid gap-2">
        <Label htmlFor="fem-plan-run">源 IEC 60287 校核</Label>
        <Select value={runKey} onValueChange={value => { clearPlan(); setRunKey(value ?? ''); setMissing(''); }}>
          <SelectTrigger id="fem-plan-run" className="w-full" disabled={working || !eligible.length}>
            <SelectValue placeholder={runs.isPending ? '正在读取本机运行' : '选择已保存的成功校核'} />
          </SelectTrigger>
          <SelectContent>{eligible.map(row => <SelectItem value={row.project.id + ':' + row.id} key={row.id}>
            {row.project.name} · 第 {row.sequence} 次 · {row.id}
          </SelectItem>)}</SelectContent>
        </Select>
        {runs.isError && <p className="m-0 text-sm text-error" role="alert">{runs.error.message}</p>}
        {runs.isSuccess && !eligible.length && <p className="m-0 text-sm text-ink-2">先在本机工程完成一次稳态载流量校核。</p>}
        {frozen.data?.request_sha256 && <p className="m-0 break-all text-xs text-ink-2">源请求摘要：{frozen.data.request_sha256}</p>}
        {frozen.isError && <p className="m-0 text-sm text-error" role="alert">{frozen.error.message}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-2"><Label htmlFor="fem-plan-bounds">计算域：左、下、右、上（m）</Label><Input id="fem-plan-bounds" disabled={working} value={bounds} onChange={e => setBounds(e.target.value)} placeholder="四个数值，上边界为保存的地表 z=0" /></div>
        <div className="grid gap-2"><Label htmlFor="fem-plan-near">近场网格尺寸（m）</Label><Input id="fem-plan-near" disabled={working} value={near} onChange={e => setNear(e.target.value)} placeholder="1–5 个尺寸，用逗号分隔" /></div>
        <div className="grid gap-2"><Label htmlFor="fem-plan-far">远场网格尺寸（m）</Label><Input id="fem-plan-far" type="number" step="any" disabled={working} value={far} onChange={e => setFar(e.target.value)} /></div>
        <div className="grid gap-2"><Label htmlFor="fem-plan-transition">过渡宽度（m）</Label><Input id="fem-plan-transition" type="number" step="any" disabled={working} value={transition} onChange={e => setTransition(e.target.value)} /></div>
        <div className="grid gap-2"><Label htmlFor="fem-plan-nodes">每工况节点上限</Label><Input id="fem-plan-nodes" type="number" min={100} max={4_000_000} step={1} disabled={working} value={nodes} onChange={e => setNodes(e.target.value)} /></div>
        <div className="grid gap-2"><Label htmlFor="fem-plan-source">边界、网格及等效层来源</Label><Input id="fem-plan-source" disabled={working} value={source} maxLength={1000} onChange={e => setSource(e.target.value)} /></div>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="fem-plan-materials">只补齐缺失的材料热阻率（JSON，可选）</Label>
        <Textarea id="fem-plan-materials" rows={3} value={missing} disabled={working} onChange={e => setMissing(e.target.value)}
          placeholder={'{"材料ID":{"thermal_resistivity":数值,"source":"依据"}}'} />
        {missingRows.length > 0 && <p className="m-0 text-xs text-ink-2">快照内未填写：{missingRows.map(row => row.id).join('、')}。当方法要求其中某项时，须填写真实来源；不会覆盖已有材料参数。</p>}
      </div>
      <div className="flex items-center gap-2"><Checkbox id="fem-plan-ack" checked={acknowledged} disabled={working}
        onCheckedChange={value => { clearPlan(); setAcknowledged(value === true); }} />
        <Label htmlFor="fem-plan-ack">已确认二维圆形等效层和均匀土壤镜像远场适用于此计划</Label>
      </div>
      <div><Button type="submit" disabled={working || !chosen || !acknowledged}>{working ? '正在本机准备…' : '准备冻结计划'}</Button></div>
      {error && <p className="m-0 text-sm text-error" role="alert">{error}</p>}
    </form>
    {plan && <div className="grid gap-2" role="status">
      <strong>{plan.cases.length} 个计划工况 · 本地方法准备通过</strong>
      <p className="m-0 text-sm text-ink-2">{plan.studio_plan.scope}</p>
      <p className="m-0 text-sm text-ink-2">插件 {plan.method.version} · 方法 {plan.method.method_version}</p>
      <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => download(plan)}>下载冻结计划 JSON</Button>
        {onPlan && <Button variant="outline" size="sm" disabled={!acceptPlan} onClick={() => onPlan(plan)}>载入待确认工况</Button>}
      </div>
    </div>}
  </section>;
}
