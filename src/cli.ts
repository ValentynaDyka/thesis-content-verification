import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod/v4";
import { loadDataset, selectMaterialIds } from "./dataset.js";
import { buildDecisionRows } from "./decisions.js";
import { loadEnvFile, optionalInteger, optionalNumber } from "./env.js";
import { evaluateMethods, metricsDocument } from "./evaluate.js";
import { loadGroundTruth } from "./groundTruth.js";
import { sha256File } from "./hash.js";
import { readJsonl, writeDecisionsCsv, writeJsonAtomic, writeSummaryCsv } from "./persist.js";
import { runExperiment } from "./run.js";
import type { ImageDetail } from "./openaiClient.js";
import { METHODS, PHASES, SELECTOR_MODES, type MethodId, type Phase, type SelectorMode } from "./types.js";

const HELP = `Локальний експеримент контролю контенту. Програма не змінює тестові дані й не читає еталон під час перевірки.

Приклади:
  npx tsx src/cli.ts --dry-run
  npx tsx src/cli.ts --dry-run --selector universal
  npx tsx src/cli.ts --material M001 --method A
  npx tsx src/cli.ts --full --phase pilot
  npx tsx src/cli.ts --full --phase experiment
  npx tsx src/cli.ts --evaluate-only --run-dir results/run-YYYYMMDD-HHMMSS

Параметри:
  --dry-run                 План дій без API-запитів і без вигаданих висновків
  --full                    Усі матеріали з materials.json
  --material <id[,id]>      Лише названі матеріали
  --method <A|B|C>          Один або кілька методів; за замовчуванням A,B,C
  --phase <pilot|experiment>  Мітка запуску; за замовчуванням pilot
  --selector <legacy|universal>  Маршрутизація методу C; за замовчуванням legacy. legacy відтворює пілотну таблицю
  --max-requests <n>        Межа нових API-запитів у цьому запуску
  --no-reuse                Не використовувати успішні відповіді попередніх запусків
  --fail-fast               Не робити наступні API-запити після транспортної помилки
  --evaluate-only           Лише обчислити метрики вже збереженого запуску
  --run-dir <path>          Каталог запуску для --evaluate-only
  --data-dir <path>         Каталог з materials.json; за замовчуванням поточний
  --results-dir <path>      Каталог результатів; за замовчуванням <data-dir>/results
  --cache-file <path>       Файл кешу успішних відповідей
  --help                    Ця довідка

Код завершення: 0 — запуск виконано без операційних збоїв; 2 — частина перевірок не виконана або відповідь відхилено; 1 — помилка конфігурації або даних.
`;

type CliArgs = {
  help: boolean;
  dryRun: boolean;
  full: boolean;
  evaluateOnly: boolean;
  runDir?: string;
  materials?: string[];
  methods?: MethodId[];
  phase: Phase;
  selector: SelectorMode;
  maxRequests?: number;
  reuse: boolean;
  failFast: boolean;
  dataDir: string;
  resultsDir?: string;
  cacheFile?: string;
};

async function main(): Promise<number> {
  loadEnvFile(path.resolve(".env"));
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  if (args.evaluateOnly) {
    if (args.runDir === undefined) {
      throw new Error("Для --evaluate-only потрібен --run-dir.");
    }
    evaluateExisting(args.dataDir, args.runDir);
    return 0;
  }
  if (args.full && args.materials !== undefined) {
    throw new Error("Одночасно задано --full і --material. Оберіть один спосіб відбору.");
  }
  if (args.materials !== undefined && args.materials.length === 0) {
    throw new Error("Параметр --material не містить ідентифікаторів.");
  }
  if (!args.dryRun && !args.full && args.materials === undefined) {
    throw new Error("Реальний запуск потребує --full або --material. Для плану без API використайте --dry-run.");
  }

  const dataset = loadDataset(args.dataDir);
  const materialIds = selectMaterialIds(dataset, args.materials ?? "all");
  const methods = args.methods ?? [...METHODS];
  const imageDetail = readImageDetail();
  const temperature = optionalNumber("OPENAI_TEMPERATURE");
  const timeoutMs = positiveInteger("OPENAI_TIMEOUT_MS", 120_000);
  const maxAttempts = positiveInteger("OPENAI_MAX_RETRIES", 3);
  const model = blankToNull(process.env.OPENAI_MODEL);
  const apiKey = blankToNull(process.env.OPENAI_API_KEY);
  if (!args.dryRun && (model === null || apiKey === null)) {
    throw new Error("Перед реальним запуском задайте OPENAI_API_KEY і OPENAI_MODEL у .env або в середовищі.");
  }

  const resultsDir = args.resultsDir ?? path.join(args.dataDir, "results");
  const outcome = await runExperiment(dataset, {
    dataDir: args.dataDir,
    resultsDir,
    cacheFile: args.cacheFile ?? path.join(resultsDir, "cache", "successes.jsonl"),
    dryRun: args.dryRun,
    methods,
    materialIds,
    phase: args.phase,
    selectorMode: args.selector,
    reuse: args.reuse,
    failFast: args.failFast,
    maxRequests: args.maxRequests,
    model,
    apiKey,
    temperature,
    timeoutMs,
    maxAttempts,
    imageDetail,
  });
  if (outcome.dryRun) {
    return 0;
  }

  const groundTruth = loadGroundTruth(args.dataDir);
  const metrics = evaluateMethods({
    dataset,
    groundTruth,
    checks: outcome.checks,
    materialRuns: outcome.materialRuns,
    liveUsage: outcome.liveUsage,
    methods,
    materialIds,
  });
  writeEvaluation(outcome.runDir, args.dataDir, metrics);
  writeDecisionsCsv(path.join(outcome.runDir, "decisions.csv"), buildDecisionRows(dataset, outcome.checks, outcome.materialRuns));
  console.log(`Метрики записано в ${outcome.runDir}`);
  console.log("Цифри описують лише цей запуск і не є висновком про перевагу методу.");
  return outcome.hadBlockingIssues || outcome.stoppedByLimit ? 2 : 0;
}

function evaluateExisting(dataDir: string, runDir: string): void {
  const metadataPath = path.join(runDir, "metadata.json");
  const checksPath = path.join(runDir, "checks.jsonl");
  const runsPath = path.join(runDir, "material-runs.jsonl");
  const ledgerPath = path.join(runDir, "usage-ledger.jsonl");
  for (const filePath of [metadataPath, checksPath, runsPath, ledgerPath]) {
    if (!existsSync(filePath)) {
      throw new Error(`У каталозі запуску немає ${path.basename(filePath)}. Метрики не вигадано.`);
    }
  }
  const metadata = MetadataSchema.parse(JSON.parse(readText(metadataPath)) as unknown);
  if (metadata.dry_run) {
    throw new Error("Це каталог dry-run. У ньому немає відповідей моделі для оцінювання.");
  }
  const dataset = loadDataset(dataDir);
  const checks = readJsonl(checksPath).map((line, index) => parseLine(CheckSchema, line, index, "checks.jsonl"));
  const materialRuns = readJsonl(runsPath).map((line, index) => parseLine(MaterialRunSchema, line, index, "material-runs.jsonl"));
  const liveUsage = readJsonl(ledgerPath).map((line, index) => parseLine(UsageSchema, line, index, "usage-ledger.jsonl"));
  const groundTruth = loadGroundTruth(dataDir);
  const metrics = evaluateMethods({
    dataset,
    groundTruth,
    checks,
    materialRuns,
    liveUsage,
    methods: metadata.methods,
    materialIds: metadata.materials,
  });
  writeEvaluation(runDir, dataDir, metrics);
  writeDecisionsCsv(path.join(runDir, "decisions.csv"), buildDecisionRows(dataset, checks, materialRuns));
  console.log(`Метрики перераховано в ${runDir}`);
}

function writeEvaluation(runDir: string, dataDir: string, metrics: ReturnType<typeof evaluateMethods>): void {
  const document = {
    ...metricsDocument(metrics),
    ground_truth_sha256: sha256File(path.join(dataDir, "ground-truth.json")),
    evaluated_at: new Date().toISOString(),
  };
  writeJsonAtomic(path.join(runDir, "metrics.json"), document);
  writeSummaryCsv(path.join(runDir, "summary.csv"), metrics);
}

function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = {
    help: false,
    dryRun: false,
    full: false,
    evaluateOnly: false,
    phase: "pilot",
    selector: "legacy",
    reuse: true,
    failFast: false,
    dataDir: process.cwd(),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) {
      continue;
    }
    if (token === "--help" || token === "-h") {
      args.help = true;
      continue;
    }
    if (token === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    if (token === "--full") {
      args.full = true;
      continue;
    }
    if (token === "--no-reuse") {
      args.reuse = false;
      continue;
    }
    if (token === "--fail-fast") {
      args.failFast = true;
      continue;
    }
    if (token === "--evaluate-only") {
      args.evaluateOnly = true;
      continue;
    }
    const value = valueOf(argv, index, token);
    if (value.consumed) {
      index += 1;
    }
    if (value.name === "--material") {
      args.materials = [...(args.materials ?? []), ...splitList(value.value)];
      continue;
    }
    if (value.name === "--method") {
      args.methods = selectMethods([...(args.methods ?? []), ...splitList(value.value)]);
      continue;
    }
    if (value.name === "--phase") {
      if (!isPhase(value.value)) {
        throw new Error(`Невідома фаза «${value.value}». Допустимі: pilot, experiment.`);
      }
      args.phase = value.value;
      continue;
    }
    if (value.name === "--selector") {
      if (!isSelectorMode(value.value)) {
        throw new Error(`Невідомий селектор «${value.value}». Допустимі: legacy, universal.`);
      }
      args.selector = value.value;
      continue;
    }
    if (value.name === "--max-requests") {
      args.maxRequests = positiveFlag(value.value, "--max-requests");
      continue;
    }
    if (value.name === "--run-dir") {
      args.runDir = value.value;
      continue;
    }
    if (value.name === "--data-dir") {
      args.dataDir = path.resolve(value.value);
      continue;
    }
    if (value.name === "--results-dir") {
      args.resultsDir = path.resolve(value.value);
      continue;
    }
    if (value.name === "--cache-file") {
      args.cacheFile = path.resolve(value.value);
      continue;
    }
    throw new Error(`Невідомий параметр ${token}.`);
  }
  if (args.methods !== undefined) {
    args.methods = selectMethods(args.methods);
  }
  return args;
}

function valueOf(argv: readonly string[], index: number, token: string): { name: string; value: string; consumed: boolean } {
  const names = ["--material", "--method", "--phase", "--selector", "--max-requests", "--run-dir", "--data-dir", "--results-dir", "--cache-file"];
  const inline = names.find((name) => token.startsWith(`${name}=`));
  if (inline !== undefined) {
    return { name: inline, value: token.slice(inline.length + 1), consumed: false };
  }
  if (names.includes(token)) {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`Параметр ${token} потребує значення.`);
    }
    return { name: token, value: next, consumed: true };
  }
  return { name: "", value: "", consumed: false };
}

function splitList(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter((item) => item.length > 0);
}

function selectMethods(values: readonly string[]): MethodId[] {
  for (const value of values) {
    if (!isMethod(value)) {
      throw new Error(`Невідомий метод «${value}». Допустимі: A, B, C.`);
    }
  }
  const selected = new Set(values);
  return METHODS.filter((method) => selected.has(method));
}

function isSelectorMode(value: string): value is SelectorMode {
  return (SELECTOR_MODES as readonly string[]).includes(value);
}

function isMethod(value: string): value is MethodId {
  return (METHODS as readonly string[]).includes(value);
}

function isPhase(value: string): value is Phase {
  return (PHASES as readonly string[]).includes(value);
}

function positiveFlag(value: string, name: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${name} має бути цілим числом від 1.`);
  }
  return parsed;
}

function positiveInteger(name: string, fallback: number): number {
  const value = optionalInteger(name, fallback);
  if (value < 1) {
    throw new Error(`${name} має бути цілим числом від 1.`);
  }
  return value;
}

function blankToNull(value: string | undefined): string | null {
  if (value === undefined || value.trim() === "") {
    return null;
  }
  return value.trim();
}

function readImageDetail(): ImageDetail {
  const value = process.env.OPENAI_IMAGE_DETAIL?.trim() || "auto";
  if (value === "auto" || value === "low" || value === "high") {
    return value;
  }
  throw new Error("OPENAI_IMAGE_DETAIL має бути auto, low або high.");
}

const CheckSchema = z.object({
  material_id: z.string(),
  requirement_id: z.string(),
  result: z.union([z.literal(0), z.literal(1), z.null()]),
  evidence: z.string(),
  checker: z.enum(["llm", "code", "invalid_response", "api_error", "not_run"]),
  method: z.enum(["A", "B", "C"]),
  modality: z.string(),
  rule: z.string().nullable(),
  reused: z.boolean(),
  reused_from_run: z.string().nullable(),
  latency_ms: z.number().nullable(),
  action_id: z.string(),
  api_response_id: z.string().nullable(),
  requested_model: z.string().nullable(),
  response_model: z.string().nullable(),
  error: z.string().nullable(),
  prompt_version: z.string(),
});

const MaterialRunSchema = z.object({
  method: z.enum(["A", "B", "C"]),
  material_id: z.string(),
  procedure_ms: z.number().nullable(),
  elapsed_ms: z.number(),
  live_api_requests: z.number(),
  reused_api_requests: z.number(),
  code_checks: z.number(),
});

const UsageSchema = z.object({
  method: z.enum(["A", "B", "C"]),
  input_tokens: z.number().nullable(),
  output_tokens: z.number().nullable(),
  total_tokens: z.number().nullable(),
});

const MetadataSchema = z.object({
  dry_run: z.boolean(),
  materials: z.array(z.string()).min(1),
  methods: z.array(z.enum(["A", "B", "C"])).min(1),
  phase: z.enum(["pilot", "experiment"]),
});

function readText(filePath: string): string {
  return readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
}

function parseLine<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  value: unknown,
  index: number,
  fileName: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Рядок ${index + 1} файлу ${fileName} не відповідає схемі. Оцінювання зупинено.`);
  }
  return parsed.data;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
