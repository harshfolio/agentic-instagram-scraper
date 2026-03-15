import fs from "node:fs";

import { getEnv } from "../../core/config/env.js";
import type { AccountConfig, AccountSnapshot, PostMetricsSnapshot, ScoutRunSummary } from "../../core/types/domain.js";
import { getDatabase } from "../client.js";
import { ScoutRepository } from "../repositories/scout-repository.js";
import { discoverPostRefsForAccount } from "../../extraction/discover.js";
import { extractPost } from "../../extraction/extract.js";
import { analyzePostWithAi } from "../../analysis/analyze-post.js";

async function retry<T>(work: () => Promise<T>, attempts: number): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  throw lastError;
}

function isBeforeSince(postedAt: string | null, since: string | null): boolean {
  if (!postedAt || !since) {
    return false;
  }
  return new Date(postedAt).getTime() < new Date(since).getTime();
}

function shouldFreeze(postedAt: string | null, freezeDays: number, now: Date): boolean {
  if (!postedAt) {
    return false;
  }
  const ageMs = now.getTime() - new Date(postedAt).getTime();
  return ageMs > freezeDays * 24 * 60 * 60 * 1000;
}

function loadAccounts(accountsFile: string | null, freeHandles: string[], ownerHandle: string | null, ownerLabel: string | null): AccountConfig[] {
  const resolvedAccountsFile = accountsFile ?? "./config/accounts.benchmark-default.json";
  const fileConfig = JSON.parse(fs.readFileSync(resolvedAccountsFile, "utf8")) as {
    ownerAccount: AccountConfig | null;
    benchmarkAccounts: AccountConfig[];
  };

  const accounts = [...fileConfig.benchmarkAccounts];
  if (freeHandles.length > 0) {
    return freeHandles.map((handle) => ({ handle, label: handle, role: "benchmark" as const }));
  }
  if (ownerHandle) {
    accounts.unshift({
      handle: ownerHandle,
      label: ownerLabel ?? ownerHandle,
      role: "owner",
      category: "owner"
    });
  } else if (fileConfig.ownerAccount) {
    accounts.unshift(fileConfig.ownerAccount);
  }
  return accounts;
}

export async function runScoutIngestion(options: { handles: string[]; accountsFile: string | null; ownerHandle: string | null; ownerLabel: string | null; since: string | null; count: number | null; analyze: boolean; freezeDays: number; dbPath: string | null; }): Promise<ScoutRunSummary> {
  const env = getEnv();
  const db = getDatabase(options.dbPath);
  const repository = new ScoutRepository(db);
  const startedAt = new Date().toISOString();
  const runId = repository.createRun("scout", startedAt);
  const accounts = loadAccounts(options.accountsFile, options.handles, options.ownerHandle, options.ownerLabel);
  const summary: ScoutRunSummary = {
    runId,
    startedAt,
    finishedAt: startedAt,
    accountsProcessed: 0,
    postsDiscovered: 0,
    postsExtracted: 0,
    postsAnalyzed: 0,
    frozenPostsSkipped: 0
  };

  try {
    for (const account of accounts) {
      const discoveredAt = new Date().toISOString();
      repository.upsertAccount(account, discoveredAt);
      const discoveryOptions: { count?: number | null; since?: string | null; xIgAppId?: string } = {};
      if (options.count !== null) {
        discoveryOptions.count = options.count;
      }
      if (options.since !== null) {
        discoveryOptions.since = options.since;
      }
      if (env.X_IG_APP_ID) {
        discoveryOptions.xIgAppId = env.X_IG_APP_ID;
      }
      const discovery = await discoverPostRefsForAccount(account, discoveryOptions);
      summary.accountsProcessed += 1;
      summary.postsDiscovered += discovery.posts.length;
      const accountSnapshot: AccountSnapshot = {
        handle: account.handle,
        followerCount: discovery.followerCount,
        bio: discovery.bio,
        profilePicUrl: null,
        capturedAt: discoveredAt
      };
      repository.insertAccountSnapshot(accountSnapshot);

      for (const postRef of discovery.posts) {
        const existing = repository.getPost(postRef.shortcode);
        const now = new Date();
        if (existing?.posted_at && shouldFreeze(existing.posted_at, options.freezeDays, now) && repository.getLatestMetricsSnapshotTime(postRef.shortcode)) {
          summary.frozenPostsSkipped += 1;
          continue;
        }

        const extractOptions: { postUrl: string; cookie?: string; xIgAppId?: string } = {
          postUrl: postRef.postUrl
        };
        if (env.INSTAGRAM_COOKIE) {
          extractOptions.cookie = env.INSTAGRAM_COOKIE;
        }
        if (env.X_IG_APP_ID) {
          extractOptions.xIgAppId = env.X_IG_APP_ID;
        }
        let extractedPost: Awaited<ReturnType<typeof extractPost>>;
        try {
          extractedPost = await retry(() => extractPost(postRef.shortcode, extractOptions), 3);
        } catch (error) {
          process.stderr.write(`${JSON.stringify({ warning: "extract_post_failed", handle: account.handle, shortcode: postRef.shortcode, error: error instanceof Error ? error.message : String(error) })}\n`);
          continue;
        }

        if (isBeforeSince(extractedPost.postedAt, options.since)) {
          continue;
        }

        repository.upsertPost(account.handle, extractedPost);
        summary.postsExtracted += 1;

        const metricsSnapshot: PostMetricsSnapshot = {
          shortcode: extractedPost.shortcode,
          likes: extractedPost.likes,
          comments: extractedPost.comments,
          views: extractedPost.views,
          capturedAt: extractedPost.extractedAt
        };
        repository.insertMetricsSnapshot(metricsSnapshot);

        if (options.analyze && !repository.hasAnalysis(extractedPost.shortcode, "v2")) {
          const mediaUrl = extractedPost.thumbnailUrl ?? extractedPost.media.find((media) => media.type === "image")?.url ?? null;
          const analysis = await analyzePostWithAi({
            shortcode: extractedPost.shortcode,
            caption: extractedPost.caption,
            mediaUrl
          });
          if (analysis) {
            repository.saveAnalysis(analysis.record);
            summary.postsAnalyzed += 1;
          }
        }
      }
    }

    summary.finishedAt = new Date().toISOString();
    repository.finishRun(summary, "success", null);
    return summary;
  } catch (error) {
    summary.finishedAt = new Date().toISOString();
    repository.finishRun(summary, "failed", error instanceof Error ? error.message : String(error));
    throw error;
  }
}
