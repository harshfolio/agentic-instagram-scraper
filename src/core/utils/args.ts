export function parseFlagValue(args: string[], flag: string): string | null {
  const index = args.indexOf(flag);
  if (index === -1) {
    return null;
  }

  const value = args[index + 1];
  return value ? value.trim() : null;
}

export function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

export function parseNumberFlag(args: string[], flag: string): number | null {
  const raw = parseFlagValue(args, flag);
  if (!raw) {
    return null;
  }

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseFreeArgs(args: string[]): string[] {
  const flagsWithValues = new Set(["--count", "--since", "--accounts", "--owner-handle", "--owner-label", "--db-path", "--freeze-days", "--port"]);
  const freeArgs: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const current = args[index] ?? "";
    if (current.startsWith("--")) {
      if (flagsWithValues.has(current)) {
        index += 1;
      }
      continue;
    }
    freeArgs.push(current);
  }

  return freeArgs;
}
