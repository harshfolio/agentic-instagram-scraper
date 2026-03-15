import type Database from "better-sqlite3";

import type { AccountConfig, AccountSnapshot, ContentAnalysisRecord, ExtractedPost, PostMetricsSnapshot, ScoutRunSummary } from "../../core/types/domain.js";

export class ScoutRepository {
  constructor(private readonly db: Database.Database) {}

  private parseJsonArray(value: unknown): string[] {
    if (typeof value !== "string" || value.length === 0) {
      return [];
    }

    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
    } catch {
      return [];
    }
  }

  private toNumber(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.length > 0) {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  private median(values: number[]): number | null {
    if (values.length === 0) {
      return null;
    }
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 0) {
      const left = sorted[middle - 1];
      const right = sorted[middle];
      if (left === undefined || right === undefined) {
        return null;
      }
      return (left + right) / 2;
    }
    return sorted[middle] ?? null;
  }

  private round(value: number | null, digits = 2): number | null {
    if (value === null || !Number.isFinite(value)) {
      return null;
    }
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
  }

  private enrichPostRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
    const mediansByHandle = new Map<string, { likes: number | null; comments: number | null; engagementPer1k: number | null }>();

    for (const row of rows) {
      const handle = typeof row.handle === "string" ? row.handle : null;
      if (!handle || mediansByHandle.has(handle)) {
        continue;
      }

      const accountRows = rows.filter((entry) => entry.handle === handle);
      const likeValues = accountRows.map((entry) => this.toNumber(entry.likes)).filter((value): value is number => value !== null);
      const commentValues = accountRows.map((entry) => this.toNumber(entry.comments)).filter((value): value is number => value !== null);
      const engagementPer1kValues = accountRows
        .map((entry) => {
          const likes = this.toNumber(entry.likes) ?? 0;
          const comments = this.toNumber(entry.comments) ?? 0;
          const followers = this.toNumber(entry.follower_count);
          if (!followers || followers <= 0) {
            return null;
          }
          return ((likes + comments) * 1000) / followers;
        })
        .filter((value): value is number => value !== null);

      mediansByHandle.set(handle, {
        likes: this.median(likeValues),
        comments: this.median(commentValues),
        engagementPer1k: this.median(engagementPer1kValues)
      });
    }

    return rows.map((row) => {
      const likes = this.toNumber(row.likes);
      const comments = this.toNumber(row.comments);
      const views = this.toNumber(row.views);
      const followers = this.toNumber(row.follower_count);
      const handle = typeof row.handle === "string" ? row.handle : "";
      const medians = mediansByHandle.get(handle) ?? { likes: null, comments: null, engagementPer1k: null };
      const engagementTotal = (likes ?? 0) + (comments ?? 0);
      const likeCommentRatio = likes !== null && comments !== null && comments > 0 ? likes / comments : null;
      const commentToLikePct = likes !== null && likes > 0 && comments !== null ? (comments / likes) * 100 : null;
      const engagementPer1kFollowers = followers && followers > 0 ? (engagementTotal * 1000) / followers : null;

      const likeLift = likes !== null && medians.likes && medians.likes > 0 ? likes / medians.likes : null;
      const commentLift = comments !== null && medians.comments && medians.comments > 0 ? comments / medians.comments : null;
      const engagementLift = engagementPer1kFollowers !== null && medians.engagementPer1k && medians.engagementPer1k > 0 ? engagementPer1kFollowers / medians.engagementPer1k : null;
      const outlierScore = this.round(
        Math.max(
          likeLift ?? 0,
          commentLift ?? 0,
          engagementLift ?? 0
        ) || null
      );

      let outlierReason = "";
      if (commentToLikePct !== null && commentToLikePct >= 10) {
        outlierReason = "High conversation depth";
      } else if ((engagementLift ?? 0) >= 2) {
        outlierReason = "High engagement efficiency";
      } else if ((likeLift ?? 0) >= 2) {
        outlierReason = "High like breakout";
      } else if ((commentLift ?? 0) >= 2) {
        outlierReason = "Comment outlier";
      }

      return {
        ...row,
        benchmark_tags: this.parseJsonArray(row.benchmark_tags_json),
        like_comment_ratio: this.round(likeCommentRatio),
        comment_to_like_pct: this.round(commentToLikePct),
        engagement_total: engagementTotal,
        engagement_per_1k_followers: this.round(engagementPer1kFollowers),
        outlier_score: outlierScore,
        outlier_reason: outlierReason,
        account_median_likes: this.round(medians.likes),
        account_median_comments: this.round(medians.comments),
        account_median_engagement_per_1k: this.round(medians.engagementPer1k),
        views
      };
    });
  }

  upsertAccount(account: AccountConfig, discoveredAt: string): void {
    this.db.prepare(`
      INSERT INTO accounts(handle, account_role, display_label, category, notes, created_at, updated_at, last_discovered_at, is_active)
      VALUES(@handle, @account_role, @display_label, @category, @notes, @created_at, @updated_at, @last_discovered_at, 1)
      ON CONFLICT(handle) DO UPDATE SET
        account_role = excluded.account_role,
        display_label = excluded.display_label,
        category = excluded.category,
        notes = excluded.notes,
        updated_at = excluded.updated_at,
        last_discovered_at = excluded.last_discovered_at,
        is_active = 1
    `).run({
      handle: account.handle,
      account_role: account.role,
      display_label: account.label,
      category: account.category ?? null,
      notes: account.notes ?? null,
      created_at: discoveredAt,
      updated_at: discoveredAt,
      last_discovered_at: discoveredAt
    });
  }

  insertAccountSnapshot(snapshot: AccountSnapshot): void {
    this.db.prepare(`
      INSERT INTO account_snapshots(handle, follower_count, bio, profile_pic_url, captured_at)
      VALUES(@handle, @follower_count, @bio, @profile_pic_url, @captured_at)
    `).run({
      handle: snapshot.handle,
      follower_count: snapshot.followerCount,
      bio: snapshot.bio,
      profile_pic_url: snapshot.profilePicUrl,
      captured_at: snapshot.capturedAt
    });
  }

  getPost(shortcode: string): { shortcode: string; posted_at: string | null } | undefined {
    const row = this.db.prepare(`SELECT shortcode, posted_at FROM posts WHERE shortcode = ?`).get(shortcode) as { shortcode: string; posted_at: string | null } | undefined;
    return row;
  }

  getLatestMetricsSnapshotTime(shortcode: string): string | null {
    const row = this.db.prepare(`SELECT captured_at FROM post_metrics_snapshots WHERE shortcode = ? ORDER BY captured_at DESC LIMIT 1`).get(shortcode) as { captured_at: string } | undefined;
    return row?.captured_at ?? null;
  }

  upsertPost(handle: string, extractedPost: ExtractedPost): void {
    const musicInfoJson = extractedPost.musicInfo ? JSON.stringify(extractedPost.musicInfo) : null;
    this.db.prepare(`
      INSERT INTO posts(shortcode, handle, post_url, post_type, caption, posted_at, first_seen_at, last_seen_at, thumbnail_url, video_url, video_duration, location, music_info_json, owner_username, owner_full_name, owner_is_verified, owner_profile_pic_url)
      VALUES(@shortcode, @handle, @post_url, @post_type, @caption, @posted_at, @first_seen_at, @last_seen_at, @thumbnail_url, @video_url, @video_duration, @location, @music_info_json, @owner_username, @owner_full_name, @owner_is_verified, @owner_profile_pic_url)
      ON CONFLICT(shortcode) DO UPDATE SET
        handle = excluded.handle,
        post_url = excluded.post_url,
        post_type = excluded.post_type,
        caption = excluded.caption,
        posted_at = COALESCE(excluded.posted_at, posts.posted_at),
        last_seen_at = excluded.last_seen_at,
        thumbnail_url = excluded.thumbnail_url,
        video_url = excluded.video_url,
        video_duration = excluded.video_duration,
        location = excluded.location,
        music_info_json = excluded.music_info_json,
        owner_username = excluded.owner_username,
        owner_full_name = excluded.owner_full_name,
        owner_is_verified = excluded.owner_is_verified,
        owner_profile_pic_url = excluded.owner_profile_pic_url
    `).run({
      shortcode: extractedPost.shortcode,
      handle,
      post_url: extractedPost.postUrl,
      post_type: extractedPost.postType,
      caption: extractedPost.caption,
      posted_at: extractedPost.postedAt,
      first_seen_at: extractedPost.extractedAt,
      last_seen_at: extractedPost.extractedAt,
      thumbnail_url: extractedPost.thumbnailUrl,
      video_url: extractedPost.videoUrl,
      video_duration: extractedPost.videoDuration,
      location: extractedPost.location,
      music_info_json: musicInfoJson,
      owner_username: extractedPost.owner?.username ?? null,
      owner_full_name: extractedPost.owner?.fullName ?? null,
      owner_is_verified: extractedPost.owner?.isVerified ? 1 : 0,
      owner_profile_pic_url: extractedPost.owner?.profilePicUrl ?? null
    });

    this.db.prepare(`DELETE FROM post_media WHERE shortcode = ?`).run(extractedPost.shortcode);
    const insertMedia = this.db.prepare(`
      INSERT INTO post_media(shortcode, position, media_type, url, width, height)
      VALUES(@shortcode, @position, @media_type, @url, @width, @height)
    `);
    extractedPost.media.forEach((media, index) => {
      insertMedia.run({
        shortcode: extractedPost.shortcode,
        position: index,
        media_type: media.type,
        url: media.url,
        width: media.width,
        height: media.height
      });
    });
  }

  insertMetricsSnapshot(snapshot: PostMetricsSnapshot): void {
    this.db.prepare(`
      INSERT INTO post_metrics_snapshots(shortcode, likes, comments, views, captured_at)
      VALUES(@shortcode, @likes, @comments, @views, @captured_at)
    `).run({
      shortcode: snapshot.shortcode,
      likes: snapshot.likes,
      comments: snapshot.comments,
      views: snapshot.views,
      captured_at: snapshot.capturedAt
    });
  }

  hasAnalysis(shortcode: string, analysisVersion: string): boolean {
    const row = this.db.prepare(`SELECT 1 AS present FROM content_analysis WHERE shortcode = ? AND analysis_version = ? LIMIT 1`).get(shortcode, analysisVersion) as { present: number } | undefined;
    return Boolean(row?.present);
  }

  saveAnalysis(record: ContentAnalysisRecord): void {
    this.db.prepare(`
      INSERT INTO content_analysis(shortcode, analysis_version, model, input_media_strategy, analysis_json, summary, hook, hook_pattern, content_goal, format, format_detail, cta, cta_strength, offer_present, offer_type, category_topic, audience, audience_segment, creator_presence, visual_style, production_style, trust_signal, claim_types_json, why_it_might_work, risks_or_limitations, idea_reuse_angles_json, benchmark_tags_json, notable_visuals_json, confidence, analyzed_at)
      VALUES(@shortcode, @analysis_version, @model, @input_media_strategy, @analysis_json, @summary, @hook, @hook_pattern, @content_goal, @format, @format_detail, @cta, @cta_strength, @offer_present, @offer_type, @category_topic, @audience, @audience_segment, @creator_presence, @visual_style, @production_style, @trust_signal, @claim_types_json, @why_it_might_work, @risks_or_limitations, @idea_reuse_angles_json, @benchmark_tags_json, @notable_visuals_json, @confidence, @analyzed_at)
      ON CONFLICT(shortcode, analysis_version) DO UPDATE SET
        model = excluded.model,
        input_media_strategy = excluded.input_media_strategy,
        analysis_json = excluded.analysis_json,
        summary = excluded.summary,
        hook = excluded.hook,
        hook_pattern = excluded.hook_pattern,
        content_goal = excluded.content_goal,
        format = excluded.format,
        format_detail = excluded.format_detail,
        cta = excluded.cta,
        cta_strength = excluded.cta_strength,
        offer_present = excluded.offer_present,
        offer_type = excluded.offer_type,
        category_topic = excluded.category_topic,
        audience = excluded.audience,
        audience_segment = excluded.audience_segment,
        creator_presence = excluded.creator_presence,
        visual_style = excluded.visual_style,
        production_style = excluded.production_style,
        trust_signal = excluded.trust_signal,
        claim_types_json = excluded.claim_types_json,
        why_it_might_work = excluded.why_it_might_work,
        risks_or_limitations = excluded.risks_or_limitations,
        idea_reuse_angles_json = excluded.idea_reuse_angles_json,
        benchmark_tags_json = excluded.benchmark_tags_json,
        notable_visuals_json = excluded.notable_visuals_json,
        confidence = excluded.confidence,
        analyzed_at = excluded.analyzed_at
    `).run({
      shortcode: record.shortcode,
      analysis_version: record.analysisVersion,
      model: record.model,
      input_media_strategy: record.inputMediaStrategy,
      analysis_json: record.analysisJson,
      summary: record.summary,
      hook: record.hook,
      hook_pattern: record.hookPattern,
      content_goal: record.contentGoal,
      format: record.format,
      format_detail: record.formatDetail,
      cta: record.cta,
      cta_strength: record.ctaStrength,
      offer_present: record.offerPresent ? 1 : 0,
      offer_type: record.offerType,
      category_topic: record.categoryTopic,
      audience: record.audience,
      audience_segment: record.audienceSegment,
      creator_presence: record.creatorPresence,
      visual_style: record.visualStyle,
      production_style: record.productionStyle,
      trust_signal: record.trustSignal,
      claim_types_json: record.claimTypesJson,
      why_it_might_work: record.whyItMightWork,
      risks_or_limitations: record.risksOrLimitations,
      idea_reuse_angles_json: record.ideaReuseAnglesJson,
      benchmark_tags_json: record.benchmarkTagsJson,
      notable_visuals_json: record.notableVisualsJson,
      confidence: record.confidence,
      analyzed_at: record.analyzedAt
    });
  }

  getPostsPendingAnalysis(limit = 50): Array<{ shortcode: string; caption: string | null; thumbnail_url: string | null; handle: string }> {
    return this.db.prepare(`
      SELECT p.shortcode, p.caption, p.thumbnail_url, p.handle
      FROM posts p
      LEFT JOIN content_analysis ca ON ca.shortcode = p.shortcode AND ca.analysis_version = 'v2'
      WHERE ca.id IS NULL
      ORDER BY COALESCE(p.posted_at, p.first_seen_at) DESC
      LIMIT ?
    `).all(limit) as Array<{ shortcode: string; caption: string | null; thumbnail_url: string | null; handle: string }>;
  }

  getPostDetail(shortcode: string): Record<string, unknown> | null {
    const post = this.db.prepare(`SELECT * FROM posts WHERE shortcode = ?`).get(shortcode) as Record<string, unknown> | undefined;
    if (!post) {
      return null;
    }
    const media = this.db.prepare(`SELECT * FROM post_media WHERE shortcode = ? ORDER BY position ASC`).all(shortcode) as Record<string, unknown>[];
    const snapshots = this.db.prepare(`SELECT * FROM post_metrics_snapshots WHERE shortcode = ? ORDER BY captured_at DESC`).all(shortcode) as Record<string, unknown>[];
    const analysis = this.db.prepare(`SELECT * FROM content_analysis WHERE shortcode = ? ORDER BY analyzed_at DESC`).all(shortcode) as Record<string, unknown>[];
    return { ...post, media, snapshots, analysis };
  }

  listAccounts(): Record<string, unknown>[] {
    return this.db.prepare(`
      SELECT a.*, s.follower_count, s.bio, s.profile_pic_url, s.captured_at AS last_snapshot_at,
        (SELECT COUNT(*) FROM posts p WHERE p.handle = a.handle) AS posts_count,
        (SELECT COUNT(*) FROM posts p JOIN content_analysis ca ON ca.shortcode = p.shortcode AND ca.analysis_version = 'v2' WHERE p.handle = a.handle) AS analyzed_count
      FROM accounts a
      LEFT JOIN account_snapshots s
        ON s.id = (
          SELECT id FROM account_snapshots inner_s
          WHERE inner_s.handle = a.handle
          ORDER BY inner_s.captured_at DESC
          LIMIT 1
        )
      ORDER BY a.account_role ASC, a.display_label ASC
    `).all() as Record<string, unknown>[];
  }

  listPosts(limit = 200): Record<string, unknown>[] {
    const rows = this.db.prepare(`
      SELECT p.*, ca.summary AS analysis_summary,
        ca.hook_pattern,
        ca.content_goal,
        ca.category_topic,
        ca.creator_presence,
        ca.cta_strength,
        ca.benchmark_tags_json,
        a.account_role,
        a.display_label,
        s.follower_count,
        ms.likes, ms.comments, ms.views, ms.captured_at AS last_metrics_at
      FROM posts p
      LEFT JOIN accounts a ON a.handle = p.handle
      LEFT JOIN account_snapshots s
        ON s.id = (
          SELECT id FROM account_snapshots inner_s
          WHERE inner_s.handle = p.handle
          ORDER BY inner_s.captured_at DESC
          LIMIT 1
        )
      LEFT JOIN content_analysis ca
        ON ca.id = (
          SELECT id FROM content_analysis inner_ca
          WHERE inner_ca.shortcode = p.shortcode
            AND inner_ca.analysis_version = 'v2'
          ORDER BY inner_ca.analyzed_at DESC
          LIMIT 1
        )
      LEFT JOIN post_metrics_snapshots ms
        ON ms.id = (
          SELECT id FROM post_metrics_snapshots inner_ms
          WHERE inner_ms.shortcode = p.shortcode
          ORDER BY inner_ms.captured_at DESC
          LIMIT 1
        )
      ORDER BY COALESCE(p.posted_at, p.first_seen_at) DESC
      LIMIT ?
    `).all(limit) as Record<string, unknown>[];

    return this.enrichPostRows(rows);
  }

  getOverview(): Record<string, unknown> {
    const feed = this.listPosts(300);
    const benchmarkFeed = feed.filter((row) => row.account_role === "benchmark");
    const ownerFeed = feed.filter((row) => row.account_role === "owner");
    const ownerAccount = this.db.prepare(`
      SELECT a.handle, a.display_label, a.category, s.follower_count, s.bio,
        (SELECT COUNT(*) FROM posts p WHERE p.handle = a.handle) AS posts_count,
        (SELECT COUNT(*) FROM posts p JOIN content_analysis ca ON ca.shortcode = p.shortcode AND ca.analysis_version = 'v2' WHERE p.handle = a.handle) AS analyzed_count
      FROM accounts a
      LEFT JOIN account_snapshots s
        ON s.id = (
          SELECT id FROM account_snapshots inner_s
          WHERE inner_s.handle = a.handle
          ORDER BY inner_s.captured_at DESC
          LIMIT 1
        )
      WHERE a.account_role = 'owner'
      LIMIT 1
    `).get() as Record<string, unknown> | undefined;

    const benchmarkAggregate = {
      accounts: new Set(benchmarkFeed.map((row) => row.handle)).size,
      avg_likes: this.round(this.averageOf(benchmarkFeed, "likes")),
      avg_comments: this.round(this.averageOf(benchmarkFeed, "comments")),
      avg_views: this.round(this.averageOf(benchmarkFeed, "views")),
      avg_like_comment_ratio: this.round(this.averageOf(benchmarkFeed, "like_comment_ratio")),
      avg_engagement_per_1k_followers: this.round(this.averageOf(benchmarkFeed, "engagement_per_1k_followers")),
      posts: benchmarkFeed.length
    };

    const ownerAggregate = {
      avg_likes: this.round(this.averageOf(ownerFeed, "likes")),
      avg_comments: this.round(this.averageOf(ownerFeed, "comments")),
      avg_like_comment_ratio: this.round(this.averageOf(ownerFeed, "like_comment_ratio")),
      avg_engagement_per_1k_followers: this.round(this.averageOf(ownerFeed, "engagement_per_1k_followers"))
    };

    const topBenchmarkPosts = [...benchmarkFeed]
      .sort((left, right) => (this.toNumber(right.likes) ?? 0) - (this.toNumber(left.likes) ?? 0))
      .slice(0, 8);

    const outlierPosts = [...benchmarkFeed]
      .filter((row) => (this.toNumber(row.outlier_score) ?? 0) >= 1.5 || (this.toNumber(row.comment_to_like_pct) ?? 0) >= 8)
      .sort((left, right) => (this.toNumber(right.outlier_score) ?? 0) - (this.toNumber(left.outlier_score) ?? 0))
      .slice(0, 12);

    const accountLeaders = this.db.prepare(`
      SELECT a.handle, a.display_label,
        COUNT(DISTINCT p.shortcode) AS posts_count,
        AVG(ms.likes) AS avg_likes,
        AVG(ms.comments) AS avg_comments,
        AVG(ms.views) AS avg_views
      FROM accounts a
      LEFT JOIN posts p ON p.handle = a.handle
      LEFT JOIN post_metrics_snapshots ms ON ms.id = (
        SELECT id FROM post_metrics_snapshots inner_ms
        WHERE inner_ms.shortcode = p.shortcode
        ORDER BY inner_ms.captured_at DESC
        LIMIT 1
      )
      WHERE a.account_role = 'benchmark'
      GROUP BY a.handle, a.display_label
      ORDER BY AVG(ms.likes) DESC
      LIMIT 8
    `).all() as Record<string, unknown>[];

    return {
      summary: this.getSummary(),
      ownerAccount: ownerAccount ?? null,
      ownerAggregate,
      benchmarkAggregate,
      topBenchmarkPosts,
      outlierPosts,
      accountLeaders
    };
  }

  getOutlierExplorer(): Record<string, unknown> {
    const feed = this.listPosts(300).filter((row) => row.account_role === "benchmark");
    const strongestConversation = [...feed]
      .filter((row) => this.toNumber(row.comment_to_like_pct) !== null)
      .sort((left, right) => (this.toNumber(right.comment_to_like_pct) ?? 0) - (this.toNumber(left.comment_to_like_pct) ?? 0))
      .slice(0, 12);
    const strongestEfficiency = [...feed]
      .filter((row) => this.toNumber(row.engagement_per_1k_followers) !== null)
      .sort((left, right) => (this.toNumber(right.engagement_per_1k_followers) ?? 0) - (this.toNumber(left.engagement_per_1k_followers) ?? 0))
      .slice(0, 12);
    const strongestOutliers = [...feed]
      .filter((row) => this.toNumber(row.outlier_score) !== null)
      .sort((left, right) => (this.toNumber(right.outlier_score) ?? 0) - (this.toNumber(left.outlier_score) ?? 0))
      .slice(0, 12);

    return {
      strongestConversation,
      strongestEfficiency,
      strongestOutliers
    };
  }

  getPatternExplorer(): Record<string, unknown> {
    const groupBy = (columnName: string) => this.db.prepare(`
      SELECT ${columnName} AS label, COUNT(*) AS count
      FROM content_analysis
      WHERE analysis_version = 'v2' AND ${columnName} IS NOT NULL AND ${columnName} != ''
      GROUP BY ${columnName}
      ORDER BY COUNT(*) DESC, ${columnName} ASC
      LIMIT 12
    `).all() as Record<string, unknown>[];

    return {
      hookPatterns: groupBy("hook_pattern"),
      contentGoals: groupBy("content_goal"),
      categoryTopics: groupBy("category_topic"),
      creatorPresence: groupBy("creator_presence"),
      formatDetails: groupBy("format_detail"),
      ctaStrength: groupBy("cta_strength")
    };
  }

  getSummary(): Record<string, unknown> {
    const counts = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM accounts) AS accounts_count,
        (SELECT COUNT(*) FROM posts) AS posts_count,
        (SELECT COUNT(*) FROM post_metrics_snapshots) AS metrics_count,
        (SELECT COUNT(*) FROM content_analysis) AS analysis_count
    `).get() as Record<string, unknown>;
    const recentRuns = this.db.prepare(`SELECT * FROM runs ORDER BY id DESC LIMIT 10`).all() as Record<string, unknown>[];
    const ownerLatest = this.db.prepare(`
      SELECT AVG(ms.likes) AS avg_likes, AVG(ms.comments) AS avg_comments, AVG(ms.views) AS avg_views
      FROM posts p
      JOIN accounts a ON a.handle = p.handle AND a.account_role = 'owner'
      JOIN post_metrics_snapshots ms ON ms.id = (
        SELECT id FROM post_metrics_snapshots inner_ms WHERE inner_ms.shortcode = p.shortcode ORDER BY inner_ms.captured_at DESC LIMIT 1
      )
    `).get() as Record<string, unknown>;
    const benchmarkLatest = this.db.prepare(`
      SELECT AVG(ms.likes) AS avg_likes, AVG(ms.comments) AS avg_comments, AVG(ms.views) AS avg_views
      FROM posts p
      JOIN accounts a ON a.handle = p.handle AND a.account_role = 'benchmark'
      JOIN post_metrics_snapshots ms ON ms.id = (
        SELECT id FROM post_metrics_snapshots inner_ms WHERE inner_ms.shortcode = p.shortcode ORDER BY inner_ms.captured_at DESC LIMIT 1
      )
    `).get() as Record<string, unknown>;
    return { counts, recentRuns, ownerLatest, benchmarkLatest };
  }

  private averageOf(rows: Record<string, unknown>[], key: string): number | null {
    const values = rows.map((row) => this.toNumber(row[key])).filter((value): value is number => value !== null);
    if (values.length === 0) {
      return null;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  createRun(command: string, startedAt: string): number {
    const result = this.db.prepare(`INSERT INTO runs(command, started_at, status) VALUES(?, ?, 'running')`).run(command, startedAt);
    return Number(result.lastInsertRowid);
  }

  finishRun(summary: ScoutRunSummary, status: 'success' | 'failed', errorSummary: string | null): void {
    this.db.prepare(`
      UPDATE runs
      SET finished_at = @finished_at,
          status = @status,
          accounts_processed = @accounts_processed,
          posts_discovered = @posts_discovered,
          posts_extracted = @posts_extracted,
          posts_analyzed = @posts_analyzed,
          frozen_posts_skipped = @frozen_posts_skipped,
          error_summary = @error_summary
      WHERE id = @id
    `).run({
      id: summary.runId,
      finished_at: summary.finishedAt,
      status,
      accounts_processed: summary.accountsProcessed,
      posts_discovered: summary.postsDiscovered,
      posts_extracted: summary.postsExtracted,
      posts_analyzed: summary.postsAnalyzed,
      frozen_posts_skipped: summary.frozenPostsSkipped,
      error_summary: errorSummary
    });
  }
}
