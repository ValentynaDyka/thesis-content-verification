import type { CheckerMaterial, Dataset, Requirement } from "./dataset.js";
import { toCheckerMaterial } from "./dataset.js";
import { routeRequirement } from "./selector.js";
import type { MethodId, PlannedAction, SelectorMode } from "./types.js";

export function buildPlan(
  dataset: Dataset,
  methods: readonly MethodId[],
  materialIds: readonly string[],
  options?: { selector?: SelectorMode },
): PlannedAction[] {
  const selector = options?.selector ?? "legacy";
  const wanted = new Set(materialIds);
  const actions: PlannedAction[] = [];
  for (const material of dataset.materials) {
    if (!wanted.has(material.id)) {
      continue;
    }
    const checkerMaterial = toCheckerMaterial(material);
    const requirements = material.requirements.map((id) => {
      const requirement = dataset.requirements.get(id);
      if (requirement === undefined) {
        throw new Error(`Невідома вимога ${id}.`);
      }
      return requirement;
    });
    for (const method of methods) {
      if (method === "A") {
        actions.push(llmAction(method, checkerMaterial, requirements, "batch"));
      } else if (method === "B") {
        for (const requirement of requirements) {
          actions.push(llmAction(method, checkerMaterial, [requirement], requirement.id));
        }
      } else {
        for (const requirement of requirements) {
          actions.push(combinedAction(checkerMaterial, requirement, selector));
        }
      }
    }
  }
  return actions;
}

function llmAction(
  method: MethodId,
  material: CheckerMaterial,
  requirements: readonly Requirement[],
  suffix: string,
): PlannedAction {
  return {
    action_id: `${method}:${material.id}:${suffix}`,
    method,
    material_id: material.id,
    requirement_ids: requirements.map((requirement) => requirement.id),
    modality: material.image === null ? "text" : "multimodal",
    rule: method === "A" ? "universal_llm" : "detailed_llm",
    execution: "api",
    checker: "llm",
    insufficient_reason: null,
  };
}

function combinedAction(
  material: CheckerMaterial,
  requirement: Requirement,
  selector: SelectorMode,
): PlannedAction {
  const route = routeRequirement(material, requirement, selector);
  if (route.kind === "code") {
    return {
      action_id: `C:${material.id}:${requirement.id}`,
      method: "C",
      material_id: material.id,
      requirement_ids: [requirement.id],
      modality: route.modality,
      rule: route.rule,
      execution: "code",
      checker: "code",
      insufficient_reason: route.insufficient_reason,
    };
  }
  return {
    action_id: `C:${material.id}:${requirement.id}`,
    method: "C",
    material_id: material.id,
    requirement_ids: [requirement.id],
    modality: route.modality,
    rule: route.rule,
    execution: "api",
    checker: "llm",
    insufficient_reason: null,
  };
}
