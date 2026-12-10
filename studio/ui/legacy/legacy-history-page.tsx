import { useState } from 'react';
import { Archive, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Disclosure } from '@/kit/disclosure';
import { FormNote } from '@/kit/workbench/form';
import { PageHeader, Panel } from '@/kit/workbench/page';
import { LEGACY_HISTORY_MAX_BYTES, LEGACY_HISTORY_TABLES, parseLegacyHistory, type LegacyHistory } from './legacy-history';

const COMMAND = 'python3 studio/scripts/legacy_migration.py --verify ARCHIVE_DIR --history study_runs';
const DISPLAY_LIMIT = 50_000;

export function LegacyHistoryPage() {
  const [history, setHistory] = useState<LegacyHistory | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const read = async (file: File) => {
    setHistory(null);
    setError('');
    setBusy(true);
    try {
      if (file.size > LEGACY_HISTORY_MAX_BYTES) throw new Error('旧记录文件过大，请缩小分页或在归档工具中查看。');
      setHistory(parseLegacyHistory(await file.text()));
    } catch (issue) { setError(issue instanceof Error ? issue.message : '无法读取旧记录。'); }
    finally { setBusy(false); }
  };
  return <section className="flex min-h-0 flex-1 flex-col" aria-label="旧版工程记录">
    <PageHeader trail={[{ label: '工作台' }, { label: '归档' }]} title="旧版工程记录"
      actions={history && <Button variant="outline" size="sm" onClick={() => { setHistory(null); setError(''); }}><X />清除预览</Button>} />
    <Panel bodyClassName="space-y-5 p-6">
      <FormNote title="只读查阅，不替换新版工程">
        <span>归档旧 SQLite 后，可在这里打开工具导出的 JSON 查阅。保留旧 ID 和原字段，不运行求解器、不写入新版工程。原始归档校验由命令行工具完成，本页只显示文件中的来源摘要。</span>
      </FormNote>
      <div className="space-y-2 rounded-lg border border-line bg-subtle p-4">
        <p className="m-0 text-sm">把命令输出保存为 JSON，再选择该文件；使用 <code>--record 原ID</code> 可导出原始记录详情。</p>
        <code className="break-all font-mono text-sm">{COMMAND}</code>
        <div className="grid max-w-lg gap-2">
          <Label htmlFor="legacy-json-file">选择旧记录 JSON</Label>
          <Input id="legacy-json-file" type="file" accept=".json,application/json" disabled={busy} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void read(file);
          }} />
        </div>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {history && <>
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          <Archive aria-hidden="true" />
          <h2 className="m-0 text-h2">{LEGACY_HISTORY_TABLES[history.table]}</h2>
          <Badge variant="outline">旧版 · 只读</Badge>
          <span className="text-sm text-ink-2">本页 {history.records.length} 条 · 共 {history.total} 条
            {history.offset !== null ? ' · 起始偏移 ' + history.offset : ' · 原记录详情'}</span>
        </div>
        <p className="m-0 break-all font-mono text-sm text-ink-2">原库 SHA-256：{history.database_sha256}</p>
        {history.records.length === 0 ? <p className="m-0 text-sm">这一页没有旧记录。</p> : history.records.map(record => {
          const raw = JSON.stringify(record, null, 2);
          const meta = [record.status, record.workspace, record.created].filter(x => typeof x === 'string').join(' · ');
          return <Disclosure key={record.id} title={record.id} aside={meta || undefined}>
            <div className="space-y-2 px-4 pb-4">
              <pre className="m-0 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md bg-subtle p-3 font-mono text-sm">{raw.slice(0, DISPLAY_LIMIT)}</pre>
              {raw.length > DISPLAY_LIMIT && <p className="m-0 text-sm text-ink-2">详细内容已截断显示；完整值仍在原 JSON 文件。</p>}
            </div>
          </Disclosure>;
        })}
      </>}
    </Panel>
  </section>;
}
