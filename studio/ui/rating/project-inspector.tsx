// The workbench inspector is one place for editable inputs, saved evidence, and the handoff to Agent.
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Icon } from '@/kit/icon';

const appearing = 'min-h-0 motion-safe:transition-opacity motion-safe:duration-std motion-safe:data-starting-style:opacity-0';

export type InspectorTab = 'result' | 'inputs' | 'agent';

export function ProjectInspector({ active, onChange, result, inputs, agent, changed, historical }: {
  active: InspectorTab; onChange: (tab: InspectorTab) => void;
  result: ReactNode; inputs: ReactNode; agent: ReactNode; changed: number; historical: boolean;
}) {
  return <aside id="project-inspector" aria-label="工程检查器" className="flex min-h-0 min-w-0 shrink-0 flex-col border-t border-line bg-surface 2xl:w-96 lg:w-88 lg:border-t-0 lg:border-l">
    <Tabs value={active} onValueChange={value => onChange(value as InspectorTab)} className="min-h-0 flex-1 gap-0">
      <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-line px-4 xl:px-5">
        <TabsList variant="line" className="h-11 min-w-0 gap-4 border-b-0" aria-label="工程侧栏">
          <TabsTrigger value="result"><Icon name="result/report" />结论</TabsTrigger>
          <TabsTrigger value="inputs">参数{changed > 0 && <Badge variant="attention" className="px-1" aria-label={`${changed} 项已改`}>{changed}</Badge>}</TabsTrigger>
          <TabsTrigger value="agent">Agent</TabsTrigger>
        </TabsList>
        {historical && <Badge variant="outline" className="shrink-0 text-attention-ink">历史运行</Badge>}
      </div>
      <TabsContent value="result" className={`flex data-hidden:hidden ${appearing}`}>{result}</TabsContent>
      <TabsContent value="inputs" className={`overflow-auto data-hidden:hidden ${appearing}`}>{inputs}</TabsContent>
      <TabsContent value="agent" className={`flex data-hidden:hidden ${appearing}`}>{agent}</TabsContent>
    </Tabs>
  </aside>;
}
