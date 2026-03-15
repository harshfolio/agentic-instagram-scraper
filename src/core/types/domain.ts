export type AccountRole = "owner" | "benchmark";

export type ExtractedPostType = "image" | "carousel" | "video" | "unknown";

export type ExtractionMethod = "graphql" | "magic_params" | "playwright";

export type ExtractedMediaType = "image" | "video";

export type DiscoveryMethod = "direct_http" | "playwright_api" | "playwright_dom" | "playwright_scroll";

export interface ExtractedPostOwner {
  username: string;
  fullName: string;
  isVerified: boolean;
  followerCount: number | null;
  profilePicUrl: string | null;
}

export interface ExtractedPostMedia {
  url: string;
  width: number;
  height: number;
  type: ExtractedMediaType;
}

export interface ExtractedPostMusicInfo {
  artistName: string;
  songName: string;
}

export interface ExtractedPost {
  shortcode: string;
  postUrl: string;
  postType: ExtractedPostType;
  caption: string | null;
  postedAt: string | null;
  likes: number | null;
  comments: number | null;
  views: number | null;
  owner: ExtractedPostOwner | null;
  media: ExtractedPostMedia[];
  videoUrl: string | null;
  videoDuration: number | null;
  thumbnailUrl: string | null;
  location: string | null;
  musicInfo: ExtractedPostMusicInfo | null;
  extractedAt: string;
  extractionMethod: ExtractionMethod;
  extractionTimeMs: number;
}

export interface DiscoveredPostRef {
  shortcode: string;
  postUrl: string;
}

export interface ProfileDiscoveryResult {
  handle: string;
  profileUrl: string;
  posts: DiscoveredPostRef[];
  followerCount: number | null;
  bio: string | null;
  method: DiscoveryMethod;
  timeMs: number;
}

export interface ExtractPostOptions {
  postUrl?: string;
  cookie?: string;
  xIgAppId?: string;
}

export interface AccountConfig {
  handle: string;
  label: string;
  role: AccountRole;
  category?: string;
  notes?: string;
}

export interface BenchmarksConfig {
  ownerAccount: AccountConfig | null;
  benchmarkAccounts: AccountConfig[];
}

export interface ScoutCommandOptions {
  handles: string[];
  ownerHandle: string | null;
  ownerLabel: string | null;
  accountsFile: string | null;
  since: string | null;
  count: number | null;
  analyze: boolean;
  freezeDays: number;
  dbPath: string | null;
}

export interface StoredPostRecord {
  shortcode: string;
  handle: string;
  postUrl: string;
  postType: ExtractedPostType;
  caption: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  thumbnailUrl: string | null;
  videoUrl: string | null;
  videoDuration: number | null;
  location: string | null;
  musicInfoJson: string | null;
  ownerUsername: string | null;
  ownerFullName: string | null;
  ownerIsVerified: number;
  ownerProfilePicUrl: string | null;
}

export interface PostMetricsSnapshot {
  shortcode: string;
  likes: number | null;
  comments: number | null;
  views: number | null;
  capturedAt: string;
}

export interface AccountSnapshot {
  handle: string;
  followerCount: number | null;
  bio: string | null;
  profilePicUrl: string | null;
  capturedAt: string;
}

export interface ContentAnalysisRecord {
  shortcode: string;
  analysisVersion: string;
  model: string;
  inputMediaStrategy: string;
  analysisJson: string;
  summary: string;
  hook: string;
  hookPattern: string;
  contentGoal: string;
  format: string;
  formatDetail: string;
  cta: string;
  ctaStrength: string;
  offerPresent: boolean;
  offerType: string;
  categoryTopic: string;
  audience: string;
  audienceSegment: string;
  creatorPresence: string;
  visualStyle: string;
  productionStyle: string;
  trustSignal: string;
  claimTypesJson: string;
  whyItMightWork: string;
  risksOrLimitations: string;
  ideaReuseAnglesJson: string;
  benchmarkTagsJson: string;
  notableVisualsJson: string;
  confidence: number | null;
  analyzedAt: string;
}

export interface PostAnalysisResult {
  hookPrimary: string;
  hookPattern: string;
  contentGoal: string;
  offer: string;
  offerPresent: boolean;
  offerType: string;
  audience: string;
  audienceSegment: string;
  format: string;
  formatDetail: string;
  ctaPrimary: string;
  ctaStrength: string;
  categoryTopic: string;
  creatorPresence: string;
  visualStyle: string;
  productionStyle: string;
  trustSignal: string;
  claimTypes: string[];
  notableVisuals: string[];
  whyItMightWork: string;
  risksOrLimitations: string;
  ideaReuseAngles: string[];
  benchmarkTags: string[];
  confidence: number | null;
  summary: string;
}

export interface ScoutRunSummary {
  runId: number;
  startedAt: string;
  finishedAt: string;
  accountsProcessed: number;
  postsDiscovered: number;
  postsExtracted: number;
  postsAnalyzed: number;
  frozenPostsSkipped: number;
}
