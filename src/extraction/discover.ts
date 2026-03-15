import { chromium } from "playwright";

import { discoverProfile } from "../discover.js";
import type { AccountConfig, DiscoveredPostRef, ProfileDiscoveryResult } from "../core/types/domain.js";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";
const DEFAULT_APP_ID = "936619743392459";
const PAGE_SIZE = 12;
const MAX_PAGES = 8;
const REQUEST_RETRY_COUNT = 3;

interface ProfileTimelineEdge {
  node?: {
    shortcode?: string;
    is_video?: boolean;
    taken_at_timestamp?: number;
  };
}

interface FeedUserItem {
  code?: string;
  taken_at?: number;
  device_timestamp?: number;
  media_type?: number;
  product_type?: string;
  subtype_name_for_REST__?: string;
}

interface WebProfileInfoResponse {
  data?: {
    user?: {
      id?: string;
      biography?: string;
      edge_followed_by?: { count?: number };
      edge_owner_to_timeline_media?: {
        edges?: ProfileTimelineEdge[];
        page_info?: {
          has_next_page?: boolean;
          end_cursor?: string;
        };
      };
    };
  };
}

interface FeedUserResponse {
  items?: FeedUserItem[];
  more_available?: boolean;
  next_max_id?: string;
}

interface TimelineEntry {
  shortcode: string;
  postUrl: string;
  takenAtTimestamp: number;
}

function uniqueRefs(refs: DiscoveredPostRef[]): DiscoveredPostRef[] {
  const seen = new Set<string>();
  const unique: DiscoveredPostRef[] = [];

  for (const ref of refs) {
    const key = `${ref.shortcode}:${ref.postUrl}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(ref);
  }

  return unique;
}

function buildHeaders(xIgAppId?: string) {
  return {
    Accept: "*/*",
    Referer: "https://www.instagram.com/",
    "User-Agent": USER_AGENT,
    "X-ASBD-ID": "129477",
    "X-IG-App-ID": xIgAppId ?? DEFAULT_APP_ID,
    "X-Requested-With": "XMLHttpRequest"
  };
}

function buildPostUrl(handle: string, shortcode: string, isVideo: boolean): string {
  return `https://www.instagram.com/${handle}/${isVideo ? "reel" : "p"}/${shortcode}/`;
}

function normalizeProfileEdges(handle: string, edges: ProfileTimelineEdge[] | undefined): TimelineEntry[] {
  return (edges ?? [])
    .map((edge) => {
      const shortcode = edge.node?.shortcode;
      if (!shortcode) {
        return null;
      }
      const timestamp = edge.node?.taken_at_timestamp ?? 0;
      return {
        shortcode,
        postUrl: buildPostUrl(handle, shortcode, edge.node?.is_video ?? false),
        takenAtTimestamp: timestamp
      } satisfies TimelineEntry;
    })
    .filter((entry): entry is TimelineEntry => entry !== null);
}

function normalizeFeedItems(handle: string, items: FeedUserItem[] | undefined): TimelineEntry[] {
  return (items ?? [])
    .map((item) => {
      const shortcode = item.code;
      if (!shortcode) {
        return null;
      }
      const timestamp = item.taken_at ?? item.device_timestamp ?? 0;
      const isVideo = item.media_type === 2 || item.product_type === "clips" || item.subtype_name_for_REST__ === "XDTClipsMedia";
      return {
        shortcode,
        postUrl: buildPostUrl(handle, shortcode, isVideo),
        takenAtTimestamp: timestamp
      } satisfies TimelineEntry;
    })
    .filter((entry): entry is TimelineEntry => entry !== null);
}

function uniqueEntries(entries: TimelineEntry[]): TimelineEntry[] {
  const seen = new Set<string>();
  const unique: TimelineEntry[] = [];

  for (const entry of entries) {
    if (seen.has(entry.shortcode)) {
      continue;
    }
    seen.add(entry.shortcode);
    unique.push(entry);
  }

  return unique;
}

function sinceTimestamp(since: string | null): number | null {
  if (!since) {
    return null;
  }
  const parsed = new Date(since).getTime();
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

async function fetchWebProfile(handle: string, xIgAppId?: string): Promise<WebProfileInfoResponse | null> {
  const endpoints = [
    `https://i.instagram.com/api/v1/users/web_profile_info/?username=${handle}`,
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${handle}`
  ];

  for (const endpoint of endpoints) {
    for (let attempt = 0; attempt < REQUEST_RETRY_COUNT; attempt += 1) {
      const response = await fetch(endpoint, { headers: buildHeaders(xIgAppId) }).catch(() => null);
      if (!response?.ok) {
        continue;
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("json")) {
        continue;
      }
      try {
        return (await response.json()) as WebProfileInfoResponse;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  }

  return null;
}

async function fetchFeedPage(userId: string, maxId: string | null, xIgAppId?: string): Promise<FeedUserResponse | null> {
  const url = new URL(`https://i.instagram.com/api/v1/feed/user/${userId}/`);
  url.searchParams.set("count", String(PAGE_SIZE));
  if (maxId) {
    url.searchParams.set("max_id", maxId);
  }

  for (let attempt = 0; attempt < REQUEST_RETRY_COUNT; attempt += 1) {
    const response = await fetch(url, { headers: buildHeaders(xIgAppId) }).catch(() => null);
    if (!response?.ok) {
      continue;
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("json")) {
      continue;
    }

    try {
      return (await response.json()) as FeedUserResponse;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }

  return null;
}

function toProfileDiscoveryResult(input: {
  handle: string;
  followerCount: number | null;
  bio: string | null;
  entries: TimelineEntry[];
  startedAt: number;
  method: ProfileDiscoveryResult["method"];
}): ProfileDiscoveryResult {
  return {
    handle: input.handle,
    profileUrl: `https://www.instagram.com/${input.handle}/`,
    posts: input.entries.map((entry) => ({ shortcode: entry.shortcode, postUrl: entry.postUrl })),
    followerCount: input.followerCount,
    bio: input.bio,
    method: input.method,
    timeMs: Date.now() - input.startedAt
  };
}

async function discoverViaHttpPagination(account: AccountConfig, options: { count?: number | null; since?: string | null; xIgAppId?: string }): Promise<ProfileDiscoveryResult | null> {
  const startedAt = Date.now();
  const profile = await fetchWebProfile(account.handle, options.xIgAppId);
  const user = profile?.data?.user;
  const userId = user?.id;
  const firstPageEntries = normalizeProfileEdges(account.handle, user?.edge_owner_to_timeline_media?.edges);

  if (!userId || firstPageEntries.length === 0) {
    return null;
  }

  const collected = [...firstPageEntries];
  const targetCount = options.count ? Math.max(options.count, PAGE_SIZE) : null;
  const sinceTs = sinceTimestamp(options.since ?? null);
  let nextMaxId: string | null = null;
  let moreAvailable = true;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const unique = uniqueEntries(collected).sort((left, right) => right.takenAtTimestamp - left.takenAtTimestamp);

    if (targetCount && unique.length >= targetCount) {
      return toProfileDiscoveryResult({
        handle: account.handle,
        followerCount: user.edge_followed_by?.count ?? null,
        bio: user.biography ?? null,
        entries: unique.slice(0, targetCount),
        startedAt,
        method: "direct_http"
      });
    }

    if (!moreAvailable) {
      return toProfileDiscoveryResult({
        handle: account.handle,
        followerCount: user.edge_followed_by?.count ?? null,
        bio: user.biography ?? null,
        entries: sinceTs ? unique.filter((entry) => entry.takenAtTimestamp >= sinceTs) : unique,
        startedAt,
        method: "direct_http"
      });
    }

    if (page === 0) {
      nextMaxId = user.edge_owner_to_timeline_media?.page_info?.end_cursor ?? null;
      moreAvailable = user.edge_owner_to_timeline_media?.page_info?.has_next_page ?? false;
    }

    if (!nextMaxId) {
      return toProfileDiscoveryResult({
        handle: account.handle,
        followerCount: user.edge_followed_by?.count ?? null,
        bio: user.biography ?? null,
        entries: sinceTs ? unique.filter((entry) => entry.takenAtTimestamp >= sinceTs) : unique,
        startedAt,
        method: "direct_http"
      });
    }

    const feedPage = await fetchFeedPage(userId, nextMaxId, options.xIgAppId);
    if (!feedPage?.items?.length) {
      return toProfileDiscoveryResult({
        handle: account.handle,
        followerCount: user.edge_followed_by?.count ?? null,
        bio: user.biography ?? null,
        entries: sinceTs ? unique.filter((entry) => entry.takenAtTimestamp >= sinceTs) : unique,
        startedAt,
        method: "direct_http"
      });
    }

    const pageEntries = normalizeFeedItems(account.handle, feedPage.items);
    collected.push(...pageEntries);

    const pageNewest = Math.max(...pageEntries.map((entry) => entry.takenAtTimestamp));
    const pageOldest = Math.min(...pageEntries.map((entry) => entry.takenAtTimestamp));
    if (sinceTs && pageNewest < sinceTs && pageOldest < sinceTs) {
      const uniqueAfterStop = uniqueEntries(collected).sort((left, right) => right.takenAtTimestamp - left.takenAtTimestamp);
      return toProfileDiscoveryResult({
        handle: account.handle,
        followerCount: user.edge_followed_by?.count ?? null,
        bio: user.biography ?? null,
        entries: uniqueAfterStop.filter((entry) => entry.takenAtTimestamp >= sinceTs),
        startedAt,
        method: "direct_http"
      });
    }

    nextMaxId = feedPage.next_max_id ?? null;
    moreAvailable = feedPage.more_available ?? false;
  }

  const unique = uniqueEntries(collected).sort((left, right) => right.takenAtTimestamp - left.takenAtTimestamp);
  return toProfileDiscoveryResult({
    handle: account.handle,
    followerCount: user.edge_followed_by?.count ?? null,
    bio: user.biography ?? null,
    entries: sinceTs ? unique.filter((entry) => entry.takenAtTimestamp >= sinceTs) : targetCount ? unique.slice(0, targetCount) : unique,
    startedAt,
    method: "direct_http"
  });
}

async function discoverViaPlaywrightScroll(account: AccountConfig, options: { count?: number | null; xIgAppId?: string }, seeded: ProfileDiscoveryResult | null): Promise<ProfileDiscoveryResult> {
  const startedAt = Date.now();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ userAgent: USER_AGENT, viewport: { width: 1440, height: 1400 } });
  const profileUrl = `https://www.instagram.com/${account.handle}/`;

  try {
    await page.goto(profileUrl, { waitUntil: "commit", timeout: 120_000 });
    const collected: DiscoveredPostRef[] = seeded?.posts ? [...seeded.posts] : [];
    let stagnantIterations = 0;
    let previousCount = 0;
    const maxRefs = options.count ? Math.max(options.count, 12) : 160;

    for (let iteration = 0; iteration < 25; iteration += 1) {
      await page.waitForFunction(
        () => document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]').length > 0 || document.querySelector('meta[name="description"]') !== null,
        { timeout: 8_000 }
      ).catch(() => undefined);

      const batch = await page.evaluate(() =>
        Array.from(document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]'))
          .flatMap((anchor) => {
            if (!(anchor instanceof HTMLAnchorElement)) {
              return [];
            }
            const match = anchor.href.match(/\/(?:p|reel)\/([A-Za-z0-9_-]+)\//);
            if (!match?.[1]) {
              return [];
            }
            return [{ shortcode: match[1], postUrl: anchor.href }];
          })
      );

      collected.push(...batch);
      const unique = uniqueRefs(collected);
      if (unique.length >= maxRefs) {
        const metaDescription = await page.locator('meta[name="description"]').getAttribute("content").catch(() => seeded?.bio ?? null);
        return {
          handle: account.handle,
          profileUrl,
          posts: unique.slice(0, maxRefs),
          followerCount: seeded?.followerCount ?? null,
          bio: metaDescription,
          method: "playwright_scroll",
          timeMs: Date.now() - startedAt
        };
      }

      if (unique.length === previousCount) {
        stagnantIterations += 1;
      } else {
        stagnantIterations = 0;
      }
      previousCount = unique.length;
      if (stagnantIterations >= 3) {
        const metaDescription = await page.locator('meta[name="description"]').getAttribute("content").catch(() => seeded?.bio ?? null);
        return {
          handle: account.handle,
          profileUrl,
          posts: unique,
          followerCount: seeded?.followerCount ?? null,
          bio: metaDescription,
          method: "playwright_scroll",
          timeMs: Date.now() - startedAt
        };
      }

      await page.evaluate(() => window.scrollBy(0, window.innerHeight * 1.5));
      await page.waitForTimeout(1_000);
    }

    const metaDescription = await page.locator('meta[name="description"]').getAttribute("content").catch(() => seeded?.bio ?? null);
    return {
      handle: account.handle,
      profileUrl,
      posts: uniqueRefs(collected),
      followerCount: seeded?.followerCount ?? null,
      bio: metaDescription,
      method: "playwright_scroll",
      timeMs: Date.now() - startedAt
    };
  } finally {
    await page.close();
    await browser.close();
  }
}

export async function discoverPostRefsForAccount(account: AccountConfig, options: { count?: number | null; since?: string | null; xIgAppId?: string }): Promise<ProfileDiscoveryResult> {
  const direct = await discoverViaHttpPagination(account, options);
  if (direct) {
    return direct;
  }

  const seedCount = options.count ? Math.min(options.count, 12) : 12;
  const seeded = await discoverProfile(account.handle, seedCount, options.xIgAppId).catch(() => null);
  if (!options.since && options.count && options.count <= 12 && seeded) {
    return seeded;
  }

  return discoverViaPlaywrightScroll(account, options, seeded);
}
