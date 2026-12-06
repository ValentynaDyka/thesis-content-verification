import { aggregateDecision } from "./aggregate.js";
import type { Dataset } from "./dataset.js";
import type { CheckRecord, DecisionName, MaterialRunRecord, MethodId } from "./types.js";

export type DecisionRow = {
  method: MethodId;
  material_id: string;
  decision: DecisionName;
  warnings: { requirement_id: string; evidence: string }[];
  mandatory_violation_ids: string[];
  mandatory_uncertain_ids: string[];
  no_mandatory_requirements: boolean;
  procedure_ms: number | null;
  elapsed_ms: number | null;
};

export function buildDecisionRows(
  dataset: Dataset,
  checks: readonly CheckRecord[],
  materialRuns: readonly MaterialRunRecord[],
): DecisionRow[] {
  const rows: DecisionRow[] = [];
  for (const timing of materialRuns) {
    const material = dataset.materials.find((item) => item.id === timing.material_id);
    if (material === undefined) {
      continue;
    }
    const materialChecks = checks.filter(
      (check) => check.method === timing.method && check.material_id === timing.material_id,
    );
    const mandatoryIds = material.requirements.filter((id) => dataset.requirements.get(id)?.mandatory === true);
    const decision = aggregateDecision(materialChecks, mandatoryIds);
    rows.push({
      method: timing.method,
      material_id: timing.material_id,
      decision: decision.decision,
      warnings: decision.warnings,
      mandatory_violation_ids: decision.mandatory_violation_ids,
      mandatory_uncertain_ids: decision.mandatory_uncertain_ids,
      no_mandatory_requirements: decision.no_mandatory_requirements,
      procedure_ms: timing.procedure_ms,
      elapsed_ms: timing.elapsed_ms,
    });
  }
  return rows;
}
