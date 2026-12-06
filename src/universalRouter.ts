import type { CheckerMaterial, Requirement } from "./dataset.js";
import { assessConfiguredOperation, missingRequiredContextReason, missingRequiredImageReason } from "./programmatic.js";
import type { Route } from "./types.js";

/**
 * Маршрутизація розділу 2.2: тип вимоги і декларативна операція check.
 * requirement.id не читається.
 */
export function routeUniversal(material: CheckerMaterial, requirement: Requirement): Route {
  if (requirement.type === "formalized") {
    return routeFormalized(material, requirement);
  }
  if (requirement.type === "information_dependent") {
    return routeInformation(material, requirement);
  }
  if (requirement.type === "semantic") {
    return routeSemantic(material, requirement);
  }
  if (requirement.type === "visual") {
    return routeVisual(material, requirement);
  }
  if (requirement.type === "cross_modal") {
    return routeCrossModal(material, requirement);
  }
  return insufficient(
    `Тип «${requirement.type}» не входить до п’яти типів розділу 2.2. Спосіб перевірки не вигадано.`,
  );
}

function routeFormalized(material: CheckerMaterial, requirement: Requirement): Route {
  const operation = requirement.check?.operation;
  if (
    operation !== "forbidden_substring" &&
    operation !== "max_text_length" &&
    operation !== "compare_attribute" &&
    operation !== "compare_metadata"
  ) {
    return insufficient("Формалізована вимога не містить підтриманої операції check.operation. Результат невизначений.");
  }
  const missingImage = missingRequiredImageReason(material, requirement);
  if (missingImage !== null) {
    return insufficient(missingImage);
  }
  const missingContext = missingRequiredContextReason(material, requirement);
  if (missingContext !== null) {
    return insufficient(missingContext);
  }
  return {
    kind: "code",
    rule: operation,
    modality: operation === "compare_metadata" ? "metadata" : "text_rule",
    selector: "universal",
    insufficient_reason: null,
  };
}

function routeInformation(material: CheckerMaterial, requirement: Requirement): Route {
  const missingImage = missingRequiredImageReason(material, requirement);
  if (missingImage !== null) {
    return insufficient(missingImage);
  }
  const missingContext = missingRequiredContextReason(material, requirement);
  if (missingContext !== null) {
    return insufficient(missingContext);
  }
  const operation = requirement.check?.operation;
  if (operation === "compare_attribute" || operation === "compare_metadata") {
    const assessed = assessConfiguredOperation(operation, material, requirement);
    if (assessed.ok) {
      return {
        kind: "code",
        rule: operation,
        modality: operation === "compare_metadata" ? "metadata" : "text_rule",
        selector: "universal",
        insufficient_reason: null,
      };
    }
    if (operation === "compare_metadata") {
      return insufficient(assessed.reason);
    }
  }
  if (material.text.trim().length > 0) {
    return { kind: "llm", modality: "text", rule: "information_llm", selector: "universal" };
  }
  return insufficient(
    "Інформаційно залежна вимога не має придатних структурованих даних для програмного порівняння і не має непорожнього тексту для LLM. Результат невизначений.",
  );
}

function routeSemantic(material: CheckerMaterial, requirement: Requirement): Route {
  if (material.text.trim().length === 0) {
    return insufficient("Семантична вимога потребує непорожнього тексту. Висновок не вигадано.");
  }
  const missingContext = missingRequiredContextReason(material, requirement);
  if (missingContext !== null) {
    return insufficient(missingContext);
  }
  return { kind: "llm", modality: "text", rule: "semantic_llm", selector: "universal" };
}

function routeVisual(material: CheckerMaterial, requirement: Requirement): Route {
  if (material.image === null) {
    return insufficient("Візуальна вимога потребує файлу зображення. Висновок за відсутнім зображенням не вигадано.");
  }
  const missingContext = missingRequiredContextReason(material, requirement);
  if (missingContext !== null) {
    return insufficient(missingContext);
  }
  return { kind: "llm", modality: "multimodal", rule: "visual_llm", selector: "universal" };
}

function routeCrossModal(material: CheckerMaterial, requirement: Requirement): Route {
  if (material.image === null || material.text.trim().length === 0) {
    return insufficient("Міжмодальна вимога потребує непорожнього тексту і файлу зображення. Модель не викликається.");
  }
  const missingContext = missingRequiredContextReason(material, requirement);
  if (missingContext !== null) {
    return insufficient(missingContext);
  }
  return { kind: "llm", modality: "multimodal", rule: "cross_modal_llm", selector: "universal" };
}

function insufficient(reason: string): Route {
  return {
    kind: "code",
    rule: "insufficient_input",
    modality: "precondition",
    selector: "universal",
    insufficient_reason: reason,
  };
}
