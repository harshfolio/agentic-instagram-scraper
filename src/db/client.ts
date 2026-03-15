import Database from "better-sqlite3";
import path from "node:path";

import { ensureDirectory, getDefaultDatabasePath } from "../core/config/paths.js";

let database: Database.Database | null = null;

function ensureColumn(db: Database.Database, tableName: string, columnName: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === columnName)) {
    return;
  }
  try {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  } catch (error) {
    if (error instanceof Error && error.message.includes("duplicate column name")) {
      return;
    }
    throw error;
  }
}

function runMigrations(db: Database.Database): void {
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      handle TEXT PRIMARY KEY,
      account_role TEXT NOT NULL,
      display_label TEXT NOT NULL,
      category TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_discovered_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS account_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      handle TEXT NOT NULL,
      follower_count INTEGER,
      bio TEXT,
      profile_pic_url TEXT,
      captured_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS posts (
      shortcode TEXT PRIMARY KEY,
      handle TEXT NOT NULL,
      post_url TEXT NOT NULL,
      post_type TEXT NOT NULL,
      caption TEXT,
      posted_at TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      thumbnail_url TEXT,
      video_url TEXT,
      video_duration REAL,
      location TEXT,
      music_info_json TEXT,
      owner_username TEXT,
      owner_full_name TEXT,
      owner_is_verified INTEGER NOT NULL DEFAULT 0,
      owner_profile_pic_url TEXT
    );

    CREATE TABLE IF NOT EXISTS post_media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shortcode TEXT NOT NULL,
      position INTEGER NOT NULL,
      media_type TEXT NOT NULL,
      url TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS post_metrics_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shortcode TEXT NOT NULL,
      likes INTEGER,
      comments INTEGER,
      views INTEGER,
      captured_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_analysis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shortcode TEXT NOT NULL,
      analysis_version TEXT NOT NULL,
      model TEXT NOT NULL,
      input_media_strategy TEXT NOT NULL,
      analysis_json TEXT NOT NULL,
      summary TEXT NOT NULL,
      hook TEXT NOT NULL,
      format TEXT NOT NULL,
      cta TEXT NOT NULL,
      audience TEXT NOT NULL,
      confidence REAL,
      analyzed_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_content_analysis_shortcode_version
    ON content_analysis(shortcode, analysis_version);

    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      command TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      status TEXT NOT NULL,
      accounts_processed INTEGER NOT NULL DEFAULT 0,
      posts_discovered INTEGER NOT NULL DEFAULT 0,
      posts_extracted INTEGER NOT NULL DEFAULT 0,
      posts_analyzed INTEGER NOT NULL DEFAULT 0,
      frozen_posts_skipped INTEGER NOT NULL DEFAULT 0,
      error_summary TEXT
    );
  `);

  ensureColumn(db, "content_analysis", "hook_pattern", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "content_goal", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "format_detail", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "cta_strength", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "offer_present", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "content_analysis", "offer_type", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "category_topic", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "audience_segment", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "creator_presence", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "visual_style", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "production_style", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "trust_signal", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "claim_types_json", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "content_analysis", "why_it_might_work", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "risks_or_limitations", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "content_analysis", "idea_reuse_angles_json", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "content_analysis", "benchmark_tags_json", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "content_analysis", "notable_visuals_json", "TEXT NOT NULL DEFAULT '[]'");
}

export function getDatabase(dbPath?: string | null): Database.Database {
  if (database) {
    return database;
  }

  const resolvedPath = dbPath ?? process.env.INSTAGRAM_SCOUT_DB_PATH ?? getDefaultDatabasePath();
  ensureDirectory(path.dirname(resolvedPath));
  database = new Database(resolvedPath);
  runMigrations(database);
  return database;
}
