import { readFileSync, existsSync } from "node:fs";

/** Завантажує .env, не замінюючи змінні, які вже задані в середовищі. */
export function loadEnvFile(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }
    const separator = trimmed.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function optionalNumber(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Змінна ${name} має бути числом, отримано «${raw}».`);
  }
  return value;
}

export function optionalInteger(name: string, fallback: number): number {
  const value = optionalNumber(name);
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Змінна ${name} має бути невід'ємним цілим числом.`);
  }
  return value;
}
