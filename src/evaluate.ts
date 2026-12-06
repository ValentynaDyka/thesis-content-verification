import type { Dataset } from "./dataset.js";
import type { GroundTruth } from "./groundTruth.js";
import { INTERPRETATION_LIMIT, METRICS_VERSION } from "./constants.js";
import type { CheckRecord, DecisionName, LiveUsage, MaterialRunRecord, MethodId, Ratio } from "./types.js";
import { aggregateDecision } from "./aggregate.js";

export type Confusion = {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
};

export type MethodMetrics = {
  method: MethodId;
  evaluated_materials: string[];
  pairs: number;
  confusion: Confusion;
  precision: Ratio;
  recall: Ratio;
  f1: { value: number | null; explanation: string | null };
  far: Ratio;
  review_rate: Ratio;
  undefined_rate: Ratio;
  undefined_breakdown: Record<CheckRecord["checker"], number>;
  result_counts: { result_0: number; result_1: number; result_null: number };
  mean_material_check_ms: {
    value: number | null;
    unit: "ms";
    materials_with_time: number;
    materials_without_time: number;
    explanation: string | null;
  };
  mean_wall_clock_ms: {
    value: number | null;
    unit: "ms";
    material_count: number;
    explanation: string | null;
  };
  api_requests: number;
  reused_requests: number;
  requests_missing_usage: number;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  token_explanation: string | null;
  decision_agreement: Ratio;
  missing_output_pairs: string[];
  unmatched_output_pairs: string[];
  duplicate_output_pairs: string[];
};

export function evaluateMethods(args: {
  dataset: Dataset;
  groundTruth: GroundTruth;
  checks: readonly CheckRecord[];
  materialRuns: readonly MaterialRunRecord[];
  liveUsage: readonly LiveUsage[];
  methods: readonly MethodId[];
  materialIds: readonly string[];
}): MethodMetrics[] {
  return args.methods.map((method) =>
    evaluateMethod({
      dataset: args.dataset,
      groundTruth: args.groundTruth,
      checks: args.checks.filter((check) => check.method === method),
      materialRuns: args.materialRuns.filter((run) => run.method === method),
      liveUsage: args.liveUsage.filter((item) => item.method === method),
      method,
      materialIds: args.materialIds,
    }),
  );
}

function evaluateMethod(args: {
  dataset: Dataset;
  groundTruth: GroundTruth;
  checks: readonly CheckRecord[];
  materialRuns: readonly MaterialRunRecord[];
  liveUsage: readonly LiveUsage[];
  method: MethodId;
  materialIds: readonly string[];
}): MethodMetrics {
  const materialSet = new Set(args.materialIds);
  const output = new Map<string, CheckRecord>();
  const unmatched: string[] = [];
  const duplicateOutputPairs: string[] = [];
  for (const check of args.checks) {
    const key = pairKey(check.material_id, check.requirement_id);
    if (output.has(key)) {
      duplicateOutputPairs.push(key);
    }
    output.set(key, check);
  }

  const labels = new Map<string, { violation: 0 | 1; materialId: string; requirementId: string }>();
  const expectedDecisions = new Map<string, DecisionName>();
  for (const item of args.groundTruth.items) {
    if (!materialSet.has(item.material_id)) {
      continue;
    }
    expectedDecisions.set(item.material_id, item.expected_decision);
    for (const requirement of item.requirements) {
      labels.set(pairKey(item.material_id, requirement.requirement_id), {
        violation: requirement.violation,
        materialId: item.material_id,
        requirementId: requirement.requirement_id,
      });
    }
  }

  for (const check of args.checks) {
    const key = pairKey(check.material_id, check.requirement_id);
    if (!labels.has(key)) {
      unmatched.push(key);
    }
  }

  const confusion: Confusion = { tp: 0, fp: 0, fn: 0, tn: 0 };
  const missing: string[] = [];
  for (const [key, label] of labels) {
    const check = output.get(key);
    if (check === undefined) {
      missing.push(key);
    }
    const predictedPositive = check?.result === 1;
    const actualPositive = label.violation === 1;
    if (predictedPositive && actualPositive) {
      confusion.tp += 1;
    } else if (predictedPositive && !actualPositive) {
      confusion.fp += 1;
    } else if (!predictedPositive && actualPositive) {
      confusion.fn += 1;
    } else {
      confusion.tn += 1;
    }
  }

  const precision = ratio(confusion.tp, confusion.tp + confusion.fp, "Модель не дала жодного result=1, тому precision не визначено.");
  const recall = ratio(
    confusion.tp,
    confusion.tp + confusion.fn,
    "У зіставлених парах немає жодного еталонного порушення, тому recall не визначено.",
  );
  const f1 = f1Score(precision.value, recall.value);

  const far = falseApprovalRate(args);
  const review = reviewRate(args);
  const undefinedRate = undefinedShare(args.checks);
  const times = meanTimes(args.materialRuns);
  const tokens = sumUsage(args.liveUsage);
  const agreement = decisionAgreement(args, expectedDecisions);

  return {
    method: args.method,
    evaluated_materials: [...args.materialIds],
    pairs: labels.size,
    confusion,
    precision,
    recall,
    f1,
    far,
    review_rate: review,
    undefined_rate: undefinedRate.rate,
    undefined_breakdown: undefinedRate.breakdown,
    result_counts: countResults(args.checks),
    mean_material_check_ms: times.procedure,
    mean_wall_clock_ms: times.wall,
    api_requests: args.materialRuns.reduce((sum, run) => sum + run.live_api_requests, 0),
    reused_requests: args.materialRuns.reduce((sum, run) => sum + run.reused_api_requests, 0),
    requests_missing_usage: tokens.missing,
    input_tokens: tokens.input_tokens,
    output_tokens: tokens.output_tokens,
    total_tokens: tokens.total_tokens,
    token_explanation: tokens.explanation,
    decision_agreement: agreement,
    missing_output_pairs: missing,
    unmatched_output_pairs: unmatched,
    duplicate_output_pairs: duplicateOutputPairs,
  };
}

function falseApprovalRate(args: {
  dataset: Dataset;
  groundTruth: GroundTruth;
  checks: readonly CheckRecord[];
  materialIds: readonly string[];
  method: MethodId;
}): Ratio {
  let denominator = 0;
  let numerator = 0;
  for (const materialId of args.materialIds) {
    const material = args.dataset.materials.find((item) => item.id === materialId);
    const truth = args.groundTruth.items.find((item) => item.material_id === materialId);
    if (material === undefined || truth === undefined) {
      continue;
    }
    const hasMandatoryViolation = truth.requirements.some((item) => {
      const requirement = args.dataset.requirements.get(item.requirement_id);
      return requirement?.mandatory === true && item.violation === 1;
    });
    if (!hasMandatoryViolation) {
      continue;
    }
    denominator += 1;
    const decision = aggregateDecision(
      args.checks.filter((check) => check.material_id === materialId),
      material.requirements.filter((id) => args.dataset.requirements.get(id)?.mandatory === true),
    ).decision;
    if (decision === "APPROVE") {
      numerator += 1;
    }
  }
  return ratio(
    numerator,
    denominator,
    "У вибраних матеріалах немає жодного випадку з порушенням хоча б однієї обов'язкової вимоги, тому FAR не визначено.",
  );
}

function reviewRate(args: {
  dataset: Dataset;
  checks: readonly CheckRecord[];
  materialIds: readonly string[];
}): Ratio {
  let numerator = 0;
  for (const materialId of args.materialIds) {
    const material = args.dataset.materials.find((item) => item.id === materialId);
    if (material === undefined) {
      continue;
    }
    const decision = aggregateDecision(
      args.checks.filter((check) => check.material_id === materialId),
      material.requirements.filter((id) => args.dataset.requirements.get(id)?.mandatory === true),
    ).decision;
    if (decision === "REVIEW") {
      numerator += 1;
    }
  }
  return ratio(numerator, args.materialIds.length, "Немає матеріалів для обчислення частки REVIEW.");
}

function undefinedShare(checks: readonly CheckRecord[]): {
  rate: Ratio;
  breakdown: Record<CheckRecord["checker"], number>;
} {
  const breakdown: Record<CheckRecord["checker"], number> = {
    llm: 0,
    code: 0,
    invalid_response: 0,
    api_error: 0,
    not_run: 0,
  };
  let numerator = 0;
  for (const check of checks) {
    if (check.result === null) {
      numerator += 1;
      breakdown[check.checker] += 1;
    }
  }
  return {
    rate: ratio(numerator, checks.length, "Немає результатів перевірок, тому частка невизначених відповідей не визначена."),
    breakdown,
  };
}

function decisionAgreement(
  args: {
    dataset: Dataset;
    checks: readonly CheckRecord[];
    materialIds: readonly string[];
  },
  expected: Map<string, DecisionName>,
): Ratio {
  let denominator = 0;
  let numerator = 0;
  for (const materialId of args.materialIds) {
    const expectedDecision = expected.get(materialId);
    const material = args.dataset.materials.find((item) => item.id === materialId);
    if (expectedDecision === undefined || material === undefined) {
      continue;
    }
    denominator += 1;
    const actual = aggregateDecision(
      args.checks.filter((check) => check.material_id === materialId),
      material.requirements.filter((id) => args.dataset.requirements.get(id)?.mandatory === true),
    ).decision;
    if (actual === expectedDecision) {
      numerator += 1;
    }
  }
  return ratio(numerator, denominator, "Немає матеріалів з еталонним рішенням, тому збіг рішень не визначено.");
}

function meanTimes(runs: readonly MaterialRunRecord[]): {
  procedure: MethodMetrics["mean_material_check_ms"];
  wall: MethodMetrics["mean_wall_clock_ms"];
} {
  const withTime = runs.filter((run) => run.procedure_ms !== null);
  const procedure =
    withTime.length === 0
      ? {
          value: null,
          unit: "ms" as const,
          materials_with_time: 0,
          materials_without_time: runs.length,
          explanation:
            runs.length === 0
              ? "Немає матеріалів, тому середній час перевірки не визначено."
              : "Жоден матеріал не має повного часу процедури, тому середнє не обчислено.",
        }
      : {
          value: withTime.reduce((sum, run) => sum + (run.procedure_ms ?? 0), 0) / withTime.length,
          unit: "ms" as const,
          materials_with_time: withTime.length,
          materials_without_time: runs.length - withTime.length,
          explanation:
            runs.length === withTime.length
              ? null
              : `Середнє обчислено за ${withTime.length} матеріалами з ${runs.length}: решта не має повного часу процедури.`,
        };

  const wall =
    runs.length === 0
      ? {
          value: null,
          unit: "ms" as const,
          material_count: 0,
          explanation: "Немає матеріалів, тому середній час стіни годинника не визначено.",
        }
      : {
          value: runs.reduce((sum, run) => sum + run.elapsed_ms, 0) / runs.length,
          unit: "ms" as const,
          material_count: runs.length,
          explanation: null,
        };
  return { procedure, wall };
}

function sumUsage(items: readonly LiveUsage[]): {
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  missing: number;
  explanation: string | null;
} {
  if (items.length === 0) {
    return {
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      missing: 0,
      explanation: "Жодного live API-запиту. Токени повторно використаних відповідей сюди не входять.",
    };
  }
  let missing = 0;
  let input = 0;
  let output = 0;
  let total = 0;
  let any = false;
  for (const item of items) {
    if (item.input_tokens === null || item.output_tokens === null || item.total_tokens === null) {
      missing += 1;
      continue;
    }
    any = true;
    input += item.input_tokens;
    output += item.output_tokens;
    total += item.total_tokens;
  }
  if (!any) {
    return {
      input_tokens: null,
      output_tokens: null,
      total_tokens: null,
      missing,
      explanation: "API-відповіді не містять usage, тому суму токенів не вигадано.",
    };
  }
  return {
    input_tokens: input,
    output_tokens: output,
    total_tokens: total,
    missing,
    explanation: missing > 0 ? `Сума охоплює лише запити з usage. Запитів без usage: ${missing}.` : null,
  };
}

function countResults(checks: readonly CheckRecord[]): { result_0: number; result_1: number; result_null: number } {
  return {
    result_0: checks.filter((check) => check.result === 0).length,
    result_1: checks.filter((check) => check.result === 1).length,
    result_null: checks.filter((check) => check.result === null).length,
  };
}

function f1Score(precision: number | null, recall: number | null): { value: number | null; explanation: string | null } {
  if (precision === null || recall === null) {
    return {
      value: null,
      explanation: "F1 не визначено, бо precision або recall не визначено.",
    };
  }
  if (precision + recall === 0) {
    return {
      value: null,
      explanation: "Precision і recall дорівнюють 0, тому F1 не визначено.",
    };
  }
  return { value: (2 * precision * recall) / (precision + recall), explanation: null };
}

function ratio(numerator: number, denominator: number, emptyExplanation: string): Ratio {
  if (denominator === 0) {
    return { value: null, numerator, denominator, explanation: emptyExplanation };
  }
  return { value: numerator / denominator, numerator, denominator, explanation: null };
}

export function pairKey(materialId: string, requirementId: string): string {
  return `${materialId}:${requirementId}`;
}

export function metricsDocument(methods: readonly MethodMetrics[]): {
  metrics_version: string;
  interpretation_limit: string;
  positive_class: string;
  binary_rule: string;
  time_definition: string;
  methods: MethodMetrics[];
} {
  return {
    metrics_version: METRICS_VERSION,
    interpretation_limit: INTERPRETATION_LIMIT,
    positive_class: "Наявність порушення в еталоні (violation=1).",
    binary_rule:
      "Передбачення позитивного класу — лише result=1. result=0 і result=null не є виявленням порушення. result=null додатково входить до undefined_rate.",
    time_definition:
      "mean_material_check_ms є середнім procedure_ms. Це сума тривалостей дій методу для одного матеріалу: пакетний запит методу A рахується один раз. Повторно використана дія зберігає тривалість первинного виклику. Якщо частина дій матеріалу не виконувалась, procedure_ms цього матеріалу є null і він не входить у середнє. mean_wall_clock_ms є середнім часом цього процесу.",
    methods: [...methods],
  };
}
