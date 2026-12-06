export const METHODS = ["A", "B", "C"] as const;
export type MethodId = (typeof METHODS)[number];

export const PHASES = ["pilot", "experiment"] as const;
export type Phase = (typeof PHASES)[number];

/** legacy відтворює пілотну таблицю R01–R08. universal обирає спосіб за типом і check. */
export const SELECTOR_MODES = ["legacy", "universal"] as const;
export type SelectorMode = (typeof SELECTOR_MODES)[number];

export type CheckResult = 0 | 1 | null;

export type CheckerKind = "llm" | "code" | "invalid_response" | "api_error" | "not_run";

export type DecisionName = "APPROVE" | "REVIEW" | "REJECT";

export type CheckRecord = {
  material_id: string;
  requirement_id: string;
  result: CheckResult;
  evidence: string;
  checker: CheckerKind;
  method: MethodId;
  modality: string;
  rule: string | null;
  reused: boolean;
  reused_from_run: string | null;
  latency_ms: number | null;
  action_id: string;
  api_response_id: string | null;
  requested_model: string | null;
  response_model: string | null;
  error: string | null;
  prompt_version: string;
};

export type ModelItem = {
  requirement_id: string;
  result: CheckResult;
  evidence: string;
};

export type UsageFigures = {
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
};

export type LiveUsage = {
  method: MethodId;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
};

export type MaterialRunRecord = {
  method: MethodId;
  material_id: string;
  procedure_ms: number | null;
  elapsed_ms: number;
  live_api_requests: number;
  reused_api_requests: number;
  code_checks: number;
};

export type Route =
  | {
      kind: "llm";
      modality: "text" | "multimodal";
      rule:
        | "llm"
        | "r01_llm_fallback"
        | "r06_multimodal"
        | "r07_multimodal"
        | "semantic_llm"
        | "visual_llm"
        | "cross_modal_llm"
        | "information_llm";
      selector: "pilot_table" | "method_hint" | "universal";
    }
  | {
      kind: "code";
      rule:
        | "r01_structured"
        | "r04_image_origin"
        | "r05_logo_origin"
        | "r08_forbidden_substring"
        | "insufficient_input"
        | "forbidden_substring"
        | "max_text_length"
        | "compare_attribute"
        | "compare_metadata";
      modality: "metadata" | "text_rule" | "precondition";
      selector: "pilot_table" | "method_hint" | "universal";
      insufficient_reason: string | null;
    };

export type PlannedAction = {
  action_id: string;
  method: MethodId;
  material_id: string;
  requirement_ids: string[];
  modality: string;
  rule: string;
  execution: "api" | "code";
  checker: "llm" | "code";
  insufficient_reason: string | null;
};

export type Ratio = {
  value: number | null;
  numerator: number;
  denominator: number;
  explanation: string | null;
};
