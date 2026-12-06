import { R07_VARIANT_CONTEXT_KEYS, SELECTOR_VERSION } from "./constants.js";
import type { CheckerMaterial, Requirement } from "./dataset.js";
import { readStructuredMaterialFact } from "./programmatic.js";
import type { Route, SelectorMode } from "./types.js";
import { routeUniversal } from "./universalRouter.js";

export { SELECTOR_VERSION };

/**
 * Заморожена таблиця пілота. Її читає лише режим legacy.
 * method_hint не може її замінити. Для невідомих майбутніх вимог hint лише
 * обирає той самий клас процедури, а якщо даних бракує — невизначений результат.
 */
const PILOT_RULES = {
  R01: "structured_or_llm",
  R02: "llm",
  R03: "llm",
  R04: "image_origin",
  R05: "logo_origin",
  R06: "multimodal_text_image",
  R07: "multimodal_variant",
  R08: "forbidden_substring",
} as const;

type PilotRule = (typeof PILOT_RULES)[keyof typeof PILOT_RULES];

export function routeRequirement(
  material: CheckerMaterial,
  requirement: Requirement,
  mode: SelectorMode = "legacy",
): Route {
  if (mode === "universal") {
    return routeUniversal(material, requirement);
  }
  const pilot = PILOT_RULES[requirement.id as keyof typeof PILOT_RULES] as PilotRule | undefined;
  if (pilot !== undefined) {
    return routeKnown(pilot, material, requirement, "pilot_table");
  }
  return routeByHint(material, requirement);
}

function routeKnown(
  rule: PilotRule,
  material: CheckerMaterial,
  requirement: Requirement,
  selector: Route["selector"],
): Route {
  if (rule === "structured_or_llm") {
    return routeStructuredOrLlm(material, requirement, selector);
  }
  if (rule === "llm") {
    return llmRoute("llm", material, selector);
  }
  if (rule === "image_origin") {
    return {
      kind: "code",
      rule: "r04_image_origin",
      modality: "metadata",
      selector,
      insufficient_reason: null,
    };
  }
  if (rule === "logo_origin") {
    return {
      kind: "code",
      rule: "r05_logo_origin",
      modality: "metadata",
      selector,
      insufficient_reason: null,
    };
  }
  if (rule === "forbidden_substring") {
    return {
      kind: "code",
      rule: "r08_forbidden_substring",
      modality: "text_rule",
      selector,
      insufficient_reason: null,
    };
  }
  if (rule === "multimodal_text_image") {
    return routeTextImage(material, selector);
  }
  return routeVariant(material, selector);
}

function routeStructuredOrLlm(
  material: CheckerMaterial,
  requirement: Requirement,
  selector: Route["selector"],
): Route {
  const reference = requirement.machine_readable_reference?.material;
  const fact = readStructuredMaterialFact(material);
  if (typeof reference === "string" && reference.length > 0 && fact.status === "present") {
    return {
      kind: "code",
      rule: "r01_structured",
      modality: "text_rule",
      selector,
      insufficient_reason: null,
    };
  }
  return llmRoute("r01_llm_fallback", material, selector);
}

function routeTextImage(material: CheckerMaterial, selector: Route["selector"]): Route {
  if (material.image === null || material.text.trim().length === 0) {
    return {
      kind: "code",
      rule: "insufficient_input",
      modality: "precondition",
      selector,
      insufficient_reason:
        "Зареєстроване правило R06 не викликає модель: для зіставлення тексту і зображення потрібні непорожній текст і файл зображення. Висновок невизначений.",
    };
  }
  return {
    kind: "llm",
    modality: "multimodal",
    rule: "r06_multimodal",
    selector,
  };
}

function routeVariant(material: CheckerMaterial, selector: Route["selector"]): Route {
  const variant = readVariant(material);
  if (material.image === null || variant === null) {
    return {
      kind: "code",
      rule: "insufficient_input",
      modality: "precondition",
      selector,
      insufficient_reason:
        "Зареєстроване правило R07 не викликає модель: потрібні файл зображення і непорожнє поле context.expected_product_variant. Висновок невизначений.",
    };
  }
  return {
    kind: "llm",
    modality: "multimodal",
    rule: "r07_multimodal",
    selector,
  };
}

function routeByHint(material: CheckerMaterial, requirement: Requirement): Route {
  const hint = requirement.method_hint;
  if (hint === "structured_facts_or_llm") {
    return routeStructuredOrLlm(material, requirement, "method_hint");
  }
  if (hint === "metadata_rule") {
    return routeKnown("image_origin", material, requirement, "method_hint");
  }
  if (hint === "asset_provenance_rule") {
    return routeKnown("logo_origin", material, requirement, "method_hint");
  }
  if (hint === "code") {
    return {
      kind: "code",
      rule: "insufficient_input",
      modality: "precondition",
      selector: "method_hint",
      insufficient_reason: `Для вимоги ${requirement.id} немає зареєстрованого програмного правила. Результат невизначений, перевірку не замінено здогадкою.`,
    };
  }
  if (hint === "multimodal_llm") {
    if (material.image === null) {
      return {
        kind: "code",
        rule: "insufficient_input",
        modality: "precondition",
        selector: "method_hint",
        insufficient_reason: `Вимога ${requirement.id} позначена як мультимодальна, але зображення немає. Висновок невизначений.`,
      };
    }
    return {
      kind: "llm",
      modality: "multimodal",
      rule: "llm",
      selector: "method_hint",
    };
  }
  return llmRoute("llm", material, "method_hint");
}

function llmRoute(rule: "llm" | "r01_llm_fallback", material: CheckerMaterial, selector: Route["selector"]): Route {
  return {
    kind: "llm",
    modality: material.image === null ? "text" : "multimodal",
    rule,
    selector,
  };
}

function readVariant(material: CheckerMaterial): string | null {
  for (const key of R07_VARIANT_CONTEXT_KEYS) {
    const value = material.context[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return null;
}
