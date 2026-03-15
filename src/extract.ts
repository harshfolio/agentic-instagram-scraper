import { chromium, type Page } from "playwright";

import type { ExtractedPost, ExtractedPostMedia, ExtractedPostMusicInfo, ExtractedPostOwner, ExtractPostOptions, ExtractedPostType } from "./types.js";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";
const DEFAULT_APP_ID = "936619743392459";
const GRAPHQL_DOC_IDS = ["8845758582119845", "10015901848480474"];
const PLAYWRIGHT_READY_TIMEOUT_MS = 8_000;

interface InstagramMediaCandidate {
  url?: string;
  width?: number;
  height?: number;
}

interface InstagramVideoCandidate extends InstagramMediaCandidate {}

interface InstagramOwnerLike {
  username?: string;
  full_name?: string;
  is_verified?: boolean;
  edge_followed_by?: { count?: number };
  follower_count?: number;
  profile_pic_url?: string;
}

interface InstagramLocationLike {
  name?: string;
}

interface InstagramMusicLike {
  artist_name?: string;
  song_name?: string;
}

interface InstagramItemLike {
  code?: string;
  taken_at?: number;
  taken_at_timestamp?: number;
  like_count?: number;
  comment_count?: number;
  view_count?: number;
  play_count?: number;
  video_view_count?: number;
  video_play_count?: number;
  video_duration?: number;
  caption?: { text?: string };
  edge_media_to_caption?: { edges?: Array<{ node?: { text?: string } }> };
  image_versions2?: { candidates?: InstagramMediaCandidate[] };
  display_resources?: InstagramMediaCandidate[];
  display_url?: string;
  video_versions?: InstagramVideoCandidate[];
  video_url?: string;
  carousel_media?: InstagramItemLike[];
  edge_sidecar_to_children?: { edges?: Array<{ node?: InstagramItemLike }> };
  user?: InstagramOwnerLike;
  owner?: InstagramOwnerLike;
  location?: InstagramLocationLike | null;
  clips_music_attribution_info?: InstagramMusicLike | null;
  music_metadata?: { music_info?: InstagramMusicLike | null } | null;
  product_type?: string;
  media_type?: number;
  thumbnail_src?: string;
}

function toIsoFromUnix(timestamp: number | null | undefined): string | null {
  if (!timestamp || !Number.isFinite(timestamp)) {
    return null;
  }

  return new Date(timestamp * 1000).toISOString();
}

function cleanText(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function parseCompactNumber(value: string | null | undefined): number | null {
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

function extractCountsFromMetaDescription(metaDescription: string | null): { likes: number | null; comments: number | null } {
  if (!metaDescription) {
    return { likes: null, comments: null };
  }

  const likeMatch = metaDescription.match(/([\d.,]+[km]?)\s+likes?/i);
  const commentMatch = metaDescription.match(/([\d.,]+[km]?)\s+comments?/i);

  return {
    likes: parseCompactNumber(likeMatch?.[1] ?? null),
    comments: parseCompactNumber(commentMatch?.[1] ?? null)
  };
}

function extractPostedAtFromMetaDescription(metaDescription: string | null): string | null {
  if (!metaDescription) {
    return null;
  }

  const match = metaDescription.match(/on\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/i);
  if (!match?.[1]) {
    return null;
  }

  const parsed = Date.parse(match[1]);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function extractCaptionFromMetaDescription(metaDescription: string | null): string | null {
  if (!metaDescription) {
    return null;
  }

  const match = metaDescription.match(/:\s*"([\s\S]*)"\.?\s*$/);
  return cleanText(match?.[1] ?? null);
}

function normalizeOwner(ownerLike: InstagramOwnerLike | null | undefined): ExtractedPostOwner | null {
  if (!ownerLike?.username) {
    return null;
  }

  return {
    username: ownerLike.username,
    fullName: ownerLike.full_name ?? ownerLike.username,
    isVerified: ownerLike.is_verified ?? false,
    followerCount: ownerLike.edge_followed_by?.count ?? ownerLike.follower_count ?? null,
    profilePicUrl: ownerLike.profile_pic_url ?? null
  };
}

function normalizeMusic(musicLike: InstagramMusicLike | null | undefined): ExtractedPostMusicInfo | null {
  if (!musicLike?.artist_name && !musicLike?.song_name) {
    return null;
  }

  return {
    artistName: musicLike.artist_name ?? "",
    songName: musicLike.song_name ?? ""
  };
}

function uniqueMedia(media: ExtractedPostMedia[]): ExtractedPostMedia[] {
  const seen = new Set<string>();
  const unique: ExtractedPostMedia[] = [];

  for (const item of media) {
    if (!item.url || seen.has(item.url)) {
      continue;
    }
    seen.add(item.url);
    unique.push(item);
  }

  return unique;
}

function bestCandidate(candidates: InstagramMediaCandidate[] | undefined): InstagramMediaCandidate | null {
  if (!candidates || candidates.length === 0) {
    return null;
  }

  return [...candidates].sort((left, right) => {
    const leftArea = (left.width ?? 0) * (left.height ?? 0);
    const rightArea = (right.width ?? 0) * (right.height ?? 0);
    return rightArea - leftArea;
  })[0] ?? null;
}

function normalizeMediaFromChild(item: InstagramItemLike): ExtractedPostMedia[] {
  const media: ExtractedPostMedia[] = [];
  const bestImage = bestCandidate(item.image_versions2?.candidates) ?? bestCandidate(item.display_resources);
  const bestVideo = bestCandidate(item.video_versions);

  if (bestVideo?.url) {
    media.push({
      url: bestVideo.url,
      width: bestVideo.width ?? 0,
      height: bestVideo.height ?? 0,
      type: "video"
    });
  } else if (item.video_url) {
    media.push({
      url: item.video_url,
      width: bestImage?.width ?? 0,
      height: bestImage?.height ?? 0,
      type: "video"
    });
  } else if (bestImage?.url) {
    media.push({
      url: bestImage.url,
      width: bestImage.width ?? 0,
      height: bestImage.height ?? 0,
      type: "image"
    });
  } else if (item.display_url) {
    media.push({
      url: item.display_url,
      width: bestImage?.width ?? 0,
      height: bestImage?.height ?? 0,
      type: "image"
    });
  }

  return media;
}

function detectPostType(item: InstagramItemLike, metaVideoUrl: string | null): ExtractedPostType {
  if (item.carousel_media?.length || item.edge_sidecar_to_children?.edges?.length) {
    return "carousel";
  }
  if (item.video_versions?.length || item.video_url || metaVideoUrl || item.product_type === "clips" || item.media_type === 2) {
    return "video";
  }
  if (item.image_versions2?.candidates?.length || item.display_resources?.length || item.display_url || item.media_type === 1) {
    return "image";
  }
  return "unknown";
}

function collectMedia(item: InstagramItemLike): ExtractedPostMedia[] {
  const sidecarItems =
    item.carousel_media ??
    item.edge_sidecar_to_children?.edges
      ?.map((edge) => edge.node)
      .filter((child): child is InstagramItemLike => child !== undefined) ??
    [];
  if (sidecarItems.length > 0) {
    return uniqueMedia(sidecarItems.flatMap((child) => normalizeMediaFromChild(child)));
  }
  return uniqueMedia(normalizeMediaFromChild(item));
}

function findNestedValue(value: unknown, predicate: (candidate: unknown) => boolean): unknown | null {
  if (predicate(value)) {
    return value;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findNestedValue(entry, predicate);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }

  if (typeof value === "object" && value !== null) {
    for (const nested of Object.values(value)) {
      const found = findNestedValue(nested, predicate);
      if (found !== null) {
        return found;
      }
    }
  }

  return null;
}

function buildPostUrlFromShortcode(shortcode: string, fallbackPostUrl?: string): string {
  if (fallbackPostUrl) {
    return fallbackPostUrl;
  }
  return `https://www.instagram.com/p/${shortcode}/`;
}

function normalizePostFromItem(item: InstagramItemLike, fallback: { shortcode: string; postUrl?: string; metaDescription: string | null; metaImageUrl: string | null; metaVideoUrl: string | null; extractionMethod: ExtractedPost["extractionMethod"]; extractionTimeMs: number }): ExtractedPost {
  const shortcode = item.code ?? fallback.shortcode;
  const caption = cleanText(item.caption?.text ?? item.edge_media_to_caption?.edges?.[0]?.node?.text) ?? extractCaptionFromMetaDescription(fallback.metaDescription);
  const countsFromMeta = extractCountsFromMetaDescription(fallback.metaDescription);
  const media = collectMedia(item);
  const owner = normalizeOwner(item.user ?? item.owner);
  const bestVideo = bestCandidate(item.video_versions);
  const bestImage = bestCandidate(item.image_versions2?.candidates) ?? bestCandidate(item.display_resources);
  const thumbnailUrl = item.thumbnail_src ?? bestImage?.url ?? fallback.metaImageUrl;
  const videoUrl = bestVideo?.url ?? item.video_url ?? fallback.metaVideoUrl;

  return {
    shortcode,
    postUrl: buildPostUrlFromShortcode(shortcode, fallback.postUrl),
    postType: detectPostType(item, fallback.metaVideoUrl),
    caption,
    postedAt: toIsoFromUnix(item.taken_at ?? item.taken_at_timestamp) ?? extractPostedAtFromMetaDescription(fallback.metaDescription),
    likes: item.like_count ?? countsFromMeta.likes,
    comments: item.comment_count ?? countsFromMeta.comments,
    views: item.view_count ?? item.play_count ?? item.video_view_count ?? item.video_play_count ?? null,
    owner,
    media: media.length > 0 ? media : fallback.metaImageUrl ? [{ url: fallback.metaImageUrl, width: 0, height: 0, type: "image" }] : videoUrl ? [{ url: videoUrl, width: 0, height: 0, type: "video" }] : [],
    videoUrl,
    videoDuration: item.video_duration ?? null,
    thumbnailUrl,
    location: item.location?.name ?? null,
    musicInfo: normalizeMusic(item.clips_music_attribution_info ?? item.music_metadata?.music_info),
    extractedAt: new Date().toISOString(),
    extractionMethod: fallback.extractionMethod,
    extractionTimeMs: fallback.extractionTimeMs
  };
}

function emptyPost(shortcode: string, postUrl: string | undefined, extractionMethod: ExtractedPost["extractionMethod"], extractionTimeMs: number, metaDescription: string | null, metaImageUrl: string | null, metaVideoUrl: string | null): ExtractedPost {
  const counts = extractCountsFromMetaDescription(metaDescription);
  return {
    shortcode,
    postUrl: buildPostUrlFromShortcode(shortcode, postUrl),
    postType: metaVideoUrl ? "video" : metaImageUrl ? "image" : "unknown",
    caption: extractCaptionFromMetaDescription(metaDescription),
    postedAt: extractPostedAtFromMetaDescription(metaDescription),
    likes: counts.likes,
    comments: counts.comments,
    views: null,
    owner: null,
    media: metaVideoUrl ? [{ url: metaVideoUrl, width: 0, height: 0, type: "video" }] : metaImageUrl ? [{ url: metaImageUrl, width: 0, height: 0, type: "image" }] : [],
    videoUrl: metaVideoUrl,
    videoDuration: null,
    thumbnailUrl: metaImageUrl,
    location: null,
    musicInfo: null,
    extractedAt: new Date().toISOString(),
    extractionMethod,
    extractionTimeMs
  };
}

function postTypeFromMedia(media: ExtractedPostMedia[], metaVideoUrl: string | null): ExtractedPostType {
  if (media.some((item) => item.type === "video") || metaVideoUrl) {
    return "video";
  }
  if (media.length > 1) {
    return "carousel";
  }
  if (media.length === 1) {
    return "image";
  }
  return "unknown";
}

async function parseResponseJson(response: Response): Promise<unknown | null> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("json") && !contentType.includes("javascript")) {
    return null;
  }
  return response.json().catch(() => null);
}

async function collectVisibleDomMedia(page: Page): Promise<ExtractedPostMedia[]> {
  const domMedia = await page.evaluate(() =>
    Array.from(document.querySelectorAll("main img, main video"))
      .map((element) => {
        if (element instanceof HTMLVideoElement) {
          return {
            url: element.currentSrc || element.src || null,
            width: Math.round(element.videoWidth || element.clientWidth || 0),
            height: Math.round(element.videoHeight || element.clientHeight || 0),
            type: "video" as const,
            alt: null
          };
        }

        if (element instanceof HTMLImageElement) {
          return {
            url: element.currentSrc || element.src || null,
            width: Math.round(element.naturalWidth || element.width || 0),
            height: Math.round(element.naturalHeight || element.height || 0),
            type: "image" as const,
            alt: element.alt || null
          };
        }

        return null;
      })
      .flatMap((item) => {
        if (!item?.url || item.alt?.includes("profile picture") || item.url.includes("/t51.2885-19/")) {
          return [];
        }

        return [item];
      })
  );

  const firstDescriptiveAlt = domMedia.find((item) => item.type === "image" && typeof item.alt === "string" && item.alt.length > 0)?.alt ?? null;
  const filteredDomMedia = firstDescriptiveAlt
    ? domMedia.filter((item) => item.type !== "image" || !item.alt || item.alt.startsWith(firstDescriptiveAlt.split("May be")[0]?.trim() ?? firstDescriptiveAlt))
    : domMedia;
  const normalizedDomMedia = filteredDomMedia.reduce<ExtractedPostMedia[]>((accumulator, item) => {
    if (typeof item.url !== "string") {
      return accumulator;
    }

    accumulator.push({
      url: item.url,
      width: item.width,
      height: item.height,
      type: item.type
    });
    return accumulator;
  }, []);

  return uniqueMedia(normalizedDomMedia);
}

async function collectCarouselDomMedia(page: Page): Promise<ExtractedPostMedia[]> {
  const collected: ExtractedPostMedia[] = [];

  for (let step = 0; step < 10; step += 1) {
    collected.push(...(await collectVisibleDomMedia(page)));

    const nextButton = page.locator('button[aria-label="Next"]').first();
    const hasNext = await nextButton.isVisible().catch(() => false);
    if (!hasNext) {
      break;
    }

    const clicked = await page.evaluate(() => {
      const button = document.querySelector('button[aria-label="Next"]');
      if (!(button instanceof HTMLElement)) {
        return false;
      }
      button.click();
      return true;
    });
    if (!clicked) {
      break;
    }
    await page.waitForTimeout(700);
  }

  return uniqueMedia(collected);
}

export async function extractPostGraphQL(shortcode: string, xIgAppId = DEFAULT_APP_ID): Promise<ExtractedPost | null> {
  const startedAt = Date.now();
  for (const docId of GRAPHQL_DOC_IDS) {
    const body = new URLSearchParams();
    body.set("variables", JSON.stringify({ shortcode }));
    body.set("doc_id", docId);

    const response = await fetch("https://www.instagram.com/api/graphql", {
      method: "POST",
      headers: {
        Accept: "*/*",
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: "https://www.instagram.com",
        Referer: `https://www.instagram.com/p/${shortcode}/`,
        "User-Agent": DEFAULT_USER_AGENT,
        "X-ASBD-ID": "129477",
        "X-IG-App-ID": xIgAppId,
        "X-Requested-With": "XMLHttpRequest"
      },
      body
    }).catch(() => null);

    if (!response || !response.ok) {
      continue;
    }

    const payload = (await parseResponseJson(response)) as { data?: { xdt_shortcode_media?: InstagramItemLike } } | null;
    const item = payload?.data?.xdt_shortcode_media;
    if (!item) {
      continue;
    }

    return normalizePostFromItem(item, {
      shortcode,
      metaDescription: null,
      metaImageUrl: null,
      metaVideoUrl: null,
      extractionMethod: "graphql",
      extractionTimeMs: Date.now() - startedAt
    });
  }

  return null;
}

export async function extractPostMagicParams(shortcode: string, cookie: string, xIgAppId = DEFAULT_APP_ID): Promise<ExtractedPost | null> {
  const startedAt = Date.now();
  const response = await fetch(`https://www.instagram.com/p/${shortcode}/?__a=1&__d=dis`, {
    headers: {
      Accept: "*/*",
      Cookie: cookie,
      Referer: `https://www.instagram.com/p/${shortcode}/`,
      "User-Agent": DEFAULT_USER_AGENT,
      "X-ASBD-ID": "129477",
      "X-IG-App-ID": xIgAppId,
      "X-Requested-With": "XMLHttpRequest"
    }
  }).catch(() => null);

  if (!response || !response.ok) {
    return null;
  }

  const payload = (await parseResponseJson(response)) as { items?: InstagramItemLike[] } | null;
  const item = payload?.items?.[0];
  if (!item) {
    return null;
  }

  return normalizePostFromItem(item, {
    shortcode,
    metaDescription: null,
    metaImageUrl: null,
    metaVideoUrl: null,
    extractionMethod: "magic_params",
    extractionTimeMs: Date.now() - startedAt
  });
}

async function extractPostPlaywright(shortcode: string, postUrl?: string): Promise<ExtractedPost> {
  const startedAt = Date.now();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ userAgent: DEFAULT_USER_AGENT, viewport: { width: 1440, height: 1200 } });

  try {
    const candidateUrls = postUrl
      ? Array.from(new Set([postUrl, `https://www.instagram.com/p/${shortcode}/`, `https://www.instagram.com/reel/${shortcode}/`]))
      : [`https://www.instagram.com/p/${shortcode}/`, `https://www.instagram.com/reel/${shortcode}/`];
    let finalUrl = candidateUrls[0] ?? `https://www.instagram.com/p/${shortcode}/`;

    for (const candidateUrl of candidateUrls) {
      await page.goto(candidateUrl, { waitUntil: "commit", timeout: 120_000 });
      await page
        .waitForFunction(
          () =>
            document.querySelector('meta[name="description"]') !== null ||
            document.querySelector('meta[property="og:description"]') !== null ||
            Array.from(document.scripts).some(
              (script) => script.type === "application/json" && Boolean(script.textContent?.includes("xdt_api__v1__media__shortcode__web_info"))
            ),
          { timeout: PLAYWRIGHT_READY_TIMEOUT_MS }
        )
        .catch(() => undefined);
      const title = await page.title();
      if (!title.toLowerCase().includes("page not found")) {
        finalUrl = candidateUrl;
        break;
      }
    }

    if (finalUrl.includes("/reel/")) {
      await page
        .waitForFunction(
          () =>
            document.querySelector('meta[property="og:video"]') !== null ||
            document.querySelector('meta[property="og:video:url"]') !== null ||
            document.querySelectorAll("video").length > 0 ||
            Array.from(document.scripts).some(
              (script) => script.type === "application/json" && Boolean(script.textContent?.includes("xdt_api__v1__media__shortcode__web_info"))
            ),
          { timeout: 6_000 }
        )
        .catch(() => undefined);
    } else {
      await page
        .waitForFunction(
          () => document.querySelectorAll("main img").length > 0 || document.querySelectorAll("video").length > 0,
          { timeout: 6_000 }
        )
        .catch(() => undefined);
    }

    const pageData = await page.evaluate((expectedShortcode) => {
      const metaDescription = document.querySelector('meta[name="description"]')?.getAttribute("content") ?? document.querySelector('meta[property="og:description"]')?.getAttribute("content") ?? null;
      const metaImageUrl = document.querySelector('meta[property="og:image"]')?.getAttribute("content") ?? null;
      const metaVideoUrl = document.querySelector('meta[property="og:video"]')?.getAttribute("content") ?? document.querySelector('meta[property="og:video:url"]')?.getAttribute("content") ?? null;
      const scriptTexts = Array.from(document.scripts)
        .filter((script) => script.type === "application/json")
        .map((script) => script.textContent ?? "")
        .filter((text) => text.includes("xdt_api__v1__media__shortcode__web_info") || text.includes(`"code":"${expectedShortcode}"`))
        .slice(0, 3);

      return {
        metaDescription,
        metaImageUrl,
        metaVideoUrl,
        scriptTexts
      };
    }, shortcode);
    const domMedia = await collectCarouselDomMedia(page);

    let foundItem: InstagramItemLike | null = null;
    for (const scriptText of pageData.scriptTexts) {
      const parsed = JSON.parse(scriptText) as unknown;
      const webInfo = findNestedValue(parsed, (candidate) =>
        typeof candidate === "object" && candidate !== null && "xdt_api__v1__media__shortcode__web_info" in candidate
      ) as { xdt_api__v1__media__shortcode__web_info?: { items?: InstagramItemLike[] } } | null;
      const webInfoItem = webInfo?.xdt_api__v1__media__shortcode__web_info?.items?.find((item) => item.code === shortcode) ?? null;
      if (webInfoItem) {
        foundItem = webInfoItem;
        break;
      }

      const directItem = findNestedValue(parsed, (candidate) => {
        if (typeof candidate !== "object" || candidate === null) {
          return false;
        }
        const maybeItem = candidate as { code?: unknown };
        return maybeItem.code === shortcode;
      }) as InstagramItemLike | null;
      if (directItem) {
        foundItem = directItem;
        break;
      }
    }

    if (foundItem) {
      const normalized = normalizePostFromItem(foundItem, {
        shortcode,
        postUrl: finalUrl,
        metaDescription: pageData.metaDescription,
        metaImageUrl: pageData.metaImageUrl,
        metaVideoUrl: pageData.metaVideoUrl,
        extractionMethod: "playwright",
        extractionTimeMs: Date.now() - startedAt
      });

      if (domMedia.length > normalized.media.length) {
        return {
          ...normalized,
          media: domMedia,
          postType: postTypeFromMedia(domMedia, pageData.metaVideoUrl)
        };
      }

      return normalized;
    }

    if (domMedia.length > 0) {
      return {
        ...emptyPost(
          shortcode,
          finalUrl,
          "playwright",
          Date.now() - startedAt,
          pageData.metaDescription,
          pageData.metaImageUrl,
          pageData.metaVideoUrl
        ),
        media: domMedia,
        postType: postTypeFromMedia(domMedia, pageData.metaVideoUrl),
        videoUrl: domMedia.find((item) => item.type === "video")?.url ?? pageData.metaVideoUrl ?? null,
        thumbnailUrl: domMedia.find((item) => item.type === "image")?.url ?? pageData.metaImageUrl
      };
    }

    return emptyPost(
      shortcode,
      finalUrl,
      "playwright",
      Date.now() - startedAt,
      pageData.metaDescription,
      pageData.metaImageUrl,
      pageData.metaVideoUrl
    );
  } finally {
    await page.close();
    await browser.close();
  }
}

export async function extractPost(shortcode: string, options: ExtractPostOptions = {}): Promise<ExtractedPost> {
  const graphQlPost = await extractPostGraphQL(shortcode, options.xIgAppId ?? DEFAULT_APP_ID);
  if (graphQlPost && (graphQlPost.media.length > 0 || graphQlPost.videoUrl || graphQlPost.caption)) {
    if ((graphQlPost.likes === null || graphQlPost.comments === null) && options.cookie) {
      const magicPost = await extractPostMagicParams(shortcode, options.cookie, options.xIgAppId ?? DEFAULT_APP_ID);
      if (magicPost) {
        return {
          ...graphQlPost,
          likes: magicPost.likes ?? graphQlPost.likes,
          comments: magicPost.comments ?? graphQlPost.comments,
          views: magicPost.views ?? graphQlPost.views,
          media: magicPost.media.length > 0 ? magicPost.media : graphQlPost.media,
          videoUrl: magicPost.videoUrl ?? graphQlPost.videoUrl,
          videoDuration: magicPost.videoDuration ?? graphQlPost.videoDuration,
          thumbnailUrl: magicPost.thumbnailUrl ?? graphQlPost.thumbnailUrl
        };
      }
    }

    return graphQlPost;
  }

  return extractPostPlaywright(shortcode, options.postUrl);
}
