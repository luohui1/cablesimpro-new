import { useId, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { SpecView } from '@shared/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Icon } from '@/kit/icon';
import { api, ApiError } from '@/state/api';

type Saved = { spec: string; version: number };

export function ScreenResistanceDialog({ view, onClose, onDone }: {
  view: SpecView;
  onClose: () => void;
  onDone: (version: number) => void;
}) {
  const [resistance, setResistance] = useState('');
  const [source, setSource] = useState('');
  const resistanceHint = useId();
  const sourceHint = useId();
  const save = useMutation({
    mutationFn: () => api.op<Saved>('library.screen-r20.record', {
      spec: view.spec.id,
      version: view.version.number,
      r20_ohm_km: Number(resistance),
      source: source.trim(),
    }),
    onSuccess: result => onDone(result.version),
  });
  const hasSource = view.events.some(event => event.action === 'screen_r20_recorded' && event.object_id === view.version.id);
  const value = Number(resistance);
  const ready = Number.isFinite(value) && value > 0 && source.trim().length > 0;
  const fieldError = (key: string) => save.error instanceof ApiError && save.error.issue.path === `/${key}`;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !save.isPending) save.mutate();
  };

  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent showCloseButton={!save.isPending} className="max-h-11/12 w-11/12 max-w-lg overflow-auto">
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <DialogHeader className="pr-8">
          <DialogTitle>{hasSource ? '更正铜屏蔽 R20' : '录入铜屏蔽 R20'}</DialogTitle>
          <DialogDescription>{view.spec.name} · 第 {view.version.number} 版</DialogDescription>
        </DialogHeader>
        <label className="flex flex-col gap-2 text-sm font-medium text-ink">
          <span className="flex flex-wrap items-center gap-2">铜屏蔽纵向直流电阻 (Ω/km)<Badge variant="outline">20 °C</Badge></span>
          <Input type="number" inputMode="decimal" min="0" step="any" value={resistance} required disabled={save.isPending}
            aria-label="铜屏蔽纵向直流电阻 (Ω/km)" aria-describedby={resistanceHint} aria-invalid={fieldError('r20_ohm_km')}
            onChange={event => { setResistance(event.target.value); if (save.isError) save.reset(); }} />
          <span id={resistanceHint} className="text-xs font-normal text-ink-2">填每芯铜屏蔽沿电缆长度方向的电阻。仅适用三芯屏蔽同构，不是铝导体电阻。</span>
        </label>
        <label className="flex flex-col gap-2 text-sm font-medium text-ink">
          数据来源
          <Textarea value={source} rows={3} maxLength={600} required disabled={save.isPending}
            aria-label="数据来源" aria-describedby={sourceHint} aria-invalid={fieldError('source')}
            onChange={event => { setSource(event.target.value); if (save.isError) save.reset(); }} />
          <span id={sourceHint} className="text-xs font-normal text-ink-2">注明原始厂方资料或实测报告的名称、编号和定位（如页码或表号）。</span>
        </label>
        {save.error && <Alert variant="destructive"><Icon name="status/error" /><AlertTitle>未保存</AlertTitle>
          <AlertDescription>{save.error.message}</AlertDescription></Alert>}
        <p className="m-0 border-t border-line pt-3 text-xs text-ink-2">仅创建新草稿，不改原版，不执行审核或计算。</p>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={!ready || save.isPending}>
            <Icon name={save.isPending ? 'status/spinner' : 'action/save'} data-icon="inline-start" />
            {save.isPending ? '正在保存…' : '保存为新草稿'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
