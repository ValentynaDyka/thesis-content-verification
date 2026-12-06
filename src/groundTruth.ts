import path from "node:path";
import { z } from "zod/v4";
import { readJsonFile } from "./dataset.js";

export const GroundTruthSchema = z
  .object({
    label_meanings: z.record(z.string(), z.string()),
    items: z.array(
      z
        .object({
          material_id: z.string().min(1),
          requirements: z.array(
            z
              .object({
                requirement_id: z.string().min(1),
                violation: z.union([z.literal(0), z.literal(1)]),
                evidence: z.string(),
              })
              .strict(),
          ),
          expected_decision: z.enum(["APPROVE", "REVIEW", "REJECT"]),
        })
        .strict(),
    ),
  })
  .strict();

export type GroundTruth = z.infer<typeof GroundTruthSchema>;

export function loadGroundTruth(dataDir: string): GroundTruth {
  return GroundTruthSchema.parse(readJsonFile(path.join(dataDir, "ground-truth.json")));
}
