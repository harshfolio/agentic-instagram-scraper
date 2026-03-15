import "dotenv/config";

import { discoverProfile } from "./discover.js";
import { extractPost } from "./extract.js";

function parseCount(args: string[]): number {
  const index = args.indexOf("--count");
  if (index === -1) {
    return 1;
  }

  const raw = args[index + 1];
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const handle = args[0]?.trim();

  if (!handle) {
    throw new Error("Usage: tsx src/spike.ts <handle> [--count N]");
  }

  const count = parseCount(args);
  const overallStartedAt = Date.now();
  const discovery = await discoverProfile(handle, count, process.env.X_IG_APP_ID ?? undefined);
  const posts: Awaited<ReturnType<typeof extractPost>>[] = [];

  for (const postRef of discovery.posts) {
    const extractOptions: {
      postUrl: string;
      cookie?: string;
      xIgAppId?: string;
    } = {
      postUrl: postRef.postUrl
    };

    if (process.env.INSTAGRAM_COOKIE) {
      extractOptions.cookie = process.env.INSTAGRAM_COOKIE;
    }

    if (process.env.X_IG_APP_ID) {
      extractOptions.xIgAppId = process.env.X_IG_APP_ID;
    }

    posts.push(
      await extractPost(postRef.shortcode, extractOptions)
    );
  }

  const methods = posts.reduce<Record<string, number>>((accumulator, post) => {
    accumulator[post.extractionMethod] = (accumulator[post.extractionMethod] ?? 0) + 1;
    return accumulator;
  }, {});

  const extractionTimes = posts.map((post) => post.extractionTimeMs);
  const avgExtractionTimeMs = extractionTimes.length > 0 ? Math.round(extractionTimes.reduce((sum, value) => sum + value, 0) / extractionTimes.length) : 0;

  const output = {
    handle: discovery.handle,
    discoveryMethod: discovery.method,
    discoveryTimeMs: discovery.timeMs,
    followerCount: discovery.followerCount,
    bio: discovery.bio,
    posts,
    summary: {
      totalTimeMs: Date.now() - overallStartedAt,
      postsExtracted: posts.length,
      avgExtractionTimeMs,
      methods
    }
  };

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ error: message }, null, 2)}\n`);
  process.exitCode = 1;
});
