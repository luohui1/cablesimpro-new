// The second view of the same version: the solid the CAD plugin builds from the saved dimensions (CadQuery / OpenCASCADE),
// its STEP file, and what the model leaves out. Built on request; a missing input is a refusal, never a guessed shape.
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import type { ProductCad } from '@shared/cad';
import { compact } from '@shared/format';
import type { SpecView } from '@shared/types';
import { CadViewport, download } from '@/components/product-cad';
import { Button, buttonVariants } from '@/components/ui/button';
import { Icon } from '@/kit/icon';
import { CanvasFrame, CanvasLayer, CanvasTool, CanvasToolbar, CanvasToolbarSeparator } from '@/kit/workbench/canvas';
import { EmptyState } from '@/kit/workbench/premise';
import { ApiError, api } from '@/state/api';
import { queryClient } from '@/state/queries';

export function SolidView({ view, role, artifact }: { view: SpecView; role: string | null; artifact?: string }) {
  const [cutaway, setCutaway] = useState(true);
  const spec = view.spec.id;
  const version = view.version.number;
  const key = ['library', 'cad-product', spec, version, artifact ?? 'archive'] as const;
  const query = useQuery({
    queryKey: key, staleTime: Infinity, retry: false,
    queryFn: async () => {
      const record = await api.productCad(spec, version, artifact);
      if (record.spec !== spec || record.version !== version || record.content_sha256 !== view.version.content_sha256
          || (artifact && record.artifact_sha256 !== artifact)) throw new Error('CAD 工件与此规格版本不一致。');
      return record;
    },
  });
  const build = useMutation({
    mutationFn: async (request: { spec: string; version: number; content: string }) => {
      const data = await api.op<ProductCad>('library.geometry', { spec: request.spec, version: request.version });
      if (data.spec !== request.spec || data.version !== request.version || data.content_sha256 !== request.content) {
        throw new Error('CAD 工件与生成时的规格版本不一致。');
      }
      return data;
    },
    onSuccess: (data, request) => {
      queryClient.setQueryData(['library', 'cad-product', request.spec, request.version, 'archive'], data);
      queryClient.setQueryData(['library', 'cad-product', request.spec, request.version, data.artifact_sha256], data);
    },
  });
  const data = query.data;
  if (!data) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    const initial = !artifact && missing && !build.error;
    return <EmptyState className="bg-canvas" icon="tool/view-3d"
      title={build.isPending ? '正在生成三维实体' : query.isPending ? '正在读取 CAD 存档'
        : initial ? '尚未生成三维实体' : artifact ? '未能打开指定的 CAD 工件' : '仍未取得三维实体'}
      description={build.error?.message ?? (artifact && missing
        ? '这份固定工件不在本机存档，不会用另一次生成替代。'
        : initial ? (view.derivation.locked_reference ? '生成此参考样件的名义包络与 STEP。芯位和绕包不代表厂家图纸。' : '按本版保存的数据生成 CAD 与 STEP；缺参数时不会补画。') : query.error?.message ?? '')}
      action={!query.isPending && <div className="flex flex-wrap justify-center gap-2">
        {!artifact && missing && <Button disabled={build.isPending} onClick={() => build.mutate({ spec, version, content: view.version.content_sha256 })}>{build.isPending ? '正在建模…' : '生成三维实体'}</Button>}
        {!artifact && !build.isPending && <Link to="/agent" search={{ spec, version, cad: true }} className={buttonVariants({ variant: 'outline' })}>让 Agent 生成三维</Link>}
        {artifact && missing && <Link to="/library/$seriesId" params={{ seriesId: view.series.id }} search={{ spec, version, cad: true }} className={buttonVariants({ variant: 'outline' })}>打开此版三维页</Link>}
        {!missing && <Button variant="outline" onClick={() => void query.refetch()}>重新读取</Button>}
      </div>} />;
  }
  const name = `${view.series.designation}-${view.spec.key}-第${view.version.number}版`;
  return <CanvasFrame
    tools={<CanvasToolbar label="三维视图">
      <CanvasLayer icon="tool/section-cut" label="分层剖切（仅显示）" pressed={cutaway} onPressedChange={setCutaway} />
      <CanvasToolbarSeparator />
      <CanvasTool icon="action/export" label="下载 STEP 实体" onClick={() => download(data.model.step_text, `${name}.step`, 'application/step')} />
      <CanvasTool icon="result/evidence" label="建模来源（JSON）" onClick={() => download(JSON.stringify(data, null, 2), `${view.spec.key}-CAD来源.json`, 'application/json')} />
      <Link to="/agent" search={{ spec, version, cad: true }} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>带此版去 Agent</Link>
    </CanvasToolbar>}
    status={<>
      <span title="外径与模型显示长度">Ø {compact(data.model.outer_diameter_m * 1000)} mm · L {compact(data.model.length_m * 1000)} mm</span>
      <span>{cutaway ? '分层剖切 · 不改 STEP' : '完整实体 · 只读'}</span>
      <span title={data.model.geometry_approximation}>{view.derivation.locked_reference ? '名义包络 · CadQuery' : 'CadQuery / OpenCASCADE'}</span>
      {data.warnings.length > 0 && <span title={data.warnings.map(item => item.message).join('；')}><Icon name="status/warning" className="mr-1 inline" />建模提示 {data.warnings.length} 项</span>}
    </>}>
    <CadViewport navigation className="absolute inset-0" data={data} cutaway={cutaway} selected={role ?? ''} />
  </CanvasFrame>;
}
