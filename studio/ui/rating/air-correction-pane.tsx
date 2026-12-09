import { useMutation } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { CorrectionPending, Gb50217Correction } from '@shared/model-types';
import type { ProjectView } from '@shared/types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/state/api';
import { messageOf } from './edit';

const arrangements = [
  { value: 'single', label: '单根 · 空气明敷' },
  { value: 'group', label: '并列 · 单层水平' },
  { value: 'ladder', label: '梯架 · 水平接触' },
  { value: 'tray', label: '托盘 · 水平接触' },
  { value: 'outdoor', label: '户外 · 无遮阳' },
] as const;
type Arrangement = (typeof arrangements)[number]['value'];
interface AirInput {
  project: string;
  expected_inputs_sha256: string;
  baseline_current_a: number;
  baseline_ambient_c: number;
  baseline_source: string;
  baseline_sha256: string;
  baseline_page: number;
  ambient_c: number;
  voltage_v: number;
  frequency_hz: number;
  arrangement: Arrangement;
  count_per_layer: number;
  layer_count: number;
  horizontal_center_spacing_m?: number;
  vertical_center_spacing_m?: number;
  layout_source: string;
}
function datum(raw: string) { return raw.trim() ? Number(raw) : Number.NaN; }
function FieldInput({ label, value, onChange, note, type = 'number', min, max, step = 'any', disabled, pattern, placeholder }: {
  label: string; value: string; onChange: (value: string) => void; note?: ReactNode; type?: 'number' | 'text';
  min?: number; max?: number; step?: number | 'any'; disabled: boolean; pattern?: string; placeholder?: string;
}) {
  const id = useId();
  return <Field>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    <Input id={id} type={type} value={value} min={min} max={max} step={step} pattern={pattern} placeholder={placeholder} disabled={disabled}
      onChange={event => onChange(event.target.value)} required aria-describedby={note ? `${id}-note` : undefined} />
    {note && <FieldDescription id={`${id}-note`}>{note}</FieldDescription>}
  </Field>;
}

export function AirCorrectionPane({ view, onSaved, setSaving }: {
  view: ProjectView; onSaved: (result: Gb50217Correction) => void; setSaving: (saving: boolean) => void;
}) {
  const uid = useId();
  const fileId = `${uid}-baseline-file`;
  const [arrangement, setArrangement] = useState<Arrangement>('single');
  const [baselineCurrent, setBaselineCurrent] = useState('');
  const [baselineSource, setBaselineSource] = useState('');
  const [baselineHash, setBaselineHash] = useState('');
  const [page, setPage] = useState('');
  const [ambient, setAmbient] = useState('');
  const [count, setCount] = useState('');
  const [layers, setLayers] = useState('1');
  const [pitchHorizontal, setPitchHorizontal] = useState('');
  const [pitchVertical, setPitchVertical] = useState('');
  const [layoutSource, setLayoutSource] = useState('');
  const [checked, setChecked] = useState(false);
  const grouped = arrangement === 'group';
  const tray = arrangement === 'ladder' || arrangement === 'tray';
  const outdoor = arrangement === 'outdoor';
  const multilayer = tray && datum(layers) > 1;
  const [voltage, setVoltage] = useState(() => view.parts.conditions.system_voltage_v == null
    ? '' : String(view.parts.conditions.system_voltage_v / 1000));
  const [frequency, setFrequency] = useState(() => String(view.parts.conditions.frequency_hz));
  const cable = view.parts.cable;
  const modelSupported = cable.payload.cable_type.construction === 'three_core' && cable.summary.cores === 3;
  const request: AirInput = {
    project: view.meta.id, expected_inputs_sha256: view.inputs_sha256,
    baseline_current_a: datum(baselineCurrent), baseline_ambient_c: outdoor ? datum(ambient) : 40,
    baseline_source: baselineSource.trim(), baseline_sha256: baselineHash.trim().toLowerCase(), baseline_page: datum(page),
    ambient_c: datum(ambient), voltage_v: datum(voltage) * 1000, frequency_hz: datum(frequency),
    arrangement, count_per_layer: grouped || tray ? datum(count) : 1, layer_count: tray ? datum(layers) : 1,
    horizontal_center_spacing_m: grouped ? datum(pitchHorizontal) / 1000 : undefined,
    vertical_center_spacing_m: multilayer ? datum(pitchVertical) / 1000 : undefined,
    layout_source: layoutSource.trim(),
  };
  const fingerprint = JSON.stringify(request);
  const preflight = useMutation({ mutationFn: (params: AirInput) => api.op<CorrectionPending & { confirmation_sha256?: string }>('correction.gb50217_air', { ...params, confirmed: false }) });
  const save = useMutation({
    mutationFn: (params: AirInput & { confirmation_sha256: string }) => api.op<Gb50217Correction>('correction.gb50217_air', { ...params, confirmed: true }),
    onSuccess: onSaved,
    onSettled: () => setSaving(false),
  });
  const hash = useMutation({
    mutationFn: async (file: File) => {
      if (!globalThis.crypto?.subtle) throw new Error('当前浏览器不能计算文件摘要，请手动填写。');
      if (file.size > 50 * 1024 * 1024) throw new Error('文件超过 50 MiB，请手动填写摘要。');
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    },
    onSuccess: value => { setChecked(false); save.reset(); setBaselineHash(value); },
  });
  const currentCheck = preflight.variables && JSON.stringify(preflight.variables) === fingerprint;
  const pending = preflight.isPending || save.isPending || hash.isPending;
  const precheck = currentCheck ? preflight.data : undefined;
  const receipt = precheck?.confirmation_sha256;
  const usable = Boolean(receipt && precheck?.checks.length && precheck.checks.every(item => item.passed));
  const error = currentCheck ? save.error ?? preflight.error : null;
  function edit<T>(set: (value: T) => void) {
    return (value: T) => { setChecked(false); save.reset(); set(value); };
  }
  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !modelSupported) return;
    setChecked(false);
    save.reset();
    preflight.mutate(request);
  }
  return <form onSubmit={check} className="grid gap-4">
    <Card className="gap-0 border border-line ring-0">
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap justify-between gap-2">
          <h3 className="m-0 text-sm font-medium">实际工况</h3>
          <Badge variant="outline">查表校正 · 非热路直算</Badge>
        </div>
        <p className="m-0 text-xs text-ink-2">工程型号：{cable.name}。此表单另存空气工况，不修改原工程。</p>
        {!modelSupported && <Alert><AlertDescription>当前仅支持三芯电缆，不把单芯或其他芯数组合套进此方法。</AlertDescription></Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${uid}-arrangement`}>敷设场景</FieldLabel>
            <Select<Arrangement> value={arrangement} items={arrangements} disabled={pending} onValueChange={value => { if (value) edit(setArrangement)(value); }}>
              <SelectTrigger id={`${uid}-arrangement`} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{arrangements.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <FieldInput label="实际线电压 (kV)" value={voltage} onChange={edit(setVoltage)} min={0.001} max={10} disabled={pending}
            note={outdoor ? 'D.0.7：实际与型号额定线电压须同为 1 或 6 kV。' : '不超过 10 kV，也不能高于型号额定线电压。'} />
          <FieldInput label="实际频率 (Hz)" value={frequency} onChange={edit(setFrequency)} min={45} max={65} disabled={pending} />
          <FieldInput label="空气环境温度 (°C)" value={ambient} onChange={edit(setAmbient)} disabled={pending} />
          {(grouped || tray) && <FieldInput label="每层电缆数 (根)" value={count} onChange={edit(setCount)} min={tray ? 7 : 2} step={1} disabled={pending} />}
          {grouped && <FieldInput label="同层中心距 (mm)" value={pitchHorizontal} onChange={edit(setPitchHorizontal)} min={cable.summary.outer_diameter_m * 1000} disabled={pending} />}
          {tray && <FieldInput label="桥架层数 (层)" value={layers} onChange={edit(setLayers)} min={1} max={4} step={1} disabled={pending} />}
          {multilayer && <FieldInput label="层间中心距 (mm)" value={pitchVertical} onChange={edit(setPitchVertical)} min={cable.summary.outer_diameter_m * 1000} disabled={pending} />}
        </div>
        <FieldInput label="实际敷设依据" value={layoutSource} onChange={edit(setLayoutSource)} type="text" disabled={pending}
          placeholder={outdoor ? '如：现场记录编号、无遮阳与自然通风说明' : '如：断面图编号、页码或现场记录编号'}
          note={tray ? '同层水平接触，每层至少 7 根且各层布置一致。' : outdoor ? '户外单根、无遮阳、自然通风；不能与其他系数叠加。' : undefined} />
      </CardContent>
    </Card>
    <Card className="gap-0 border border-line ring-0">
      <CardContent className="grid gap-3">
        <h3 className="m-0 text-sm font-medium">已有单根空气基准</h3>
        <p className="m-0 text-xs text-ink-2">{outdoor ? 'D.0.7：基准必须是与上面实际户外温度相同的户内空气载流量。' : '附录 D：基准必须是 40 °C 空气中同型号、同温限的单根载流量。'}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldInput label="基准允许电流 (A)" value={baselineCurrent} onChange={edit(setBaselineCurrent)} min={0.001} disabled={pending} />
          <FieldInput label="原件页码" value={page} onChange={edit(setPage)} min={1} step={1} disabled={pending} />
        </div>
        <FieldInput label="基准资料出处" value={baselineSource} onChange={edit(setBaselineSource)} type="text" disabled={pending} placeholder="原件名称、版本与可定位的来源" />
        <Field>
          <FieldLabel htmlFor={fileId}>从原件提取摘要（可选）</FieldLabel>
          <Input id={fileId} type="file" disabled={pending} onChange={event => {
            const file = event.target.files?.[0];
            if (file) hash.mutate(file);
            event.target.value = '';
          }} />
          <FieldDescription>{hash.isPending ? '正在计算文件摘要…' : '文件只在本机读取，不上传。'}</FieldDescription>
          {hash.isError && <Alert variant="destructive"><AlertDescription>{messageOf(hash.error)}</AlertDescription></Alert>}
        </Field>
        <FieldInput label="原件 SHA-256" value={baselineHash} onChange={edit(setBaselineHash)} type="text" pattern="[0-9a-fA-F]{64}" disabled={pending} note="记录原件的 64 位十六进制摘要；文件内容及条件仍须人工核对。" />
      </CardContent>
    </Card>
    {error && <Alert variant="destructive"><AlertDescription>{messageOf(error)}</AlertDescription></Alert>}
    <Button className="justify-self-end" type="submit" variant={usable ? 'outline' : 'default'} disabled={pending || !modelSupported}>
      <ClipboardCheck />{preflight.isPending ? '正在核对…' : '核对基准与工况'}
    </Button>
    {precheck && <div className="grid gap-3 rounded-field border border-line p-3">
      <p className="m-0 text-sm font-medium">{precheck.message}</p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {precheck.checks.map(item => <li key={item.item} className="flex items-start justify-between gap-3 text-sm">
          <div>{item.item}<span className="block text-xs text-ink-2">{item.detail}</span></div>
          <Badge variant={item.passed ? 'secondary' : 'destructive'}>{item.passed ? '符合' : '不符'}</Badge>
        </li>)}
      </ul>
      {usable && <>
        <Field orientation="horizontal"><Checkbox id={`${uid}-confirmed`} checked={checked} onCheckedChange={setChecked} disabled={pending} />
          <FieldLabel htmlFor={`${uid}-confirmed`}>已核对原件：这是同型号、同正常温限、同线电压及频率、未经分组校正的户内自然通风单根基准，实际敷设与依据一致，无强制风冷。</FieldLabel></Field>
        <Button className="justify-self-end" type="button" disabled={!checked || pending} onClick={() => { if (usable && receipt && checked && !pending) { setSaving(true); save.mutate({ ...request, confirmation_sha256: receipt }); } }}>
          {save.isPending ? '正在校正…' : '校正并保存'}
        </Button>
      </>}
    </div>}
  </form>;
}
