import path from "node:path";
import { writeFileSync } from "node:fs";
import { AGGREGATION_VERSION, INPUT_POLICY, INTERPRETATION_LIMIT, promptVersionFor, selectorVersionFor } from "./constants.js";
import { prepareApiAction } from "./apiAction.js";
import { appendCache, loadCache } from "./cache.js";
import { acceptModelChecks } from "./contract.js";
import type { Dataset } from "./dataset.js";
import { toCheckerMaterial } from "./dataset.js";
import { buildDecisionRows } from "./decisions.js";
import { sha256File, sha256Text } from "./hash.js";
import { executeCodeRule } from "./programmatic.js";
import { buildPlan } from "./plan.js";
import { instructionsFor } from "./prompts.js";
import {
  appendJsonl,
  createRunDirectory,
  writeChecksCsv,
  writeDecisionsCsv,
  writeJsonAtomic,
  writeMaterialRuns,
} from "./persist.js";
import { createClient, requestStructured } from "./openaiClient.js";
import type { ImageDetail } from "./openaiClient.js";
import type { CheckRecord, CheckResult, CheckerKind, LiveUsage, MaterialRunRecord, MethodId, Phase, PlannedAction, SelectorMode } from "./types.js";

export type RunConfig = {
  dataDir: string;
  resultsDir: string;
  cacheFile: string;
  dryRun: boolean;
  methods: MethodId[];
  materialIds: string[];
  phase: Phase;
  reuse: boolean;
  failFast: boolean;
  maxRequests: number | undefined;
  model: string | null;
  apiKey: string | null;
  temperature: number | undefined;
  timeoutMs: number;
  maxAttempts: number;
  imageDetail: ImageDetail;
  selectorMode?: SelectorMode;
};

export type RunOutcome = {
  runDir: string;
  runId: string;
  dryRun: boolean;
  checks: CheckRecord[];
  materialRuns: MaterialRunRecord[];
  liveUsage: LiveUsage[];
  hadBlockingIssues: boolean;
  stoppedByLimit: boolean;
};

const CODE_RULES = [
  "r01_structured",
  "r04_image_origin",
  "r05_logo_origin",
  "r08_forbidden_substring",
  "insufficient_input",
  "forbidden_substring",
  "max_text_length",
  "compare_attribute",
  "compare_metadata",
] as const;

type CodeRule = (typeof CODE_RULES)[number];

export async function runExperiment(dataset: Dataset, config: RunConfig): Promise<RunOutcome> {
  if (!config.dryRun && (config.model === null || config.apiKey === null || config.model.trim() === "")) {
    throw new Error("Для реального запуску потрібні непорожні OPENAI_API_KEY і OPENAI_MODEL.");
  }

  const selectorMode = config.selectorMode ?? "legacy";
  const promptVersion = promptVersionFor(selectorMode);
  const plan = buildPlan(dataset, config.methods, config.materialIds, { selector: selectorMode });
  const created = createRunDirectory(config.resultsDir, new Date(), config.dryRun);
  const cache = loadCache(config.cacheFile);
  const metadata = baseMetadata(dataset, config, created.id);
  writeJsonAtomic(path.join(created.dir, "metadata.json"), metadata);
  console.log(`Каталог запуску: ${created.dir}`);
  console.log(
    config.phase === "pilot"
      ? "Фаза pilot: це налагоджувальний запуск. Він не підтверджує перевагу методу."
      : "Фаза experiment: вимоги, еталон і текст промптів мають бути заморожені. Програма їх не змінює.",
  );

  if (config.dryRun) {
    const annotated = annotateDryRun(dataset, config, plan, cache.get.bind(cache));
    writeJsonAtomic(path.join(created.dir, "plan.json"), {
      dry_run: true,
      note: "Dry-run показує план дій і не містить висновків моделі.",
      cache_lines_skipped: cache.skippedLines,
      ...annotated.summary,
      actions: annotated.actions,
    });
    writeJsonAtomic(path.join(created.dir, "metadata.json"), {
      ...metadata,
      status: "dry_run",
      finished_at: new Date().toISOString(),
      cache_lines_skipped: cache.skippedLines,
    });
    printDryRun(annotated.actions, annotated.summary);
    return {
      runDir: created.dir,
      runId: created.id,
      dryRun: true,
      checks: [],
      materialRuns: [],
      liveUsage: [],
      hadBlockingIssues: false,
      stoppedByLimit: false,
    };
  }

  const model = config.model;
  const apiKey = config.apiKey;
  if (model === null || apiKey === null) {
    throw new Error("Внутрішня помилка: ключ або модель не задані.");
  }
  const client = createClient(apiKey, config.timeoutMs);
  const checks: CheckRecord[] = [];
  const materialRuns: MaterialRunRecord[] = [];
  const liveUsage: LiveUsage[] = [];
  let liveCount = 0;
  let stopApi = false;
  let stoppedByLimit = false;
  const responseModels = new Set<string>();

  writeJsonAtomic(path.join(created.dir, "plan.json"), {
    dry_run: false,
    note: "План зафіксовано до викликів. Результати записуються окремо і не вигадуються заздалегідь.",
    actions: plan,
  });
  writeChecksCsv(path.join(created.dir, "checks.csv"), []);
  writeFileSync(path.join(created.dir, "checks.jsonl"), "");
  writeFileSync(path.join(created.dir, "raw-responses.jsonl"), "");
  writeFileSync(path.join(created.dir, "usage-ledger.jsonl"), "");

  for (const group of groupActions(plan)) {
    const wallStart = Date.now();
    let procedure = 0;
    let procedureComplete = true;
    let live = 0;
    let reused = 0;
    let codeChecks = 0;

    for (const action of group.actions) {
      if (action.execution === "code") {
        const produced = runCode(dataset, action, promptVersion);
        codeChecks += produced.checks.length;
        procedure += produced.latencyMs;
        checks.push(...produced.checks);
        for (const check of produced.checks) {
          appendJsonl(path.join(created.dir, "checks.jsonl"), check);
        }
        appendJsonl(path.join(created.dir, "raw-responses.jsonl"), {
          at: new Date().toISOString(),
          kind: "code",
          action_id: action.action_id,
          method: action.method,
          material_id: action.material_id,
          requirement_ids: action.requirement_ids,
          rule: action.rule,
          latency_ms: produced.latencyMs,
          results: produced.checks.map((check) => ({
            requirement_id: check.requirement_id,
            result: check.result,
            evidence: check.evidence,
          })),
        });
        continue;
      }

      const blocked = apiBlockedReason(config, stopApi, liveCount);
      if (blocked !== null) {
        if (blocked.limit) {
          stoppedByLimit = true;
        }
        procedureComplete = false;
        const blockedChecks = notRunChecks(action, blocked.evidence, config.model, promptVersion);
        checks.push(...blockedChecks);
        for (const check of blockedChecks) {
          appendJsonl(path.join(created.dir, "checks.jsonl"), check);
        }
        appendJsonl(path.join(created.dir, "raw-responses.jsonl"), {
          at: new Date().toISOString(),
          kind: "not_run",
          action_id: action.action_id,
          method: action.method,
          material_id: action.material_id,
          requirement_ids: action.requirement_ids,
          error: blocked.evidence,
        });
        continue;
      }

      const prepared = prepareApiAction({
        dataset,
        action,
        phase: config.phase,
        requestedModel: model,
        temperature: config.temperature,
        imageDetail: config.imageDetail,
        selectorMode,
      });
      if (!prepared.ok) {
        procedureComplete = false;
        const blockedChecks = notRunChecks(action, `${prepared.message} Запит до моделі не надіслано. Відсутність порушення не припущена.`, model, promptVersion);
        checks.push(...blockedChecks);
        for (const check of blockedChecks) {
          appendJsonl(path.join(created.dir, "checks.jsonl"), check);
        }
        appendJsonl(path.join(created.dir, "raw-responses.jsonl"), {
          at: new Date().toISOString(),
          kind: "not_run",
          action_id: action.action_id,
          method: action.method,
          material_id: action.material_id,
          requirement_ids: action.requirement_ids,
          error: prepared.message,
        });
        continue;
      }

      const cached = config.reuse ? cache.get(prepared.cacheKey) : undefined;
      if (cached !== undefined) {
        reused += 1;
        procedure += cached.latency_ms;
        const reusedChecks = cached.items.map((item) =>
          makeCheck({
            action,
            requirementId: item.requirement_id,
            result: item.result,
            evidence: item.evidence,
            checker: "llm",
            reused: true,
            reusedFromRun: cached.source_run,
            latencyMs: cached.latency_ms,
            responseId: cached.response_id,
            requestedModel: model,
            responseModel: cached.response_model,
            error: null,
            promptVersion,
          }),
        );
        checks.push(...reusedChecks);
        for (const check of reusedChecks) {
          appendJsonl(path.join(created.dir, "checks.jsonl"), check);
        }
        appendJsonl(path.join(created.dir, "raw-responses.jsonl"), {
          at: new Date().toISOString(),
          kind: "reused",
          action_id: action.action_id,
          method: action.method,
          material_id: action.material_id,
          requirement_ids: action.requirement_ids,
          cache_key: prepared.cacheKey,
          source_run: cached.source_run,
          response_id: cached.response_id,
          latency_ms: cached.latency_ms,
          items: cached.items,
        });
        console.log(`[${action.method}] ${action.material_id} ${action.requirement_ids.join(",")} повторно використано з ${cached.source_run}`);
        continue;
      }

      liveCount += 1;
      live += 1;
      const call = await requestStructured({
        client,
        model,
        instructions: prepared.instructions,
        userText: prepared.userText,
        imageDataUrl: prepared.imageDataUrl,
        imageDetail: config.imageDetail,
        schema: prepared.schema,
        schemaName: prepared.schemaName,
        temperature: config.temperature,
        maxAttempts: config.maxAttempts,
        apiKey,
      });
      const usage = {
        method: action.method,
        action_id: action.action_id,
        material_id: action.material_id,
        input_tokens: call.ok ? call.usage.input_tokens : null,
        output_tokens: call.ok ? call.usage.output_tokens : null,
        total_tokens: call.ok ? call.usage.total_tokens : null,
      };
      liveUsage.push(usage);
      appendJsonl(path.join(created.dir, "usage-ledger.jsonl"), usage);

      if (!call.ok) {
        procedure += call.latencyMs;
        const errorChecks = action.requirement_ids.map((requirementId) =>
          makeCheck({
            action,
            requirementId,
            result: null,
            evidence: call.message,
            checker: "api_error",
            reused: false,
            reusedFromRun: null,
            latencyMs: call.latencyMs,
            responseId: null,
            requestedModel: model,
            responseModel: null,
            error: call.message,
            promptVersion,
          }),
        );
        checks.push(...errorChecks);
        for (const check of errorChecks) {
          appendJsonl(path.join(created.dir, "checks.jsonl"), check);
        }
        appendJsonl(path.join(created.dir, "raw-responses.jsonl"), {
          at: new Date().toISOString(),
          kind: "api_error",
          action_id: action.action_id,
          method: action.method,
          material_id: action.material_id,
          requirement_ids: action.requirement_ids,
          cache_key: prepared.cacheKey,
          attempts: call.attempts,
          latency_ms: call.latencyMs,
          http_status: call.httpStatus,
          error: call.message,
          user_text: prepared.userText,
          image_sha256: prepared.imageSha256,
        });
        console.log(`[${action.method}] ${action.material_id} помилка API`);
        if (config.failFast) {
          stopApi = true;
        }
        continue;
      }

      if (call.responseModel !== null) {
        responseModels.add(call.responseModel);
      }
      procedure += call.latencyMs;
      const accepted = acceptModelChecks(call.parsed, action.requirement_ids);
      appendJsonl(path.join(created.dir, "raw-responses.jsonl"), {
        at: new Date().toISOString(),
        kind: accepted.ok ? "api_success" : "invalid_response",
        action_id: action.action_id,
        method: action.method,
        material_id: action.material_id,
        requirement_ids: action.requirement_ids,
        cache_key: prepared.cacheKey,
        attempts: call.attempts,
        latency_ms: call.latencyMs,
        response_id: call.responseId,
        response_model: call.responseModel,
        status: call.status,
        output_text: call.outputText,
        usage: call.usage,
        raw_usage: call.rawUsage,
        parsed: call.parsed,
        contract_ok: accepted.ok,
        contract_error: accepted.ok ? null : accepted.reason,
        user_text: prepared.userText,
        image_sha256: prepared.imageSha256,
        instructions_sha256: sha256Text(prepared.instructions),
      });

      if (!accepted.ok) {
        const invalid = action.requirement_ids.map((requirementId) =>
          makeCheck({
            action,
            requirementId,
            result: null,
            evidence: accepted.reason,
            checker: "invalid_response",
            reused: false,
            reusedFromRun: null,
            latencyMs: call.latencyMs,
            responseId: call.responseId,
            requestedModel: model,
            responseModel: call.responseModel,
            error: accepted.reason,
            promptVersion,
          }),
        );
        checks.push(...invalid);
        for (const check of invalid) {
          appendJsonl(path.join(created.dir, "checks.jsonl"), check);
        }
        console.log(`[${action.method}] ${action.material_id} відповідь відхилено контрактом`);
        continue;
      }

      const validChecks = accepted.items.map((item) =>
        makeCheck({
          action,
          requirementId: item.requirement_id,
          result: item.result,
          evidence: item.evidence,
          checker: "llm",
          reused: false,
          reusedFromRun: null,
          latencyMs: call.latencyMs,
          responseId: call.responseId,
          requestedModel: model,
          responseModel: call.responseModel,
          error: null,
          promptVersion,
        }),
      );
      checks.push(...validChecks);
      for (const check of validChecks) {
        appendJsonl(path.join(created.dir, "checks.jsonl"), check);
        console.log(`[${action.method}] ${check.material_id} ${check.requirement_id} result=${check.result === null ? "null" : check.result} checker=llm`);
      }
      appendCache(config.cacheFile, {
        key: prepared.cacheKey,
        saved_at: new Date().toISOString(),
        source_run: created.id,
        phase: config.phase,
        method: action.method,
        material_id: action.material_id,
        requirement_ids: [...action.requirement_ids],
        requested_model: model,
        response_model: call.responseModel,
        response_id: call.responseId,
        prompt_version: promptVersion,
        selector_version: selectorVersionFor(selectorMode),
        latency_ms: call.latencyMs,
        usage: call.usage,
        items: accepted.items,
      });
    }

    materialRuns.push({
      method: group.method,
      material_id: group.materialId,
      procedure_ms: procedureComplete ? procedure : null,
      elapsed_ms: Date.now() - wallStart,
      live_api_requests: live,
      reused_api_requests: reused,
      code_checks: codeChecks,
    });
    writeChecksCsv(path.join(created.dir, "checks.csv"), checks);
    writeMaterialRuns(path.join(created.dir, "material-runs.jsonl"), materialRuns);
    writeDecisionsCsv(path.join(created.dir, "decisions.csv"), buildDecisionRows(dataset, checks, materialRuns));
  }

  const hadBlockingIssues = checks.some(
    (check) => check.checker === "api_error" || check.checker === "invalid_response" || check.checker === "not_run",
  );
  writeJsonAtomic(path.join(created.dir, "metadata.json"), {
    ...metadata,
    status: hadBlockingIssues ? "completed_with_errors" : "completed",
    finished_at: new Date().toISOString(),
    response_models: [...responseModels],
    live_api_requests: liveCount,
    cache_lines_skipped: cache.skippedLines,
    stopped_by_limit: stoppedByLimit,
  });

  return {
    runDir: created.dir,
    runId: created.id,
    dryRun: false,
    checks,
    materialRuns,
    liveUsage,
    hadBlockingIssues,
    stoppedByLimit,
  };
}

function runCode(dataset: Dataset, action: PlannedAction, promptVersion: string): { checks: CheckRecord[]; latencyMs: number } {
  const material = dataset.materials.find((item) => item.id === action.material_id);
  const requirementId = action.requirement_ids[0];
  const requirement = requirementId === undefined ? undefined : dataset.requirements.get(requirementId);
  if (material === undefined || requirement === undefined || !isCodeRule(action.rule)) {
    const evidence = "Програмну дію не виконано через внутрішню невідповідність плану. Результат не замінено успішною перевіркою.";
    const started = performance.now();
    const checks = action.requirement_ids.map((id) =>
      makeCheck({
        action,
        requirementId: id,
        result: null,
        evidence,
        checker: "not_run",
        reused: false,
        reusedFromRun: null,
        latencyMs: performance.now() - started,
        responseId: null,
        requestedModel: null,
        responseModel: null,
        error: evidence,
        promptVersion,
      }),
    );
    return { checks, latencyMs: checks[0]?.latency_ms ?? 0 };
  }
  const started = performance.now();
  const outcome = executeCodeRule(action.rule, toCheckerMaterial(material), requirement, action.insufficient_reason);
  const latencyMs = performance.now() - started;
  console.log(`[C] ${action.material_id} ${requirement.id} result=${outcome.result === null ? "null" : outcome.result} checker=code`);
  return {
    latencyMs,
    checks: [
      makeCheck({
        action,
        requirementId: requirement.id,
        result: outcome.result,
        evidence: outcome.evidence,
        checker: "code",
        reused: false,
        reusedFromRun: null,
        latencyMs,
        responseId: null,
        requestedModel: null,
        responseModel: null,
        error: null,
        promptVersion,
      }),
    ],
  };
}

function notRunChecks(action: PlannedAction, evidence: string, model: string | null, promptVersion: string): CheckRecord[] {
  return action.requirement_ids.map((requirementId) =>
    makeCheck({
      action,
      requirementId,
      result: null,
      evidence,
      checker: "not_run",
      reused: false,
      reusedFromRun: null,
      latencyMs: null,
      responseId: null,
      requestedModel: model,
      responseModel: null,
      error: evidence,
      promptVersion,
    }),
  );
}

function makeCheck(args: {
  action: PlannedAction;
  requirementId: string;
  result: CheckResult;
  evidence: string;
  checker: CheckerKind;
  reused: boolean;
  reusedFromRun: string | null;
  latencyMs: number | null;
  responseId: string | null;
  requestedModel: string | null;
  responseModel: string | null;
  error: string | null;
  promptVersion: string;
}): CheckRecord {
  return {
    material_id: args.action.material_id,
    requirement_id: args.requirementId,
    result: args.result,
    evidence: args.evidence,
    checker: args.checker,
    method: args.action.method,
    modality: args.action.modality,
    rule: args.action.rule,
    reused: args.reused,
    reused_from_run: args.reusedFromRun,
    latency_ms: args.latencyMs,
    action_id: args.action.action_id,
    api_response_id: args.responseId,
    requested_model: args.requestedModel,
    response_model: args.responseModel,
    error: args.error,
    prompt_version: args.promptVersion,
  };
}

function apiBlockedReason(
  config: RunConfig,
  stopApi: boolean,
  liveCount: number,
): { evidence: string; limit: boolean } | null {
  if (stopApi) {
    return {
      limit: false,
      evidence:
        "Перевірку не виконано: попередній API-запит завершився помилкою, і ввімкнено --fail-fast. Відсутність порушення не припущена.",
    };
  }
  if (config.maxRequests !== undefined && liveCount >= config.maxRequests) {
    return {
      limit: true,
      evidence:
        "Перевірку не виконано: досягнуто межі --max-requests до цього запиту. Це не є висновком про відсутність порушення.",
    };
  }
  return null;
}

function groupActions(actions: readonly PlannedAction[]): { method: MethodId; materialId: string; actions: PlannedAction[] }[] {
  const groups: { method: MethodId; materialId: string; actions: PlannedAction[] }[] = [];
  for (const action of actions) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.method === action.method && last.materialId === action.material_id) {
      last.actions.push(action);
    } else {
      groups.push({ method: action.method, materialId: action.material_id, actions: [action] });
    }
  }
  return groups;
}

function isCodeRule(rule: string): rule is CodeRule {
  return (CODE_RULES as readonly string[]).includes(rule);
}

function baseMetadata(dataset: Dataset, config: RunConfig, runId: string) {
  return {
    run_id: runId,
    started_at: new Date().toISOString(),
    finished_at: null,
    status: "running",
    phase: config.phase,
    dry_run: config.dryRun,
    interpretation_limit: INTERPRETATION_LIMIT,
    requested_model: config.model,
    response_models: [],
    prompt_version: promptVersionFor(config.selectorMode ?? "legacy"),
    selector_mode: config.selectorMode ?? "legacy",
    selector_version: selectorVersionFor(config.selectorMode ?? "legacy"),
    input_policy_version: INPUT_POLICY.version,
    input_policy: INPUT_POLICY,
    aggregation_version: AGGREGATION_VERSION,
    instructions_sha256: sha256Text(instructionsFor(config.selectorMode ?? "legacy")),
    api: {
      interface: "responses.parse",
      text_format: "json_schema",
      strict: true,
      store: false,
      temperature: config.temperature ?? null,
      image_detail: config.imageDetail,
      timeout_ms: config.timeoutMs,
      max_attempts: config.maxAttempts,
      independent_requests: true,
      previous_response_id: null,
      max_output_tokens: null,
    },
    methods: config.methods,
    materials: config.materialIds,
    reuse: config.reuse,
    reuse_scope: "Попередні успішні відповіді тієї самої фази, того самого методу й того самого тексту запиту. У межах одного запуску відповідь методу B не підставляється методу C.",
    fail_fast: config.failFast,
    max_requests: config.maxRequests ?? null,
    dataset: {
      data_dir: dataset.dataDir,
      materials_sha256: sha256File(dataset.materialsFile),
      requirements_sha256: sha256File(dataset.requirementsFile),
    },
    node: process.version,
  };
}

type DryAction = {
  action_id: string;
  method: MethodId;
  material_id: string;
  requirement_ids: string[];
  execution: "api" | "code";
  checker: "llm" | "code";
  modality: string;
  rule: string;
  cache: "hit" | "miss" | "not_applicable" | "model_unset";
  would_call_api: boolean;
  note: string | null;
};

function annotateDryRun(
  dataset: Dataset,
  config: RunConfig,
  plan: readonly PlannedAction[],
  getCache: (key: string) => { source_run: string } | undefined,
): { actions: DryAction[]; summary: { api_actions: number; cache_hits: number; new_api_requests: number; code_actions: number; blocked_actions: number } } {
  const actions: DryAction[] = [];
  let newApi = 0;
  let hits = 0;
  let codeActions = 0;
  let blocked = 0;
  for (const action of plan) {
    if (action.execution === "code") {
      codeActions += 1;
      actions.push({
        action_id: action.action_id,
        method: action.method,
        material_id: action.material_id,
        requirement_ids: [...action.requirement_ids],
        execution: "code",
        checker: "code",
        modality: action.modality,
        rule: action.rule,
        cache: "not_applicable",
        would_call_api: false,
        note: null,
      });
      continue;
    }
    if (config.model === null || config.model.trim() === "") {
      actions.push(dryApi(action, "model_unset", false, "OPENAI_MODEL не задано, тому збіг кешу не перевірявся."));
      continue;
    }
    const prepared = prepareApiAction({
      dataset,
      action,
      phase: config.phase,
      requestedModel: config.model,
      temperature: config.temperature,
      imageDetail: config.imageDetail,
      selectorMode: config.selectorMode ?? "legacy",
    });
    if (!prepared.ok) {
      blocked += 1;
      actions.push(dryApi(action, "not_applicable", false, prepared.message));
      continue;
    }
    const cached = config.reuse ? getCache(prepared.cacheKey) : undefined;
    if (cached !== undefined) {
      hits += 1;
      actions.push(dryApi(action, "hit", false, `Буде повторно використано ${cached.source_run}. Текст висновку в dry-run не виводиться.`));
      continue;
    }
    const limited = config.maxRequests !== undefined && newApi >= config.maxRequests;
    if (limited) {
      blocked += 1;
      actions.push(dryApi(action, "miss", false, "Не буде викликано: межа --max-requests."));
      continue;
    }
    newApi += 1;
    actions.push(dryApi(action, "miss", true, null));
  }
  return {
    actions,
    summary: {
      api_actions: plan.filter((action) => action.execution === "api").length,
      cache_hits: hits,
      new_api_requests: newApi,
      code_actions: codeActions,
      blocked_actions: blocked,
    },
  };
}

function dryApi(action: PlannedAction, cache: DryAction["cache"], wouldCall: boolean, note: string | null): DryAction {
  return {
    action_id: action.action_id,
    method: action.method,
    material_id: action.material_id,
    requirement_ids: [...action.requirement_ids],
    execution: "api",
    checker: "llm",
    modality: action.modality,
    rule: action.rule,
    cache,
    would_call_api: wouldCall,
    note,
  };
}

function printDryRun(actions: readonly DryAction[], summary: { api_actions: number; cache_hits: number; new_api_requests: number; code_actions: number; blocked_actions: number }): void {
  for (const action of actions) {
    console.log(
      `${action.method} ${action.material_id} ${action.execution} ${action.rule} [${action.requirement_ids.join(",")}] cache=${action.cache} api=${action.would_call_api ? "yes" : "no"}`,
    );
  }
  console.log(`API-дій у плані: ${summary.api_actions}`);
  console.log(`З них уже в кеші: ${summary.cache_hits}`);
  console.log(`Нових API-запитів, якщо виконати план: ${summary.new_api_requests}`);
  console.log(`Програмних дій: ${summary.code_actions}`);
  console.log(`Заблокованих дій: ${summary.blocked_actions}`);
  console.log("Dry-run не створює висновків моделі.");
  const unset = actions.filter((action) => action.cache === "model_unset").length;
  if (unset > 0) {
    console.log(`Дій без перевірки кешу, бо OPENAI_MODEL не задано: ${unset}. Це не означає, що нових запитів нуль.`);
  }
}
