export function validator(file: string) {
  function fail(message: string): never {
    throw new Error(`${file}: ${message}`);
  }

  function table(value: unknown, name: string, keys?: string[]) {
    if (
      !value || typeof value !== "object" || Array.isArray(value) ||
      value instanceof Date
    ) {
      fail(`${name} must be a table`);
    }
    for (const key of Object.keys(value)) {
      if (keys && !keys.includes(key)) fail(`unknown key ${key} in ${name}`);
    }
    return value as Record<string, unknown>;
  }

  function positive(row: Record<string, unknown>, key: string) {
    const value = row[key];
    if (
      typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0
    ) fail(key + " must be a positive integer");
    return value;
  }
  function choice(
    row: Record<string, unknown>,
    key: string,
    options: string[],
  ) {
    const value = row[key];
    if (typeof value !== "string" || !options.includes(value)) {
      fail(key + " must be one of " + options.join(", "));
    }
    return value;
  }
  return { fail, table, positive, choice };
}
