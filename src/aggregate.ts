import { AGGREGATION_VERSION } from "./constants.js";
import type { CheckRecord, DecisionName } from "./types.js";

export { AGGREGATION_VERSION };

export type AggregateInput = {
  requirement_id: string;
  result: 0 | 1 | null;
  evidence: string;
};

export type AggregateDecision = {
  decision: DecisionName;
  warnings: { requirement_id: string; evidence: string }[];
  mandatory_violation_ids: string[];
  mandatory_uncertain_ids: string[];
  no_mandatory_requirements: boolean;
};

/**
 * Єдине правило для методів A, B і C.
 * REJECT має пріоритет над REVIEW.
 * Необов'язковий result=1 стає попередженням і не змінює рішення.
 * Необов'язковий result=null не переводить матеріал у REVIEW.
 */
export function aggregateDecision(
  checks: readonly AggregateInput[],
  mandatoryIds: readonly string[],
): AggregateDecision {
  const byId = new Map<string, AggregateInput>();
  for (const check of checks) {
    byId.set(check.requirement_id, check);
  }

  const mandatoryViolationIds: string[] = [];
  const mandatoryUncertainIds: string[] = [];
  for (const id of mandatoryIds) {
    const check = byId.get(id);
    if (check === undefined || check.result === null) {
      mandatoryUncertainIds.push(id);
      continue;
    }
    if (check.result === 1) {
      mandatoryViolationIds.push(id);
    }
  }

  const mandatorySet = new Set(mandatoryIds);
  const warnings = checks
    .filter((check) => !mandatorySet.has(check.requirement_id) && check.result === 1)
    .map((check) => ({ requirement_id: check.requirement_id, evidence: check.evidence }));

  let decision: DecisionName;
  if (mandatoryViolationIds.length > 0) {
    decision = "REJECT";
  } else if (mandatoryUncertainIds.length > 0) {
    decision = "REVIEW";
  } else {
    decision = "APPROVE";
  }

  return {
    decision,
    warnings,
    mandatory_violation_ids: mandatoryViolationIds,
    mandatory_uncertain_ids: mandatoryUncertainIds,
    no_mandatory_requirements: mandatoryIds.length === 0,
  };
}

export function checksForMaterial(checks: readonly CheckRecord[], method: CheckRecord["method"], materialId: string): CheckRecord[] {
  return checks.filter((check) => check.method === method && check.material_id === materialId);
}
