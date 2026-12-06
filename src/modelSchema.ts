import { z } from "zod/v4";
import { RESULT_FIELD_DESCRIPTION } from "./prompts.js";

export const ResultValueSchema = z
  .union([z.literal(0), z.literal(1), z.null()])
  .describe(RESULT_FIELD_DESCRIPTION);

export function singleCheckSchema(requirementId: string) {
  return z.object({
    requirement_id: z.literal(requirementId),
    result: ResultValueSchema,
    evidence: z.string(),
  });
}

export function multiCheckSchema(requirementIds: readonly string[]) {
  const first = requirementIds[0];
  if (first === undefined) {
    throw new Error("Схема відповіді потребує принаймні одну вимогу.");
  }
  const tuple = [first, ...requirementIds.slice(1)] as [string, ...string[]];
  return z.object({
    checks: z.array(
      z.object({
        requirement_id: z.enum(tuple),
        result: ResultValueSchema,
        evidence: z.string(),
      }),
    ),
  });
}
