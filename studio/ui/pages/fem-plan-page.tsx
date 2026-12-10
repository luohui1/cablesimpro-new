import { SavedFemPlan } from '@/compute/saved-fem-plan';

export function FemPlanPage() {
  return <main className="min-h-0 flex-1 overflow-auto bg-surface">
    <div className="mx-auto grid max-w-5xl gap-4 p-5 md:p-8">
      <header className="grid gap-2">
        <h1 className="m-0 text-2xl font-semibold">FEM 工况计划</h1>
        <p className="m-0 text-sm text-ink-2">从已保存的校核结果准备可追溯的二维热场工况。此页只生成计划，不求解，也不会提交超算。</p>
      </header>
      <SavedFemPlan />
    </div>
  </main>;
}
