# Перевірка контенту: WOLDEN і Spilnota

Локальна програма порівнює три способи автоматичної перевірки матеріалів (методи A, B і C) з еталонною розміткою. Ця копія містить два завершені експериментальні набори і збережені результати їхніх запусків. Вона не є комерційним продуктом.

Модель під час перевірки не отримує еталон. Повторне оцінювання, описане нижче, також не викликає модель: воно лише заново рахує показники з уже записаних перевірок.

## WOLDEN — 60 матеріалів

Основний експеримент. Матеріали M007–M066: тексти, зображення та комбіновані матеріали килимка WOLDEN.

| Що | Де |
|---|---|
| Матеріали | `dataset-main/materials.json` |
| Вимоги | `dataset-main/requirements.json` |
| Еталонна розмітка | `dataset-main/ground-truth.json` |
| Протокол і опис набору | `dataset-main/annotation-protocol.md`, `dataset-main/dataset-manifest.md` |
| Зображення матеріалів | `dataset-main/assets/` |
| Підсумкова таблиця | `dataset-main/results/run-20261202-165508/summary.csv` |

## Spilnota — 10 матеріалів

Окрема невелика демонстрація переносності тієї самої програми. Матеріали S001–S010. Цей набір не замінює експеримент WOLDEN.

| Що | Де |
|---|---|
| Матеріали | `dataset-spilnota/materials.json` |
| Вимоги | `dataset-spilnota/requirements.json` |
| Еталонна розмітка | `dataset-spilnota/ground-truth.json` |
| Протокол і опис набору | `dataset-spilnota/annotation-protocol.md`, `dataset-spilnota/dataset-manifest.md` |
| Зображення | `dataset-spilnota/S007.png` … `S010.png` |
| Підсумкова таблиця | `dataset-spilnota/results/run-20261202-192422/summary.csv` |

## Як перевірити результати

Потрібен Node.js 20 або новіший. У корені цієї копії встановіть залежності:

```bash
npm install
```

Ключ API для цих двох команд не потрібен. Кожна команда читає збережені перевірки з указаної теки запуску і матеріали з указаного `--data-dir`, наново обчислює показники і не звертається до API. Вона перезаписує у вибраній теці запуску `metrics.json`, `summary.csv` і `decisions.csv`.

WOLDEN:

```bash
npx tsx src/cli.ts --evaluate-only --data-dir dataset-main --run-dir dataset-main/results/run-20261202-165508
```

Spilnota:

```bash
npx tsx src/cli.ts --evaluate-only --data-dir dataset-spilnota --run-dir dataset-spilnota/results/run-20261202-192422
```

Без `--data-dir` програма шукає `materials.json` в поточній теці. У цій копії кореневого файлу матеріалів немає, тому каталог даних треба вказати явно. Прапорці `--phase` і `--selector` на цьому шляху не змінюють розрахунок: список методів і матеріалів береться зі збереженого `metadata.json`.
