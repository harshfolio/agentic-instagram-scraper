import { getEnv } from "../../core/config/env.js";
import { parseFlagValue, parseFreeArgs, parseNumberFlag, hasFlag } from "../../core/utils/args.js";
import { runScoutIngestion } from "../../db/services/ingest-run.js";

export async function runScoutCommand(args: string[]): Promise<void> {
  const env = getEnv();
  const summary = await runScoutIngestion({
    handles: parseFreeArgs(args),
    accountsFile: parseFlagValue(args, "--accounts"),
    ownerHandle: parseFlagValue(args, "--owner-handle") ?? env.DEFAULT_OWNER_HANDLE ?? null,
    ownerLabel: parseFlagValue(args, "--owner-label") ?? env.DEFAULT_OWNER_LABEL ?? null,
    since: parseFlagValue(args, "--since") ?? env.DEFAULT_SINCE_DATE ?? null,
    count: parseNumberFlag(args, "--count"),
    analyze: hasFlag(args, "--no-analyze") ? false : true,
    freezeDays: parseNumberFlag(args, "--freeze-days") ?? Number.parseInt(env.DEFAULT_FREEZE_DAYS ?? "7", 10),
    dbPath: parseFlagValue(args, "--db-path") ?? env.INSTAGRAM_SCOUT_DB_PATH ?? null
  });

  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}
