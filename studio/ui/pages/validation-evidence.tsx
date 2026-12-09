// This screen lets an engineer inspect a method's declared evidence and scope before relying on its output.
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CollapsibleTrigger } from '@/components/ui/collapsible';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Disclosure, DisclosurePanel, DisclosureRoot } from '@/kit/disclosure';
import { ChoiceSelect, FormNote } from '@/kit/workbench/form';
import { PageHeader, Panel } from '@/kit/workbench/page';
import { api } from '@/state/api';
import { VALIDATION_LEVEL_LABELS, VALIDATION_LEVELS } from '@shared/validation-evidence';
import type { ValidationEvidenceCapability, ValidationEvidenceFile, ValidationEvidencePlugin } from '@shared/validation-evidence';

const FILE_STATUS: Record<ValidationEvidenceFile['status'], string> = {
  available: '本机可读取', missing: '本机未提供', ambiguous: '引用有歧义', unsafe: '路径不可采用', unreadable: '无法读取',
};

function CapabilityEvidence({ capability }: { capability: ValidationEvidenceCapability }) {
  const references = capability.references;
  const files = references.flatMap(reference => reference.files);
  return <DisclosureRoot className="border-b border-line">
    <CollapsibleTrigger render={<Button variant="ghost" className="group h-auto min-h-11 w-full justify-start gap-2 rounded-none px-4 py-3 whitespace-normal" />}>
      <ChevronRight className="shrink-0 text-ink-2 transition-transform duration-std group-data-panel-open:rotate-90" />
      <span className="min-w-0 flex-1 text-left break-words">{capability.title}</span>
      <Badge variant="outline" className="shrink-0 self-start">{VALIDATION_LEVEL_LABELS[capability.declared_level]}</Badge>
    </CollapsibleTrigger>
    <DisclosurePanel>
    <div className="grid gap-4 px-4 pb-5 text-sm">
      {capability.description && <p className="m-0">{capability.description}</p>}
      <div className="flex flex-wrap items-center gap-2 text-ink-2">
        <span>方法版本：{capability.method_version ?? '未声明'}</span>
        <span>·</span><span>本页未执行测试</span>
      </div>
      {capability.issues.length > 0 && <Alert variant="destructive"><AlertDescription>{capability.issues.join(' ')}</AlertDescription></Alert>}
      <div className="grid gap-2">
        <h3 className="m-0 text-h3">适用限制</h3>
        {capability.limitations.length ? <ul className="m-0 list-disc space-y-2 pl-5">{capability.limitations.map((limit, index) => <li key={index}>{limit}</li>)}</ul>
          : <p className="m-0 text-ink-2">清单未列出限制；不据此推断适用于所有工况。</p>}
      </div>
      <div className="grid gap-2">
        <h3 className="m-0 text-h3">清单声明的对照依据</h3>
        {references.length ? <ul className="m-0 list-disc space-y-2 pl-5">{references.map((reference, index) => <li key={index} className="break-words">
          <span>{reference.text}</span>
          {reference.files.length > 0 && <span className="ml-2 text-ink-2">（{reference.files.every(file => file.status === 'available') ? '引用文件可读取' : '引用文件需核对'}）</span>}
        </li>)}</ul> : <p className="m-0 text-ink-2">未声明对照算例。</p>}
        {references.length > 0 && files.length === 0 && <p className="m-0 text-ink-2">这些条目是文字或出版物引用，没有可核对的本机文件路径。</p>}
      </div>
      {files.length > 0 && <Disclosure title="引用文件与来源摘要">
        <div className="grid gap-3 px-4 pb-4">
          <p className="m-0 text-ink-2">文件可读取只说明本机保留了该文件。发行包可能不含测试或受控夹具，文件缺失不改变插件原有的级别声明。</p>
          {files.map((file, index) => <div key={`${file.reference}/${index}`} className="grid gap-1 border-t border-line pt-3">
            <div className="flex flex-wrap items-start justify-between gap-2"><span className="break-all font-mono">{file.reference}</span><Badge variant="outline">{FILE_STATUS[file.status]}</Badge></div>
            {file.path && <span className="break-all text-ink-2">实际位置：{file.path}</span>}
            {file.sha256 && <span className="break-all font-mono text-ink-2">SHA-256：{file.sha256}</span>}
            {file.status === 'ambiguous' && <p className="m-0 text-ink-2">仓库和插件目录均有同名文件，无法确定声明指向哪一份。</p>}
            {file.candidates?.map(path => <span key={path} className="break-all font-mono text-ink-2">{path}</span>)}
          </div>)}
        </div>
      </Disclosure>}
    </div>
    </DisclosurePanel>
  </DisclosureRoot>;
}

function PluginIdentity({ plugin }: { plugin: ValidationEvidencePlugin }) {
  return <Disclosure title="插件来源与封签身份">
    <dl className="m-0 grid gap-2 px-4 pb-4 text-sm">
      <div><dt className="text-ink-2">插件</dt><dd className="m-0 break-all">{plugin.id} · {plugin.version}</dd></div>
      <div><dt className="text-ink-2">清单位置</dt><dd className="m-0 break-all font-mono">{plugin.manifest_path}</dd></div>
      <div><dt className="text-ink-2">当前清单文件 SHA-256</dt><dd className="m-0 break-all font-mono">{plugin.current_manifest_sha256 ?? '无法读取'}</dd></div>
      <div><dt className="text-ink-2">发布索引记录的封签摘要</dt><dd className="m-0 break-all font-mono">{plugin.declared_release_digest ?? '未声明'}</dd></div>
      <div><dt className="text-ink-2">检查范围</dt><dd className="m-0">本页未执行完整封签校验；清单文件摘要与发布封签摘要是不同的身份信息，不能直接比较。</dd></div>
    </dl>
  </Disclosure>;
}

export function ValidationEvidencePage() {
  const query = useQuery({ queryKey: ['validation-evidence'], queryFn: api.validationEvidence, staleTime: 60_000 });
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState('all');
  const needle = search.trim().toLowerCase();
  const plugins = (query.data?.plugins ?? []).map(plugin => ({ ...plugin, capabilities: plugin.capabilities.filter(capability =>
    (level === 'all' || capability.declared_level === level)
      && [plugin.name, plugin.id, capability.title, capability.id, ...capability.limitations, ...capability.references.map(reference => reference.text)]
        .join(' ').toLowerCase().includes(needle)) }))
    .filter(plugin => plugin.capabilities.length > 0 || (level === 'all' && !needle && plugin.issues.length > 0));
  const visible = plugins.reduce((sum, plugin) => sum + plugin.capabilities.length, 0);
  return <section className="flex min-h-0 flex-1 flex-col" aria-label="方法与验证依据">
    <PageHeader trail={[{ label: '工作台' }, { label: '计算方法' }]} title="方法与验证依据"
      actions={<Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw />刷新</Button>} />
    <Panel bodyClassName="space-y-5 p-6">
      <FormNote title="核对方法范围与对照依据">
        <span>这里汇总本机安装插件的验证声明与引用文件。级别来自插件清单，本页不运行测试、不判定工程审批；工作台可用的计算入口仍以当前任务为准。</span>
      </FormNote>
      {query.isPending ? <Skeleton className="h-24 w-full" /> : query.isError ? <Alert variant="destructive"><AlertDescription>无法读取验证依据。请确认本机插件文件完整后刷新。</AlertDescription></Alert> : <>
        <div className="flex flex-wrap items-center gap-3">
          <InputGroup className="w-full max-w-md">
            <InputGroupAddon><Search /></InputGroupAddon>
            <InputGroupInput aria-label="搜索方法与依据" placeholder="搜索方法、插件、工况或算例" value={search} onChange={event => setSearch(event.target.value)} />
          </InputGroup>
          <div className="w-56"><ChoiceSelect label="验证声明级别" value={level} onValueChange={setLevel} options={[
            { value: 'all', label: '全部验证声明' }, ...VALIDATION_LEVELS.map(value => ({ value, label: `${VALIDATION_LEVEL_LABELS[value]}（${query.data.counts.levels[value]}）` })),
          ]} /></div>
        </div>
        <p className="m-0 text-sm text-ink-2" aria-live="polite">{query.data.counts.plugins} 个插件，{query.data.counts.capabilities} 项能力声明；当前显示 {visible} 项。数量按能力计，不是验证算例数或通过率。</p>
        {query.data.issues.length > 0 && <Alert variant="destructive"><AlertDescription>{query.data.issues.join(' ')}</AlertDescription></Alert>}
        {plugins.length === 0 ? <Alert><AlertDescription>没有匹配的方法或依据。</AlertDescription></Alert> : plugins.map(plugin => <section key={plugin.id} className="border-t border-line pt-4" aria-label={plugin.name}>
          <div className="mb-3 flex flex-wrap items-center gap-2"><h2 className="m-0 text-h2">{plugin.name}</h2><Badge variant="outline">{plugin.version}</Badge></div>
          {plugin.issues.length > 0 && <Alert variant="destructive" className="mb-3"><AlertDescription>{plugin.issues.join(' ')}</AlertDescription></Alert>}
          {plugin.validation_note && <p className="m-0 mb-3 text-sm text-ink-2">{plugin.validation_note}</p>}
          {plugin.capabilities.map(capability => <CapabilityEvidence key={capability.id} capability={capability} />)}
          <PluginIdentity plugin={plugin} />
        </section>)}
      </>}
    </Panel>
  </section>;
}
