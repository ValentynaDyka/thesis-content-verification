import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { csvLine, numberCell, resultCell } from "./csv.js";
import type { CheckRecord, MaterialRunRecord } from "./types.js";
import type { DecisionRow } from "./decisions.js";
import type { MethodMetrics } from "./evaluate.js";

export function formatRunStamp(date: Date): string {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}${part(date.getSeconds())}`;
}

export function createRunDirectory(resultsDir: string, date: Date, dryRun: boolean): { id: string; dir: string } {
  mkdirSync(resultsDir, { recursive: true });
  const suffix = dryRun ? "-dry" : "";
  const base = `run-${formatRunStamp(date)}${suffix}`;
  let id = base;
  let n = 2;
  while (existsSync(path.join(resultsDir, id))) {
    id = `${base}-${n}`;
    n += 1;
  }
  const dir = path.join(resultsDir, id);
  mkdirSync(dir);
  return { id, dir };
}

export function writeJsonAtomic(filePath: string, value: unknown): void {
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tmp, filePath);
}

export function appendJsonl(filePath: string, value: unknown): void {
  appendFileSync(filePath, `${JSON.stringify(value)}\n`, "utf8");
}

export function writeChecksCsv(filePath: string, checks: readonly CheckRecord[]): void {
  const header = [
    "material_id",
    "requirement_id",
    "result",
    "evidence",
    "checker",
    "method",
    "modality",
    "rule",
    "reused",
    "reused_from_run",
    "latency_ms",
    "action_id",
    "api_response_id",
    "requested_model",
    "response_model",
    "error",
    "prompt_version",
  ];
  const lines = [csvLine(header)];
  for (const check of checks) {
    lines.push(
      csvLine([
        check.material_id,
        check.requirement_id,
        resultCell(check.result),
        check.evidence,
        check.checker,
        check.method,
        check.modality,
        check.rule ?? "",
        check.reused ? "true" : "false",
        check.reused_from_run ?? "",
        numberCell(check.latency_ms),
        check.action_id,
        check.api_response_id ?? "",
        check.requested_model ?? "",
        check.response_model ?? "",
        check.error ?? "",
        check.prompt_version,
      ]),
    );
  }
  writeTextAtomic(filePath, `${lines.join("\n")}\n`);
}

export function writeDecisionsCsv(filePath: string, rows: readonly DecisionRow[]): void {
  const header = [
    "method",
    "material_id",
    "decision",
    "warnings_json",
    "mandatory_violation_ids",
    "mandatory_uncertain_ids",
    "no_mandatory_requirements",
    "procedure_ms",
    "elapsed_ms",
  ];
  const lines = [csvLine(header)];
  for (const row of rows) {
    lines.push(
      csvLine([
        row.method,
        row.material_id,
        row.decision,
        JSON.stringify(row.warnings),
        row.mandatory_violation_ids.join("|"),
        row.mandatory_uncertain_ids.join("|"),
        row.no_mandatory_requirements ? "true" : "false",
        numberCell(row.procedure_ms),
        numberCell(row.elapsed_ms),
      ]),
    );
  }
  writeTextAtomic(filePath, `${lines.join("\n")}\n`);
}

export function writeSummaryCsv(filePath: string, metrics: readonly MethodMetrics[]): void {
  const header = [
    "method",
    "tp",
    "fp",
    "fn",
    "tn",
    "precision",
    "recall",
    "f1",
    "far",
    "review_rate",
    "undefined_rate",
    "mean_material_check_ms",
    "api_requests",
    "reused_requests",
    "input_tokens",
    "output_tokens",
    "total_tokens",
  ];
  const lines = [csvLine(header)];
  for (const item of metrics) {
    lines.push(
      csvLine([
        item.method,
        String(item.confusion.tp),
        String(item.confusion.fp),
        String(item.confusion.fn),
        String(item.confusion.tn),
        numberCell(item.precision.value),
        numberCell(item.recall.value),
        numberCell(item.f1.value),
        numberCell(item.far.value),
        numberCell(item.review_rate.value),
        numberCell(item.undefined_rate.value),
        numberCell(item.mean_material_check_ms.value),
        String(item.api_requests),
        String(item.reused_requests),
        numberCell(item.input_tokens),
        numberCell(item.output_tokens),
        numberCell(item.total_tokens),
      ]),
    );
  }
  writeTextAtomic(filePath, `${lines.join("\n")}\n`);
}

export function writeMaterialRuns(filePath: string, runs: readonly MaterialRunRecord[]): void {
  writeTextAtomic(filePath, runs.map((run) => JSON.stringify(run)).join("\n") + (runs.length > 0 ? "\n" : ""));
}

function writeTextAtomic(filePath: string, content: string): void {
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, filePath);
}

export function readJsonl(filePath: string): unknown[] {
  const raw = readFileSync(filePath, "utf8");
  const rows: unknown[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    rows.push(JSON.parse(line) as unknown);
  }
  return rows;
}
