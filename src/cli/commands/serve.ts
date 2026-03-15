import { getEnv } from "../../core/config/env.js";
import { parseFlagValue, parseNumberFlag } from "../../core/utils/args.js";
import { startServer } from "../../server/index.js";

export async function runServeCommand(args: string[]): Promise<void> {
  const env = getEnv();
  const requestedPort = parseNumberFlag(args, "--port");
  const { port } = await startServer(parseFlagValue(args, "--db-path") ?? env.INSTAGRAM_SCOUT_DB_PATH ?? null, requestedPort);
  process.stdout.write(`Instagram Scout UI running at http://127.0.0.1:${port}\n`);
}
