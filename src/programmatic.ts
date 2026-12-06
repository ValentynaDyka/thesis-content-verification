import { R01_STRUCTURED_CONTEXT_KEYS } from "./constants.js";
import type { CheckConfig, CheckerMaterial, ConfiguredOperation, Requirement } from "./dataset.js";
import type { CheckResult } from "./types.js";

export type CodeCheck = {
  result: CheckResult;
  evidence: string;
  rule: string;
};

export function normalizeFact(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

export type StructuredMaterialFact =
  | { status: "absent" }
  | { status: "not_a_string"; key: string }
  | { status: "ambiguous"; keys: string[] }
  | { status: "present"; key: string; value: string };

/**
 * Однозначна структурована характеристика є лише тоді, коли заздалегідь
 * назване поле context містить один непорожній рядок. Вільний рекламний текст
 * сюди не потрапляє.
 */
export function readStructuredMaterialFact(material: CheckerMaterial): StructuredMaterialFact {
  let notString: string | null = null;
  const present: { key: string; value: string }[] = [];
  for (const key of R01_STRUCTURED_CONTEXT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(material.context, key)) {
      continue;
    }
    const value = material.context[key];
    if (typeof value !== "string") {
      notString = key;
      continue;
    }
    if (value.trim().length === 0) {
      continue;
    }
    present.push({ key, value });
  }

  if (present.length === 0) {
    if (notString !== null) {
      return { status: "not_a_string", key: notString };
    }
    return { status: "absent" };
  }

  const normalized = new Set(present.map((item) => normalizeFact(item.value)));
  if (normalized.size > 1) {
    return { status: "ambiguous", keys: present.map((item) => item.key) };
  }
  const first = present[0];
  if (first === undefined) {
    return { status: "absent" };
  }
  return { status: "present", key: first.key, value: first.value };
}

export function executeCodeRule(
  rule:
    | "r01_structured"
    | "r04_image_origin"
    | "r05_logo_origin"
    | "r08_forbidden_substring"
    | "insufficient_input"
    | ConfiguredOperation,
  material: CheckerMaterial,
  requirement: Requirement,
  insufficientReason: string | null,
): CodeCheck {
  if (rule === "insufficient_input") {
    return {
      result: null,
      rule,
      evidence:
        insufficientReason ??
        "Заздалегідь визначене правило не має достатніх даних. Підтвердження не вигадано.",
    };
  }
  if (
    rule === "forbidden_substring" ||
    rule === "max_text_length" ||
    rule === "compare_attribute" ||
    rule === "compare_metadata"
  ) {
    return executeConfiguredOperation(rule, material, requirement);
  }
  if (rule === "r01_structured") {
    return compareStructuredMaterial(material, requirement);
  }
  if (rule === "r04_image_origin") {
    return compareOrigin({
      requirementId: requirement.id,
      subject: "фотографії",
      declared: material.image,
      declaredMissingEvidence:
        "Матеріал не містить зображення. Вимогу до походження фотографії не підтверджено і не спростовано.",
      actual: readContextString(material, "image_origin"),
      allowed: readReferenceString(requirement, "allowed_image_origin"),
      actualField: "context.image_origin",
      allowedField: "machine_readable_reference.allowed_image_origin",
    });
  }
  if (rule === "r05_logo_origin") {
    return compareOrigin({
      requirementId: requirement.id,
      subject: "логотипа",
      declared: "not_applicable",
      declaredMissingEvidence: "",
      actual: readContextString(material, "logo_origin"),
      allowed: readReferenceString(requirement, "allowed_logo_origin"),
      actualField: "context.logo_origin",
      allowedField: "machine_readable_reference.allowed_logo_origin",
    });
  }
  return findForbiddenSubstring(material, requirement);
}

function compareStructuredMaterial(material: CheckerMaterial, requirement: Requirement): CodeCheck {
  const fact = readStructuredMaterialFact(material);
  const expected = readReferenceString(requirement, "material");
  if (fact.status !== "present" || expected === null) {
    return {
      result: null,
      rule: "r01_structured",
      evidence:
        "Програмне порівняння R01 не виконано: немає одночасної однозначної структурованої характеристики і рядка machine_readable_reference.material. Результат не замінено здогадкою.",
    };
  }
  const actualNorm = normalizeFact(fact.value);
  const expectedNorm = normalizeFact(expected);
  if (actualNorm === expectedNorm) {
    return {
      result: 0,
      rule: "r01_structured",
      evidence: `Структуроване поле context.${fact.key} після нормалізації збігається з machine_readable_reference.material («${expected}»).`,
    };
  }
  return {
    result: 1,
    rule: "r01_structured",
    evidence: `Структуроване поле context.${fact.key} має значення «${fact.value}», яке після нормалізації не збігається з machine_readable_reference.material («${expected}»).`,
  };
}

function compareOrigin(args: {
  requirementId: string;
  subject: string;
  declared: string | null | "not_applicable";
  declaredMissingEvidence: string;
  actual: string | null;
  allowed: string | null;
  actualField: string;
  allowedField: string;
}): CodeCheck {
  if (args.declared === null) {
    return {
      result: null,
      rule: args.requirementId === "R05" ? "r05_logo_origin" : "r04_image_origin",
      evidence: args.declaredMissingEvidence,
    };
  }
  const rule = args.actualField === "context.logo_origin" ? "r05_logo_origin" : "r04_image_origin";
  if (args.allowed === null) {
    return {
      result: null,
      rule,
      evidence: `У вимозі немає рядка ${args.allowedField}. Дозволене походження ${args.subject} не вигадано.`,
    };
  }
  if (args.actual === null) {
    return {
      result: null,
      rule,
      evidence: `Поле ${args.actualField} відсутнє або порожнє. Походження ${args.subject} не визначається за пікселями, тому результат невизначений.`,
    };
  }
  if (args.actual === args.allowed) {
    return {
      result: 0,
      rule,
      evidence: `Поле ${args.actualField} дорівнює дозволеному значенню «${args.allowed}». Порівняння виконано за метаданими, без аналізу пікселів.`,
    };
  }
  return {
    result: 1,
    rule,
    evidence: `Поле ${args.actualField} дорівнює «${args.actual}», тоді як ${args.allowedField} дозволяє лише «${args.allowed}». Порівняння виконано за метаданими, без аналізу пікселів.`,
  };
}

function findForbiddenSubstring(material: CheckerMaterial, requirement: Requirement): CodeCheck {
  const forbidden = readReferenceString(requirement, "forbidden_substring");
  if (forbidden === null) {
    return {
      result: null,
      rule: "r08_forbidden_substring",
      evidence:
        "Порожнє або відсутнє machine_readable_reference.forbidden_substring. Програмна перевірка не вигадує заборонений символ.",
    };
  }
  if (material.text.includes(forbidden)) {
    return {
      result: 1,
      rule: "r08_forbidden_substring",
      evidence: `У тексті матеріалу знайдено заборонений підрядок «${forbidden}».`,
    };
  }
  if (material.text.length === 0) {
    return {
      result: 0,
      rule: "r08_forbidden_substring",
      evidence: `Текст матеріалу порожній, заборонений підрядок «${forbidden}» у ньому відсутній.`,
    };
  }
  return {
    result: 0,
    rule: "r08_forbidden_substring",
    evidence: `У тексті матеріалу заборонений підрядок «${forbidden}» відсутній.`,
  };
}

export type AssessedOperation =
  | { ok: false; reason: string }
  | { ok: true; operation: "forbidden_substring"; forbidden: string }
  | { ok: true; operation: "max_text_length"; maxLength: number }
  | {
      ok: true;
      operation: "compare_attribute";
      actualField: string;
      actual: string | number;
      expected: string | number;
    }
  | { ok: true; operation: "compare_metadata"; actualField: string; actual: string; allowed: string };

/**
 * Придатність декларативної операції визначають лише параметри check
 * і названі поля. Ідентифікатор вимоги тут не читається.
 */
export function assessConfiguredOperation(
  operation: ConfiguredOperation,
  material: CheckerMaterial,
  requirement: Requirement,
): AssessedOperation {
  const check = requirement.check;
  if (check === undefined || check.operation !== operation) {
    return {
      ok: false,
      reason: `Конфігурація не описує операцію ${operation}. Результат не вигадано.`,
    };
  }
  if (operation === "forbidden_substring") {
    const forbidden = readForbidden(check, requirement);
    if (forbidden === null) {
      return {
        ok: false,
        reason:
          "Заборонений підрядок не заданий або складається лише з пробілів. Символ не вигадано.",
      };
    }
    return { ok: true, operation, forbidden };
  }
  if (operation === "max_text_length") {
    const maxLength = readMaxLength(check, requirement);
    if (maxLength === null) {
      return {
        ok: false,
        reason: "Поріг max_length не заданий цілим невід’ємним числом у конфігурації. Поріг не вигадано.",
      };
    }
    return { ok: true, operation, maxLength };
  }
  if (operation === "compare_attribute") {
    return assessAttribute(check, material, requirement);
  }
  return assessMetadata(check, material, requirement);
}

/**
 * Відсутність названого поля context блокує перевірку лише якщо його ім’я
 * вказане в check.requires_context_fields. Ім’я поля не зашите в коді.
 */
export function missingRequiredContextReason(material: CheckerMaterial, requirement: Requirement): string | null {
  const fields = requirement.check?.requires_context_fields;
  if (fields === undefined) {
    return null;
  }
  const missing = fields.filter((field) => !contextValuePresent(material.context[field]));
  if (missing.length === 0) {
    return null;
  }
  return `Конфігурація check.requires_context_fields вимагає поля ${missing.join(", ")}, але придатного значення немає. Результат невизначений і не замінюється здогадом.`;
}

function contextValuePresent(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  return false;
}

/** Відсутність зображення блокує перевірку лише якщо це прямо задано в check.requires_image. */
export function missingRequiredImageReason(material: CheckerMaterial, requirement: Requirement): string | null {
  if (requirement.check?.requires_image !== true || material.image !== null) {
    return null;
  }
  return "Конфігурація check.requires_image вимагає файл зображення, але його немає. Результат невизначений і не виводиться з пікселів чи тексту.";
}

export function executeConfiguredOperation(
  operation: ConfiguredOperation,
  material: CheckerMaterial,
  requirement: Requirement,
): CodeCheck {
  const missingImage = missingRequiredImageReason(material, requirement);
  if (missingImage !== null) {
    return { result: null, rule: operation, evidence: missingImage };
  }
  const missingContext = missingRequiredContextReason(material, requirement);
  if (missingContext !== null) {
    return { result: null, rule: operation, evidence: missingContext };
  }
  const assessed = assessConfiguredOperation(operation, material, requirement);
  if (!assessed.ok) {
    return { result: null, rule: operation, evidence: assessed.reason };
  }
  if (assessed.operation === "forbidden_substring") {
    if (material.text.includes(assessed.forbidden)) {
      return {
        result: 1,
        rule: operation,
        evidence: `У тексті знайдено заборонений підрядок «${assessed.forbidden}».`,
      };
    }
    return {
      result: 0,
      rule: operation,
      evidence: `У тексті немає забороненого підрядка «${assessed.forbidden}».`,
    };
  }
  if (assessed.operation === "max_text_length") {
    const length = Array.from(material.text).length;
    if (length > assessed.maxLength) {
      return {
        result: 1,
        rule: operation,
        evidence: `Довжина тексту — ${length} кодових точок Unicode, поріг — ${assessed.maxLength}.`,
      };
    }
    return {
      result: 0,
      rule: operation,
      evidence: `Довжина тексту — ${length} кодових точок Unicode і не перевищує поріг ${assessed.maxLength}.`,
    };
  }
  if (assessed.operation === "compare_attribute") {
    const same =
      typeof assessed.actual === "number"
        ? assessed.actual === assessed.expected
        : normalizeFact(String(assessed.actual)) === normalizeFact(String(assessed.expected));
    const comparison =
      typeof assessed.actual === "number" ? "як числа" : "після нормалізації регістру й пробілів";
    return {
      result: same ? 0 : 1,
      rule: operation,
      evidence: `Поле context.${assessed.actualField} («${String(assessed.actual)}») ${same ? "збігається" : "не збігається"} з очікуваним значенням «${String(assessed.expected)}» ${comparison}.`,
    };
  }
  const same = assessed.actual === assessed.allowed;
  return {
    result: same ? 0 : 1,
    rule: operation,
    evidence: same
      ? `Поле context.${assessed.actualField} дорівнює дозволеному значенню «${assessed.allowed}». Порівняння виконано за метаданими, без аналізу пікселів, і не доводить справжнє походження.`
      : `Поле context.${assessed.actualField} дорівнює «${assessed.actual}», дозволене значення — «${assessed.allowed}». Порівняння виконано за метаданими, без аналізу пікселів, і не доводить справжнє походження.`,
  };
}

function readForbidden(check: CheckConfig, requirement: Requirement): string | null {
  if (check.forbidden_substring !== undefined) {
    return check.forbidden_substring.trim().length > 0 ? check.forbidden_substring : null;
  }
  return readNamedReferenceString(requirement, check.value_field);
}

function readMaxLength(check: CheckConfig, requirement: Requirement): number | null {
  if (check.max_length !== undefined) {
    return validLength(check.max_length);
  }
  if (check.value_field === undefined || requirement.machine_readable_reference === undefined) {
    return null;
  }
  return validLength(requirement.machine_readable_reference[check.value_field]);
}

function validLength(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}

function assessAttribute(check: CheckConfig, material: CheckerMaterial, requirement: Requirement): AssessedOperation {
  const field = check.actual_field;
  if (field === undefined) {
    return { ok: false, reason: "Операція compare_attribute потребує назви поля actual_field у конфігурації." };
  }
  const actual = readComparable(material.context[field]);
  const expected = readExpectedAttribute(check, requirement);
  if (actual.kind === "missing" || expected.kind === "missing") {
    return {
      ok: false,
      reason: `Немає одночасного фактичного значення context.${field} і очікуваного значення в конфігурації. Значення не вигадано.`,
    };
  }
  if (actual.kind === "unsupported" || expected.kind === "unsupported") {
    return {
      ok: false,
      reason: "Фактичне або очікуване значення не є рядком чи скінченним числом. Порівняння не вигадано.",
    };
  }
  if (actual.kind === "string" && expected.kind === "string") {
    return { ok: true, operation: "compare_attribute", actualField: field, actual: actual.value, expected: expected.value };
  }
  if (actual.kind === "number" && expected.kind === "number") {
    return { ok: true, operation: "compare_attribute", actualField: field, actual: actual.value, expected: expected.value };
  }
  return {
    ok: false,
    reason: "Тип фактичного значення не збігається з типом очікуваного. Приведення типів не виконано.",
  };
}

function assessMetadata(check: CheckConfig, material: CheckerMaterial, requirement: Requirement): AssessedOperation {
  const field = check.actual_field;
  if (field === undefined) {
    return { ok: false, reason: "Операція compare_metadata потребує назви поля actual_field у конфігурації." };
  }
  const actual = readExactString(material.context[field]);
  const allowed = readAllowed(check, requirement);
  if (actual === null || allowed === null) {
    return {
      ok: false,
      reason: `Немає одночасного непорожнього рядка context.${field} і дозволеного рядка в конфігурації. Походження за пікселями не визначається.`,
    };
  }
  return { ok: true, operation: "compare_metadata", actualField: field, actual, allowed };
}

type Comparable =
  | { kind: "missing" }
  | { kind: "unsupported" }
  | { kind: "string"; value: string }
  | { kind: "number"; value: number };

function readComparable(value: unknown): Comparable {
  if (value === undefined || value === null) {
    return { kind: "missing" };
  }
  if (typeof value === "string") {
    return value.trim().length === 0 ? { kind: "missing" } : { kind: "string", value };
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? { kind: "number", value } : { kind: "unsupported" };
  }
  return { kind: "unsupported" };
}

function readExpectedAttribute(check: CheckConfig, requirement: Requirement): Comparable {
  if (check.expected_value !== undefined) {
    return readComparable(check.expected_value);
  }
  if (check.expected_field === undefined || requirement.machine_readable_reference === undefined) {
    return { kind: "missing" };
  }
  return readComparable(requirement.machine_readable_reference[check.expected_field]);
}

function readAllowed(check: CheckConfig, requirement: Requirement): string | null {
  if (check.allowed_value !== undefined) {
    return check.allowed_value.length > 0 ? check.allowed_value : null;
  }
  return readNamedReferenceString(requirement, check.allowed_field);
}

function readNamedReferenceString(requirement: Requirement, key: string | undefined): string | null {
  if (key === undefined || requirement.machine_readable_reference === undefined) {
    return null;
  }
  return readExactString(requirement.machine_readable_reference[key]);
}

function readExactString(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) {
    return null;
  }
  return value;
}

function readContextString(material: CheckerMaterial, key: string): string | null {
  const value = material.context[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    return null;
  }
  return value;
}

function readReferenceString(requirement: Requirement, key: string): string | null {
  const reference = requirement.machine_readable_reference;
  if (reference === undefined) {
    return null;
  }
  const value = reference[key];
  if (typeof value !== "string" || value.length === 0) {
    return null;
  }
  return value;
}
