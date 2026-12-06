export function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function csvLine(cells: readonly string[]): string {
  return cells.map((cell) => csvEscape(cell)).join(",");
}

export function resultCell(result: 0 | 1 | null): string {
  if (result === null) {
    return "null";
  }
  return String(result);
}

export function numberCell(value: number | null): string {
  if (value === null) {
    return "";
  }
  return String(value);
}
