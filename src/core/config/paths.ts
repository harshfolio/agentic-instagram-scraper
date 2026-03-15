import os from "node:os";
import path from "node:path";
import fs from "node:fs";

export function getDefaultDataDirectory(): string {
  return path.join(os.homedir(), ".instagram-scout");
}

export function ensureDirectory(directoryPath: string): string {
  fs.mkdirSync(directoryPath, { recursive: true });
  return directoryPath;
}

export function getDefaultDatabasePath(): string {
  return path.join(getDefaultDataDirectory(), "scout.db");
}

export function getUiDirectory(): string {
  return path.join(process.cwd(), "ui");
}
