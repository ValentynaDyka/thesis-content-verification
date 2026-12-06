import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod/v4";
import { acceptModelChecks } from "./contract.js";
import { canonicalJson, sha256Text } from "./hash.js";
import { ResultValueSchema } from "./modelSchema.js";
import type { MethodId, ModelItem, Phase, UsageFigures } from "./types.js";

const CacheItemSchema = z.object({
  requirement_id: z.string(),
  result: ResultValueSchema,
  evidence: z.string(),
});

const CacheEntrySchema = z.object({
  key: z.string(),
  saved_at: z.string(),
  source_run: z.string(),
  phase: z.enum(["pilot", "experiment"]),
  method: z.enum(["A", "B", "C"]),
  material_id: z.string(),
  requirement_ids: z.array(z.string()),
  requested_model: z.string(),
  response_model: z.string().nullable(),
  response_id: z.string().nullable(),
  prompt_version: z.string(),
  selector_version: z.string(),
  latency_ms: z.number(),
  usage: z.object({
    input_tokens: z.number().nullable(),
    output_tokens: z.number().nullable(),
    total_tokens: z.number().nullable(),
  }),
  items: z.array(CacheItemSchema),
});

export type CacheEntry = z.infer<typeof CacheEntrySchema>;

export type CacheLookup = {
  get(key: string): CacheEntry | undefined;
  skippedLines: number;
};

export function loadCache(filePath: string): CacheLookup {
  const map = new Map<string, CacheEntry>();
  let skippedLines = 0;
  if (!existsSync(filePath)) {
    return { get: (key) => map.get(key), skippedLines };
  }
  const raw = readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    try {
      const parsed = CacheEntrySchema.parse(JSON.parse(line) as unknown);
      const accepted = acceptModelChecks({ checks: parsed.items }, parsed.requirement_ids);
      if (!accepted.ok) {
        skippedLines += 1;
        continue;
      }
      map.set(parsed.key, parsed);
    } catch {
      skippedLines += 1;
    }
  }
  return { get: (key) => map.get(key), skippedLines };
}

export function appendCache(filePath: string, entry: CacheEntry): void {
  const directory = path.dirname(filePath);
  mkdirSync(directory, { recursive: true });
  appendFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
}

export function makeCacheKey(parts: {
  phase: Phase;
  method: MethodId;
  requestedModel: string;
  promptVersion: string;
  selectorVersion: string;
  inputPolicyVersion: string;
  temperature: number | null;
  imageDetail: string;
  instructions: string;
  userText: string;
  imageSha256: string | null;
  schemaName: string;
  requirementIds: readonly string[];
  selectorMode?: "universal";
}): string {
  return sha256Text(canonicalJson(parts));
}

export function usageFromUnknown(usage: unknown): UsageFigures {
  if (usage === null || typeof usage !== "object") {
    return { input_tokens: null, output_tokens: null, total_tokens: null };
  }
  const record = usage as Record<string, unknown>;
  return {
    input_tokens: finite(record.input_tokens),
    output_tokens: finite(record.output_tokens),
    total_tokens: finite(record.total_tokens),
  };
}

function finite(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

export function itemsMatchExpected(items: readonly ModelItem[], expectedIds: readonly string[]): boolean {
  return acceptModelChecks({ checks: items }, expectedIds).ok;
}
