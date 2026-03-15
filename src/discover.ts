import { chromium } from "playwright";

import type { DiscoveredPostRef, ProfileDiscoveryResult } from "./types.js";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";
const DEFAULT_APP_ID = "936619743392459";
const PROFILE_RESPONSE_TIMEOUT_MS = 12_000;
const PROFILE_READY_TIMEOUT_MS = 8_000;

function normalizeHandle(handle: string): string {
  return handle.replace(/^@/, "").trim().toLowerCase();
}

function extractShortcodeFromUrl(postUrl: string): string | null {
  const match = postUrl.match(/\/(?:p|reel)\/([A-Za-z0-9_-]+)\//);
  return match?.[1] ?? null;
}

function dedupePostRefs(postRefs: DiscoveredPostRef[]): DiscoveredPostRef[] {
  const seen = new Set<string>();
  const unique: DiscoveredPostRef[] = [];

  for (const postRef of postRefs) {
    const key = `${postRef.shortcode}|${postRef.postUrl}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(postRef);
  }

  return unique;
}

function parseCompactNumber(value: string | undefined | null): number | null {
  if (!value) {
    return null;
  }

  const normalized = value.replace(/,/g, "").trim().toLowerCase();
  const match = normalized.match(/^(\d+(?:\.\d+)?)([km])?$/);
  if (!match) {
    return null;
  }

  const numeric = Number.parseFloat(match[1] ?? "");
  if (!Number.isFinite(numeric)) {
    return null;
  }

  const suffix = match[2];
  if (suffix === "k") {
    return Math.round(numeric * 1_000);
  }
  if (suffix === "m") {
    return Math.round(numeric * 1_000_000);
  }
  return Math.round(numeric);
}

function parseFollowerCount(metaDescription: string | null): number | null {
  if (!metaDescription) {
    return null;
  }

  const match = metaDescription.match(/([\d.,]+[km]?)\s+Followers/i);
  return parseCompactNumber(match?.[1] ?? null);
}

function parseBio(metaDescription: string | null): string | null {
  if (!metaDescription) {
    return null;
  }

  const parts = metaDescription.split(" - ");
  return parts.length >= 2 ? parts.slice(1).join(" - ").trim() || null : null;
}

function postRefsFromProfileApi(handle: string, profileResponse: unknown, count: number): DiscoveredPostRef[] {
  const nodes =
    typeof profileResponse === "object" && profileResponse !== null
      ? (profileResponse as {
          data?: {
            user?: {
              edge_owner_to_timeline_media?: { edges?: Array<{ node?: { shortcode?: string; is_video?: boolean; taken_at_timestamp?: number } }> };
            };
          };
        }).data?.user
          ?.edge_owner_to_timeline_media?.edges ?? []
      : [];

  return nodes
    .map((edge) => ({ shortcode: edge.node?.shortcode, isVideo: edge.node?.is_video ?? false, takenAtTimestamp: edge.node?.taken_at_timestamp ?? 0 }))
    .filter((entry): entry is { shortcode: string; isVideo: boolean; takenAtTimestamp: number } => typeof entry.shortcode === "string" && entry.shortcode.length > 0)
    .sort((left, right) => right.takenAtTimestamp - left.takenAtTimestamp)
    .slice(0, count)
    .map((entry) => ({
      shortcode: entry.shortcode,
      postUrl: `https://www.instagram.com/${handle}/${entry.isVideo ? "reel" : "p"}/${entry.shortcode}/`
    }));
}

async function tryDirectHttpDiscovery(handle: string, count: number, xIgAppId: string): Promise<ProfileDiscoveryResult | null> {
  const startedAt = Date.now();
  const profileUrl = `https://www.instagram.com/${handle}/`;
  const endpoints = [
    `https://i.instagram.com/api/v1/users/web_profile_info/?username=${handle}`,
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${handle}`
  ];

  for (const endpoint of endpoints) {
    const response = await fetch(endpoint, {
      headers: {
        Accept: "*/*",
        Referer: "https://www.instagram.com/",
        "User-Agent": DEFAULT_USER_AGENT,
        "X-ASBD-ID": "129477",
        "X-IG-App-ID": xIgAppId,
        "X-Requested-With": "XMLHttpRequest"
      }
    }).catch(() => null);

    if (!response || !response.ok) {
      continue;
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("json")) {
      continue;
    }

    const payload = (await response.json()) as {
      data?: {
        user?: {
          biography?: string;
          edge_followed_by?: { count?: number };
          edge_owner_to_timeline_media?: { edges?: Array<{ node?: { shortcode?: string; is_video?: boolean; taken_at_timestamp?: number } }> };
        };
      };
    };
    const posts = postRefsFromProfileApi(handle, payload, count);

    if (posts.length === 0) {
      continue;
    }

    return {
      handle,
      profileUrl,
      posts,
      followerCount: payload.data?.user?.edge_followed_by?.count ?? null,
      bio: payload.data?.user?.biography ?? null,
      method: "direct_http",
      timeMs: Date.now() - startedAt
    };
  }

  return null;
}

export async function discoverProfile(handleInput: string, count = 1, xIgAppId = DEFAULT_APP_ID): Promise<ProfileDiscoveryResult> {
  const handle = normalizeHandle(handleInput);
  const profileUrl = `https://www.instagram.com/${handle}/`;
  const cappedCount = Math.max(1, Math.min(count, 12));
  const directHttpResult = await tryDirectHttpDiscovery(handle, cappedCount, xIgAppId);
  if (directHttpResult) {
    return directHttpResult;
  }

  const startedAt = Date.now();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ userAgent: DEFAULT_USER_AGENT, viewport: { width: 1440, height: 1200 } });

  try {
    let profilePayload: {
      data?: {
        user?: {
          biography?: string;
          edge_followed_by?: { count?: number };
          edge_owner_to_timeline_media?: { edges?: Array<{ node?: { shortcode?: string } }> };
        };
      };
    } | null = null;

    const responsePromise = page
      .waitForResponse(
        (response) => response.url().includes(`/api/v1/users/web_profile_info/?username=${handle}`) && response.status() === 200,
        { timeout: PROFILE_RESPONSE_TIMEOUT_MS }
      )
      .then(async (response) => {
        const contentType = response.headers()["content-type"] ?? "";
        if (!contentType.includes("json")) {
          return null;
        }
        return (await response.json()) as typeof profilePayload;
      })
      .catch(() => null);

    await page.goto(profileUrl, { waitUntil: "commit", timeout: 120_000 });
    await page
      .waitForFunction(
        () =>
          document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]').length > 0 ||
          document.querySelector('meta[name="description"]') !== null,
        { timeout: PROFILE_READY_TIMEOUT_MS }
      )
      .catch(() => undefined);
    profilePayload = await responsePromise;

    if (profilePayload) {
      const posts = postRefsFromProfileApi(handle, profilePayload, cappedCount);
      if (posts.length > 0) {
        return {
          handle,
          profileUrl,
          posts,
          followerCount: profilePayload.data?.user?.edge_followed_by?.count ?? null,
          bio: profilePayload.data?.user?.biography ?? null,
          method: "playwright_api",
          timeMs: Date.now() - startedAt
        };
      }
    }

    const domData = await page.evaluate((limit) => {
      const anchors = Array.from(document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]'));
      const posts: Array<{ shortcode: string; postUrl: string }> = [];
      for (const anchor of anchors) {
        if (!(anchor instanceof HTMLAnchorElement)) {
          continue;
        }
        const match = anchor.href.match(/\/(?:p|reel)\/([A-Za-z0-9_-]+)\//);
        const shortcode = match?.[1];
        if (!shortcode) {
          continue;
        }
        posts.push({ shortcode, postUrl: anchor.href });
        if (posts.length >= limit) {
          break;
        }
      }
      const metaDescription = document.querySelector('meta[name="description"]')?.getAttribute("content") ?? null;
      return { posts, metaDescription };
    }, cappedCount);

    const posts = dedupePostRefs(domData.posts);
    if (posts.length === 0) {
      throw new Error(`Unable to discover posts for @${handle}`);
    }

    return {
      handle,
      profileUrl,
      posts,
      followerCount: parseFollowerCount(domData.metaDescription),
      bio: parseBio(domData.metaDescription),
      method: "playwright_dom",
      timeMs: Date.now() - startedAt
    };
  } finally {
    await page.close();
    await browser.close();
  }
}

export async function discoverLatestPosts(handle: string, count = 1): Promise<string[]> {
  const result = await discoverProfile(handle, count);
  return result.posts.map((post) => post.shortcode);
}

export function postUrlFromShortcode(postUrl: string): string {
  const shortcode = extractShortcodeFromUrl(postUrl);
  if (!shortcode) {
    return postUrl;
  }
  return shortcode;
}
