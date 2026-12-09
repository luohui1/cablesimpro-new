/** Validation declarations and local evidence availability; neither is a test execution or engineering approval. */
export const VALIDATION_LEVELS = ['reference-benchmark', 'analytic-benchmark', 'interface-tested', 'unverified', 'unknown'] as const;
export type ValidationLevel = typeof VALIDATION_LEVELS[number];

export const VALIDATION_LEVEL_LABELS: Record<ValidationLevel, string> = {
  'reference-benchmark': '参考算例',
  'analytic-benchmark': '解析算例',
  'interface-tested': '接口测试',
  unverified: '未验证',
  unknown: '声明缺失或无效',
};

export interface ValidationEvidenceFile {
  reference: string;
  status: 'available' | 'missing' | 'ambiguous' | 'unsafe' | 'unreadable';
  /** Repository-relative path, only when the reference resolves to one regular file. */
  path?: string;
  sha256?: string;
  candidates?: string[];
}

export interface ValidationEvidenceReference {
  text: string;
  files: ValidationEvidenceFile[];
}

export interface ValidationEvidenceCapability {
  id: string;
  title: string;
  kind: string;
  method_version: string | null;
  description: string;
  limitations: string[];
  declared_level: ValidationLevel;
  references: ValidationEvidenceReference[];
  issues: string[];
}

export interface ValidationEvidencePlugin {
  id: string;
  name: string;
  version: string;
  manifest_path: string;
  current_manifest_sha256: string | null;
  declared_release_digest: string | null;
  seal_verification: 'not_performed';
  validation_note: string | null;
  capabilities: ValidationEvidenceCapability[];
  issues: string[];
}

export interface ValidationEvidenceIndex {
  schema: 'cablesim.validation-evidence/1';
  checked_at: string;
  execution: 'not_run';
  approval: 'not_assessed';
  counts: { plugins: number; capabilities: number; levels: Record<ValidationLevel, number> };
  plugins: ValidationEvidencePlugin[];
  issues: string[];
}
