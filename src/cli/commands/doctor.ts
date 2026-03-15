import fs from "node:fs";

import { getEnv } from "../../core/config/env.js";
import { parseFlagValue } from "../../core/utils/args.js";
import { getDefaultDatabasePath } from "../../core/config/paths.js";

export async function runDoctorCommand(args: string[]): Promise<void> {
  const env = getEnv();
  const dbPath = parseFlagValue(args, "--db-path") ?? env.INSTAGRAM_SCOUT_DB_PATH ?? getDefaultDatabasePath();
  process.stdout.write(`${JSON.stringify({
    dbPath,
    dbExists: fs.existsSync(dbPath),
    hasOpenAiKey: Boolean(env.OPENAI_API_KEY),
    hasCookie: Boolean(env.INSTAGRAM_COOKIE),
    hasXIgAppId: Boolean(env.X_IG_APP_ID),
    headless: env.INSTAGRAM_HEADLESS ?? "true"
  }, null, 2)}\n`);
}
