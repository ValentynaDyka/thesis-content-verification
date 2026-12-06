import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod/v4";

const ContextSchema = z.record(z.string(), z.unknown());

export const CONFIGURED_OPERATIONS = [
  "forbidden_substring",
  "max_text_length",
  "compare_attribute",
  "compare_metadata",
] as const;

export const CheckConfigSchema = z
  .object({
    operation: z.enum(CONFIGURED_OPERATIONS).optional(),
    requires_context_fields: z.array(z.string().min(1)).min(1).optional(),
    actual_field: z.string().min(1).optional(),
    expected_field: z.string().min(1).optional(),
    allowed_field: z.string().min(1).optional(),
    value_field: z.string().min(1).optional(),
    forbidden_substring: z.string().optional(),
    max_length: z.number().optional(),
    expected_value: z.union([z.string(), z.number()]).optional(),
    allowed_value: z.string().optional(),
    requires_image: z.boolean().optional(),
  })
  .strict();

export type CheckConfig = z.infer<typeof CheckConfigSchema>;
export type ConfiguredOperation = (typeof CONFIGURED_OPERATIONS)[number];

export const MaterialSchema = z
  .object({
    id: z.string().min(1),
    category: z.string().min(1),
    title: z.string(),
    image: z.string().min(1).nullable(),
    text: z.string(),
    requirements: z.array(z.string().min(1)).min(1),
    context: ContextSchema,
    creation: z.string(),
  })
  .strict();

export const RequirementSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    mandatory: z.boolean(),
    statement: z.string().min(1),
    source: z.string().min(1),
    method_hint: z.string().min(1),
    machine_readable_reference: z.record(z.string(), z.unknown()).optional(),
    check: CheckConfigSchema.optional(),
  })
  .strict();

export type Material = z.infer<typeof MaterialSchema>;
export type Requirement = z.infer<typeof RequirementSchema>;

/** Поля матеріалу, які можна передавати перевіряючому. Без title і creation. */
export type CheckerMaterial = {
  id: string;
  category: string;
  text: string;
  image: string | null;
  context: Record<string, unknown>;
};

export type Dataset = {
  dataDir: string;
  materials: Material[];
  requirements: Map<string, Requirement>;
  materialsFile: string;
  requirementsFile: string;
};

export function loadDataset(dataDir: string): Dataset {
  const materialsFile = path.join(dataDir, "materials.json");
  const requirementsFile = path.join(dataDir, "requirements.json");
  const materials = z.array(MaterialSchema).parse(readJsonFile(materialsFile));
  const requirements = z.array(RequirementSchema).parse(readJsonFile(requirementsFile));

  const requirementMap = new Map<string, Requirement>();
  for (const requirement of requirements) {
    if (requirementMap.has(requirement.id)) {
      throw new Error(`Дубльований ідентифікатор вимоги ${requirement.id}.`);
    }
    requirementMap.set(requirement.id, requirement);
  }

  const materialIds = new Set<string>();
  for (const material of materials) {
    if (materialIds.has(material.id)) {
      throw new Error(`Дубльований ідентифікатор матеріалу ${material.id}.`);
    }
    materialIds.add(material.id);
    const seen = new Set<string>();
    for (const requirementId of material.requirements) {
      if (seen.has(requirementId)) {
        throw new Error(`Матеріал ${material.id} повторює вимогу ${requirementId}.`);
      }
      seen.add(requirementId);
      if (!requirementMap.has(requirementId)) {
        throw new Error(`Матеріал ${material.id} посилається на невідому вимогу ${requirementId}.`);
      }
    }
  }

  return {
    dataDir,
    materials,
    requirements: requirementMap,
    materialsFile,
    requirementsFile,
  };
}

export function selectMaterialIds(dataset: Dataset, requested: readonly string[] | "all"): string[] {
  if (requested === "all") {
    return dataset.materials.map((material) => material.id);
  }
  const known = new Set(dataset.materials.map((material) => material.id));
  for (const id of requested) {
    if (!known.has(id)) {
      throw new Error(`Невідомий матеріал ${id}.`);
    }
  }
  const wanted = new Set(requested);
  return dataset.materials.map((material) => material.id).filter((id) => wanted.has(id));
}

export function toCheckerMaterial(material: Material): CheckerMaterial {
  return {
    id: material.id,
    category: material.category,
    text: material.text,
    image: material.image,
    context: material.context,
  };
}

export function readJsonFile(filePath: string): unknown {
  const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(raw) as unknown;
}
