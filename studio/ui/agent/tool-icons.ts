// Stable tool identities used by ChatStep. Labels, summaries and tool arguments do not select an icon.
export type ToolActionFamily = 'read' | 'compute' | 'visualize' | 'change' | 'deliver' | 'other';
type ToolAction = { icon: string; family: ToolActionFamily };

const TOOL_ACTIONS = new Map<string, readonly [string, ToolActionFamily]>([
  ['read', ['agent/step-read', 'read']],
  ['list_projects', ['object/folder', 'read']],
  ['get_project', ['object/study', 'read']],
  ['create_project', ['action/add', 'change']],
  ['rename_project', ['action/edit', 'change']],
  ['list_library', ['nav/library', 'read']],
  ['list_methods', ['resource/calc-scheme', 'read']],
  ['set_cable', ['action/replace', 'change']],
  ['set_installation', ['object/route', 'change']],
  ['set_conditions', ['object/conditions', 'change']],
  ['set_method', ['resource/calc-scheme', 'change']],
  ['preflight_rating', ['run/preflight', 'compute']],
  ['run_rating', ['calc/ampacity', 'compute']],
  ['run_sweep', ['calc/sweep', 'compute']],
  ['run_selection', ['calc/selection', 'compute']],
  ['list_runs', ['action/history', 'read']],
  ['get_run', ['result/snapshot', 'read']],
  ['compare_rating_runs', ['module/method-compare', 'visualize']],
  ['present_saved_run', ['result/curve', 'visualize']],
  ['list_project_deliveries', ['object/delivery', 'read']],
  ['export_report', ['result/report', 'deliver']],
  ['open_in_workbench', ['nav/workbench', 'visualize']],
  ['get_compute_job', ['run/run', 'read']],
  ['cancel_compute', ['run/stop', 'change']],
  ['list_documents', ['source/from-document', 'read']],
  ['list_cad_examples', ['tool/view-3d', 'read']],
  ['build_geometry', ['tool/view-3d', 'visualize']],
  ['export_specification', ['action/export', 'deliver']],
  ['list_series', ['nav/cable-type', 'read']],
  ['get_series', ['resource/cable-type', 'read']],
  ['get_spec', ['module/datasheet', 'read']],
  ['get_import_vocabulary', ['source/from-document', 'read']],
  ['read_designation', ['source/from-standard', 'read']],
  ['inspect_table', ['result/table', 'visualize']],
  ['load_public_sample', ['source/from-library', 'read']],
  ['preview_import', ['source/from-document', 'read']],
  ['import_series', ['action/import', 'change']],
  ['compute_series', ['calc/electrical-params', 'compute']],
  ['list_check_failures', ['module/standard-check', 'read']],
  ['revise_spec', ['action/edit', 'change']],
  ['create_series', ['action/add', 'change']],
  ['create_spec', ['action/add', 'change']],
  ['get_proposal', ['agent/proposal', 'read']],
  ['propose_structure', ['module/structure', 'change']],
  ['build_rating_table', ['module/rating-table', 'compute']],
  ['get_rating_tables', ['result/table', 'read']],
  ['correct_ampacity_gb50217', ['calc/cross-check', 'compute']],
  ['get_correction', ['result/evidence', 'read']],
  ['list_corrections', ['action/history', 'read']],
]);

const UNKNOWN_TOOL_ACTION: ToolAction = { icon: 'agent/step-run', family: 'other' };

/** Unknown tools (including old transcripts) use the neutral tool-step icon. */
export function toolAction(tool: string): ToolAction {
  const action = TOOL_ACTIONS.get(tool);
  return action ? { icon: action[0], family: action[1] } : UNKNOWN_TOOL_ACTION;
}

export function toolActionIcon(tool: string): string {
  return toolAction(tool).icon;
}
