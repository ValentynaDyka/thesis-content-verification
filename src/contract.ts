import { z } from "zod/v4";
import { ResultValueSchema } from "./modelSchema.js";
import type { ModelItem } from "./types.js";

const ItemSchema = z.object({
  requirement_id: z.string(),
  result: ResultValueSchema,
  evidence: z.string(),
});

const ParsedSchema = z.union([
  ItemSchema,
  z.object({
    checks: z.array(ItemSchema),
  }),
]);

export function acceptModelChecks(
  parsed: unknown,
  expectedIds: readonly string[],
): { ok: true; items: ModelItem[] } | { ok: false; reason: string } {
  const shape = ParsedSchema.safeParse(parsed);
  if (!shape.success) {
    return {
      ok: false,
      reason: "Відповідь моделі не відповідає схемі результату перевірки.",
    };
  }

  const items = "checks" in shape.data ? shape.data.checks : [shape.data];
  const expected = [...expectedIds];
  const received = items.map((item) => item.requirement_id);
  const expectedSet = new Set(expected);
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const unknown: string[] = [];

  for (const id of received) {
    if (!expectedSet.has(id)) {
      unknown.push(id);
    }
    if (seen.has(id)) {
      duplicates.push(id);
    }
    seen.add(id);
  }

  const missing = expected.filter((id) => !seen.has(id));
  if (unknown.length > 0 || duplicates.length > 0 || missing.length > 0 || items.length !== expected.length) {
    return {
      ok: false,
      reason: [
        "Відповідь моделі відхилено цілком.",
        `Очікувались вимоги: ${expected.join(", ") || "немає"}.`,
        `Отримано: ${received.join(", ") || "порожній список"}.`,
        missing.length > 0 ? `Бракує: ${missing.join(", ")}.` : "",
        duplicates.length > 0 ? `Дублікати: ${[...new Set(duplicates)].join(", ")}.` : "",
        unknown.length > 0 ? `Зайві ідентифікатори: ${[...new Set(unknown)].join(", ")}.` : "",
        "Відхилену відповідь не перетворено на висновок про наявність або відсутність порушення.",
      ]
        .filter((part) => part.length > 0)
        .join(" "),
    };
  }

  const emptyEvidence = items.filter((item) => item.evidence.trim().length === 0).map((item) => item.requirement_id);
  if (emptyEvidence.length > 0) {
    return {
      ok: false,
      reason: `Відповідь моделі відхилено: порожнє пояснення для ${emptyEvidence.join(", ")}. Висновок без пояснення не зараховано.`,
    };
  }

  const byId = new Map(items.map((item) => [item.requirement_id, item]));
  return {
    ok: true,
    items: expected.map((id) => {
      const item = byId.get(id);
      if (item === undefined) {
        throw new Error(`Внутрішня помилка контракту для ${id}.`);
      }
      return {
        requirement_id: item.requirement_id,
        result: item.result,
        evidence: item.evidence.trim(),
      };
    }),
  };
}
