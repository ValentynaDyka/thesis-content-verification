/**
 * Версії фіксуються до запуску і потрапляють у metadata кожного прогону.
 * Зміна тексту промпта, селектора або політики входу вимагає нового номера.
 * Ці константи не залежать від еталонної розмітки.
 */
/** Заморожена версія пілотного промпта. Її використовує режим legacy. */
export const PROMPT_VERSION_1_1_0 = "1.1.0";
/** Універсальний промпт без назв полів і варіантів конкретного проєкту. */
export const PROMPT_VERSION = "1.2.0";
export const SELECTOR_VERSION = "1.0.0";
/** Перша версія маршрутизатора за типом вимоги. Не замінює SELECTOR_VERSION пілотної таблиці. */
export const UNIVERSAL_SELECTOR_VERSION = "1.0.0";

export function selectorVersionFor(mode: "legacy" | "universal"): string {
  return mode === "universal" ? UNIVERSAL_SELECTOR_VERSION : SELECTOR_VERSION;
}

export function promptVersionFor(mode: "legacy" | "universal"): string {
  return mode === "legacy" ? PROMPT_VERSION_1_1_0 : PROMPT_VERSION;
}
export const INPUT_POLICY_VERSION = "1.0.0";
export const AGGREGATION_VERSION = "1.0.0";
export const METRICS_VERSION = "1.0.0";

/**
 * Поля context, які селектор вважає однозначною структурованою характеристикою
 * матеріалу для R01. Вільний текст матеріалу таким полем не є.
 * Список зафіксований до експерименту, а не підібраний за еталоном.
 */
export const R01_STRUCTURED_CONTEXT_KEYS = ["material", "claimed_material"] as const;

/** Поле context, у якому матеріал позначає очікуваний видимий варіант для R07. */
export const R07_VARIANT_CONTEXT_KEYS = ["expected_product_variant"] as const;

export const INPUT_POLICY = {
  version: INPUT_POLICY_VERSION,
  model_receives: [
    "requirement.id",
    "requirement.type",
    "requirement.statement",
    "requirement.source",
    "requirement.machine_readable_reference",
    "material.id",
    "material.category",
    "material.text",
    "байти зображення матеріалу, якщо materials.json містить шлях",
    "material.context, крім context.provenance_evidence в режимі universal",
  ],
  model_does_not_receive: [
    "material.title",
    "material.creation",
    "ім'я файлу зображення",
    "context.provenance_evidence",
    "requirement.method_hint",
    "requirement.mandatory",
    "ground-truth.json",
    "ground-truth.csv",
    "README.md",
    "manifest.csv",
    "test_protocol.md",
    "assets/brandbook.pdf",
    "assets/WOLDEN_original_logo.png",
    "інші матеріали",
    "результати інших перевірок",
    "історію попередніх API-запитів",
  ],
  rationale: [
    "title і creation у цьому наборі є нотатками експериментатора про умову стимулу, а не текстом матеріалу.",
    "У режимі universal поле context.provenance_evidence не передається моделі: це нотатка про процес створення, а не характеристика матеріалу. Режим legacy передає context без цієї зміни.",
    "Імена файлів частини зображень описують умову стимулу. Модель отримує байти зображення без імені файлу.",
    "method_hint керує селектором методу C і не є доказом порушення. A, B і C не передають його моделі.",
    "mandatory використовує лише спільна функція підсумкового рішення, після відповіді перевіряючого.",
    "Повний брендбук і файл оригінального логотипа не передаються: інакше модель могла б застосовувати правила, які протокол не вважає жорсткими, або підміняти перевірку походження візуальною схожістю.",
    "Походження фотографії та логотипа доступне всім підходам лише через context. Метод C для R04 і R05 порівнює ці поля програмою і не просить модель вгадувати генерацію за пікселями.",
  ],
} as const;

export const INTERPRETATION_LIMIT =
  "Числа описують лише цей запуск. Програма не робить висновок про перевагу жодного методу.";
