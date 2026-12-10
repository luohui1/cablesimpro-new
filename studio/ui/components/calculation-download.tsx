import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { reportFailure } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Icon, Spinner } from '@/kit/icon';
import { api } from '@/state/api';

type Format = 'pdf' | 'csv' | 'xlsx' | 'zip';
type PdfMetadata = { organization: string; document_number: string; revision: string };
const options: [Format, string][] = [['pdf', '下载 PDF 计算书草案'], ['csv', '下载 CSV 数据'], ['xlsx', '下载 XLSX 表格'], ['zip', '下载完整计算 ZIP']];

export function CalculationDownloads({ project, run }: { project: string; run: string }) {
  const [metadata, setMetadata] = useState<PdfMetadata>({ organization: '', document_number: '', revision: '' });
  const [draft, setDraft] = useState(false);
  const id = useId();
  const mutate = useMutation({
    mutationFn: async (format: Format) => {
      const file = await api.op<{ filename: string; mime: string; content_base64: string }>('report.download',
        { project, run, format, ...(format === 'pdf' || format === 'zip' ? { metadata } : {}) });
      const bytes = Uint8Array.from(atob(file.content_base64), ch => ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    },
    onSuccess: () => { if (draft) setDraft(false); },
    onError: reportFailure,
  });
  return <>
    {options.map(([format, label]) => <Button key={format} size="sm" variant="ghost"
      className="justify-start" disabled={mutate.isPending} onClick={() => {
        if (format === 'pdf') setDraft(true);
        else mutate.mutate(format);
      }}>
      {mutate.isPending && mutate.variables === format ? <Spinner /> : <Icon name="result/report" data-icon="inline-start" />}{label}
    </Button>)}
    <Dialog open={draft} onOpenChange={open => { if (!mutate.isPending) setDraft(open); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>下载 PDF 计算书草案</DialogTitle>
          <DialogDescription>按本条保存运行生成，签核留白。填写项只用于此处生成的 PDF 和完整计算 ZIP，不修改工程或计算记录。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {([['organization', '编制单位'], ['document_number', '文件编号'], ['revision', '版次']] as const).map(([key, label]) =>
            <div key={key} className="grid gap-1">
              <Label htmlFor={id + key}>{label}（可选）</Label>
              <Input id={id + key} maxLength={120} disabled={mutate.isPending} value={metadata[key]}
                onChange={event => setMetadata(value => ({ ...value, [key]: event.target.value }))} />
            </div>)}
        </div>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" disabled={mutate.isPending} />}>取消</DialogClose>
          <Button type="button" disabled={mutate.isPending} onClick={() => mutate.mutate('pdf')}>
            {mutate.isPending ? <Spinner /> : <Icon name="result/report" data-icon="inline-start" />}生成并下载 PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
