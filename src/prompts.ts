import { INPUT_POLICY, promptVersionFor } from "./constants.js";
import type { CheckerMaterial } from "./dataset.js";
import type { Requirement } from "./dataset.js";
import { canonicalJson } from "./hash.js";
import type { SelectorMode } from "./types.js";

/** Заморожений текст версії 1.0.0. Нові запити його не використовують. */
export const PROMPT_VERSION_1_0_0 = "1.0.0";

export const INSTRUCTIONS_1_0_0 = [
  "Ти перевіряєш один матеріал ІТ-проєкту на відповідність лише тим вимогам, які передані в цьому запиті.",
  "Користуйся лише текстом матеріалу, зображенням якщо воно додане окремим вкладенням, об'єктом context і полями переданих вимог.",
  "Не використовуй відомості з інших матеріалів, інших перевірок або власні припущення про факти, яких немає в переданих даних.",
  "result = 0 означає, що в переданих даних порушення цієї вимоги не виявлено.",
  "result = 1 означає, що в переданих даних порушення цієї вимоги виявлено.",
  "result = null означає, що за переданими даними не можна зробити обґрунтований висновок. У такому разі не вгадуй.",
  "Походження фотографії та логотипа встановлюй тільки з явних полів context про джерело.",
  "Якщо для вимоги про походження таких полів немає, поверни null. Не роби висновок про генерацію зображення за пікселями, стилем, якістю чи композицією.",
  "Не оцінюй точний колір, шрифт або розмір логотипа в пікселях за растровим зображенням як точне вимірювання.",
  "evidence має коротко назвати конкретні передані факти, на яких ґрунтується result. Мова пояснення — українська.",
  "Поверни кожну запитану вимогу рівно один раз. Не додавай інші requirement_id.",
].join("\n");

export const RESULT_FIELD_DESCRIPTION =
  "1 — доведене порушення вимоги; 0 — перевірка підтверджує відповідність; null — наявних даних недостатньо.";

/** Заморожений текст версії 1.1.0. Режим legacy відтворює саме його. */
export const INSTRUCTIONS_1_1_0 = [
  "Ти перевіряєш один матеріал ІТ-проєкту на відповідність лише тим вимогам, які передані в цьому запиті.",
  "Користуйся лише текстом матеріалу, зображенням якщо воно додане окремим вкладенням, об'єктом context і полями переданих вимог.",
  "Не використовуй відомості з інших матеріалів, інших перевірок або власні припущення про факти, яких немає в переданих даних.",
  "Шкала result однакова для кожної вимоги:",
  "result = 1 означає доведене порушення вимоги.",
  "result = 0 означає, що перевірка підтверджує відповідність вимозі.",
  "result = null означає, що наявних даних недостатньо. Не вгадуй і не підставляй 0 або 1 замість null.",
  "Код 1 не означає, що вимогу виконано або що ознака наявна. Підтверджена відповідність завжди має result = 0.",
  "Походження зображення та логотипа визначай лише порівнянням метаданих. Не роби висновок про генерацію за пікселями, стилем, якістю чи композицією.",
  "Якщо вимога містить machine_readable_reference.allowed_image_origin, фактичне значення бери з context.image_origin.",
  "Якщо вимога містить machine_readable_reference.allowed_logo_origin, фактичне значення бери з context.logo_origin.",
  "Така вимога застосовна, коли відповідне фактичне поле передане і непорожнє. Порівняй фактичний і дозволений рядки точно: рівність означає result = 0, відмінність означає result = 1.",
  "Якщо фактичне поле або дозволене значення відсутнє чи порожнє, result = null. Не замінюй відсутнє поле виглядом зображення.",
  "Не став null лише тому, що категорія матеріалу не називається фотографією або текст не містить слова про логотип, якщо відповідне поле походження вже передане.",
  "Для вимоги про видимий варіант товару визнач варіант за видимими ознаками зображення і порівняй його з context.expected_product_variant.",
  "Збіг видимого варіанта з очікуваним означає result = 0. Невідповідність означає result = 1. Якщо зображення немає, очікуваний варіант не переданий або видимий варіант за зображенням не визначити, result = null.",
  "Розпізнавати варіанти Natural і Anthracite за видимими ознаками, зокрема за світлим або темним виглядом, можна. Не заявляй точне вимірювання HEX, шрифту або розміру логотипа в пікселях за растровим зображенням.",
  "evidence має коротко назвати конкретні передані факти, на яких ґрунтується result. Мова пояснення — українська.",
  "Перед поверненням відповіді внутрішньо перевір кожну пару result і evidence. Якщо evidence описує відповідність, result має бути 0. Якщо evidence описує доведене порушення, result має бути 1. Якщо evidence каже, що даних недостатньо, result має бути null. Не повертай суперечливу пару.",
  "Поверни кожну запитану вимогу рівно один раз. Не додавай інші requirement_id.",
].join("\n");

export const INSTRUCTIONS_1_2_0 = [
  "Ти перевіряєш один матеріал ІТ-проєкту на відповідність лише тим вимогам, які передані в цьому запиті.",
  "Користуйся лише текстом матеріалу, зображенням якщо воно додане окремим вкладенням, об'єктом context і полями переданих вимог.",
  "Не використовуй відомості з інших матеріалів, інших перевірок або власні припущення про факти, яких немає в переданих даних.",
  "Не застосовуй назв, порогів, варіантів або правил, яких немає в переданих даних.",
  "Шкала result однакова для кожної вимоги:",
  "result = 1 означає доведене порушення вимоги.",
  "result = 0 означає, що перевірка підтверджує відповідність вимозі.",
  "result = null означає, що наявних даних недостатньо. Не вгадуй і не підставляй 0 або 1 замість null.",
  "Код 1 не означає, що вимогу виконано або що ознака наявна. Підтверджена відповідність завжди має result = 0.",
  "Походження файлу визначай лише з метаданих, які явно передані в context і в полях вимоги. Не роби висновок про генерацію, джерело або справжнє походження за пікселями, стилем, якістю чи композицією.",
  "Якщо для такого порівняння потрібне фактичне або дозволене значення відсутнє чи порожнє, result = null. Не замінюй відсутнє значення виглядом зображення.",
  "Не став null лише тому, що назва категорії матеріалу не збігається зі словом у вимозі, якщо дані, яких вимагає передане формулювання, уже є.",
  "Для візуальної або міжмодальної вимоги спирайся на її формулювання, переданий довідник і видимий вміст. Не заявляй точне вимірювання HEX, шрифту або розміру в пікселях за растровим зображенням.",
  "evidence має коротко назвати конкретні передані факти, на яких ґрунтується result. Мова пояснення — українська.",
  "Перед поверненням відповіді внутрішньо перевір кожну пару result і evidence. Якщо evidence описує відповідність, result має бути 0. Якщо evidence описує доведене порушення, result має бути 1. Якщо evidence каже, що даних недостатньо, result має бути null. Не повертай суперечливу пару.",
  "Поверни кожну запитану вимогу рівно один раз. Не додавай інші requirement_id.",
].join("\n");

export function instructionsFor(mode: SelectorMode): string {
  return mode === "legacy" ? INSTRUCTIONS_1_1_0 : INSTRUCTIONS_1_2_0;
}

export type ModelRequirement = {
  id: string;
  type: string;
  statement: string;
  source: string;
  machine_readable_reference: Record<string, unknown> | null;
};

export type ModelMaterial = {
  id: string;
  category: string;
  text: string;
  image_attached: boolean;
  context: Record<string, unknown>;
};

export function toModelRequirement(requirement: Requirement): ModelRequirement {
  return {
    id: requirement.id,
    type: requirement.type,
    statement: requirement.statement,
    source: requirement.source,
    machine_readable_reference: requirement.machine_readable_reference ?? null,
  };
}

const EXPERIMENTER_CONTEXT_KEYS = ["provenance_evidence"] as const;

export function toModelMaterial(
  material: CheckerMaterial,
  imageAttached: boolean,
  includeExperimenterContext = true,
): ModelMaterial {
  const context = includeExperimenterContext ? material.context : modelContext(material.context);
  return {
    id: material.id,
    category: material.category,
    text: material.text,
    image_attached: imageAttached,
    context,
  };
}

function modelContext(context: Record<string, unknown>): Record<string, unknown> {
  const visible: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if ((EXPERIMENTER_CONTEXT_KEYS as readonly string[]).includes(key)) {
      continue;
    }
    visible[key] = value;
  }
  return visible;
}

export function buildUserText(
  material: CheckerMaterial,
  requirements: readonly Requirement[],
  imageAttached: boolean,
  promptVersion: string = promptVersionFor("legacy"),
  includeExperimenterContext = true,
): string {
  const payload = {
    prompt_version: promptVersion,
    input_policy_version: INPUT_POLICY.version,
    expected_requirement_ids: requirements.map((requirement) => requirement.id),
    material: toModelMaterial(material, imageAttached, includeExperimenterContext),
    requirements: requirements.map((requirement) => toModelRequirement(requirement)),
  };
  return [
    "Перевір матеріал за кожним ідентифікатором зі списку expected_requirement_ids.",
    "Дані запиту:",
    canonicalJson(payload),
  ].join("\n");
}
