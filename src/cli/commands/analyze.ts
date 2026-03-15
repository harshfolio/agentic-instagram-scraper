import { getEnv } from "../../core/config/env.js";
import { parseFlagValue, parseNumberFlag } from "../../core/utils/args.js";
import { getDatabase } from "../../db/client.js";
import { ScoutRepository } from "../../db/repositories/scout-repository.js";
import { analyzePostWithAi } from "../../analysis/analyze-post.js";

export async function runAnalyzeCommand(args: string[]): Promise<void> {
  const env = getEnv();
  const db = getDatabase(parseFlagValue(args, "--db-path") ?? env.INSTAGRAM_SCOUT_DB_PATH ?? null);
  const repository = new ScoutRepository(db);
  const limit = parseNumberFlag(args, "--limit") ?? 20;
  const pending = repository.getPostsPendingAnalysis(limit);
  let analyzed = 0;

  for (const post of pending) {
    const analysis = await analyzePostWithAi({
      shortcode: post.shortcode,
      caption: post.caption,
      mediaUrl: post.thumbnail_url
    });
    if (analysis) {
      repository.saveAnalysis(analysis.record);
      analyzed += 1;
    }
  }

  process.stdout.write(`${JSON.stringify({ analyzed, pending: pending.length }, null, 2)}\n`);
}
