# Agentic Instagram Scraper

An agentic pipeline that discovers Instagram profiles, extracts post data via multiple strategies (GraphQL → Magic Params → Playwright), runs OpenAI vision analysis on each post, and stores everything in a local SQLite database with a dashboard UI.

![Dashboard](instagram-scout-overview.png)

**[Live Demo →](https://harshfolio.github.io/agentic-instagram-scraper/)**

---

## What it does

1. **Discovers** posts from any public Instagram profile via HTTP API or Playwright scroll-pagination
2. **Extracts** full post metadata (caption, likes, comments, views, media URLs, music info, owner data) using a 3-tier fallback: GraphQL API → authenticated magic params → headless Playwright
3. **Analyzes** each post with OpenAI vision — structured JSON covering hook patterns, content goals, audience segments, CTA strength, and reuse angles
4. **Stores** everything in SQLite with automatic migrations, metrics snapshots over time, and a freeze window to avoid re-scraping old posts
5. **Serves** a local dashboard UI with overview, benchmark feed, outlier detection, account comparison, and pattern exploration

## Architecture

```
┌─────────────┐     ┌──────────────┐     ┌───────────────┐     ┌────────────┐
│  CLI Entry   │────▶│  Discovery   │────▶│  Extraction   │────▶│  Analysis  │
│  (commander) │     │  (HTTP/PW)   │     │  (GQL/Magic/  │     │  (OpenAI   │
│              │     │              │     │   Playwright) │     │   Vision)  │
└──────┬───────┘     └──────────────┘     └───────────────┘     └─────┬──────┘
       │                                                              │
       │              ┌──────────────┐     ┌───────────────┐          │
       └─────────────▶│   SQLite DB  │◀────│  Repository   │◀─────────┘
                      │  (WAL mode)  │     │  (typed CRUD) │
                      └──────┬───────┘     └───────────────┘
                             │
                      ┌──────▼───────┐
                      │  HTTP Server │
                      │  + Dashboard │
                      └──────────────┘
```

## Extraction Strategy

The scraper uses a cascading extraction approach for maximum reliability:

| Strategy | Auth Required | Speed | Data Richness |
|---|---|---|---|
| **GraphQL API** | No | ~200ms | Full (media, metrics, owner) |
| **Magic Params** (`?__a=1&__d=dis`) | Session cookie | ~300ms | Full + accurate metrics |
| **Playwright** (headless browser) | No | ~3-8s | Full (DOM + embedded JSON) |

Discovery also cascades: direct HTTP pagination first, then Playwright scroll if needed.

## Install

```bash
git clone https://github.com/harshfolio/agentic-instagram-scraper.git
cd agentic-instagram-scraper
npm install
```

## Configuration

1. Copy `.env.example` to `.env`
2. Set `OPENAI_API_KEY` for vision analysis (optional — scraping works without it)
3. Edit `config/accounts.benchmark-default.json` with your owner + benchmark accounts

### Account config format

```json
{
  "ownerAccount": {
    "handle": "your_brand",
    "label": "Your Brand",
    "role": "owner"
  },
  "benchmarkAccounts": [
    {
      "handle": "competitor_one",
      "label": "Competitor One",
      "role": "benchmark",
      "category": "beauty-skincare"
    }
  ]
}
```

## Usage

### Scout (discover + extract + analyze)

```bash
# Full pipeline with default config
npm run scout

# Scout specific handles
npm run scout -- nike adidas

# Custom accounts file + date filter
npm run scout -- --accounts ./config/accounts.sample.json --since 2025-01-01

# Scrape only, skip AI analysis
npm run scout -- --no-analyze

# Limit post count per account
npm run scout -- --count 5
```

### Analyze (run AI analysis on pending posts)

```bash
npm run analyze
npm run analyze -- --limit 50
```

### Serve (launch dashboard UI)

```bash
npm run serve
npm run serve -- --port 3847
```

### Doctor (check environment health)

```bash
npm run doctor
```

### Quick spike (test extraction for a single handle)

```bash
npm run spike -- nike --count 3
```

## CLI Flags

| Flag | Description | Default |
|---|---|---|
| `--accounts <file>` | Path to accounts JSON config | `./config/accounts.benchmark-default.json` |
| `--owner-handle <handle>` | Override owner account handle | from config or env |
| `--owner-label <label>` | Override owner account label | from config or env |
| `--since <YYYY-MM-DD>` | Only scrape posts after this date | none (all posts) |
| `--count <N>` | Max posts per account | all discovered |
| `--no-analyze` | Skip OpenAI vision analysis | analysis enabled |
| `--freeze-days <N>` | Skip re-extracting posts older than N days | 7 |
| `--db-path <path>` | SQLite database location | `~/.instagram-scout/scout.db` |
| `--port <N>` | Dashboard server port | random available |

## Dashboard

The dashboard (`npm run serve`) provides:

- **Overview** — owner vs benchmark aggregate metrics, top posts, outlier detection, run history
- **Benchmark Feed** — filterable table of all posts with analysis columns, search by caption/hook/topic
- **Outliers** — posts with anomalous engagement (conversation depth, efficiency, like breakouts)
- **Accounts** — tracked accounts with follower counts, post counts, analysis coverage
- **Patterns** — distribution charts for hook patterns, content goals, topics, CTA strength, creator presence

## Database Schema

SQLite with WAL mode. Tables:

- `accounts` — tracked handles with role (owner/benchmark), category, activity status
- `account_snapshots` — follower count + bio snapshots over time
- `posts` — extracted post data (caption, media URLs, owner info, timestamps)
- `post_media` — individual media items per post (images, videos with dimensions)
- `post_metrics_snapshots` — likes/comments/views captured at each extraction
- `content_analysis` — AI analysis results (hook, format, CTA, audience, outlier tags)
- `runs` — pipeline execution history with counts and status

## Tech Stack

- **Runtime**: Node.js (ES2022, ESM)
- **Language**: TypeScript (strict mode, `noUncheckedIndexedAccess`)
- **Browser automation**: [Playwright](https://playwright.dev/)
- **AI analysis**: [OpenAI](https://platform.openai.com/) (vision, structured output with Zod)
- **Database**: [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) (WAL mode)
- **Validation**: [Zod](https://zod.dev/)

## Project Structure

```
src/
├── cli/                    # CLI entry point + command handlers
│   ├── index.ts
│   └── commands/
│       ├── scout.ts        # discover → extract → analyze pipeline
│       ├── analyze.ts      # standalone AI analysis
│       ├── serve.ts        # dashboard server
│       └── doctor.ts       # environment health check
├── core/
│   ├── config/
│   │   ├── env.ts          # Zod-validated environment config
│   │   └── paths.ts        # default data/db paths
│   ├── types/
│   │   └── domain.ts       # all TypeScript interfaces
│   └── utils/
│       └── args.ts         # CLI argument parsing
├── extraction/
│   ├── discover.ts         # profile discovery (HTTP pagination + Playwright scroll)
│   └── extract.ts          # post extraction (re-exports)
├── analysis/
│   └── analyze-post.ts     # OpenAI vision structured analysis
├── db/
│   ├── client.ts           # SQLite connection + migrations
│   ├── repositories/
│   │   └── scout-repository.ts  # all DB queries + enrichment
│   └── services/
│       └── ingest-run.ts   # orchestrates full scout pipeline
├── server/
│   └── index.ts            # HTTP server serving API + UI
├── discover.ts             # low-level profile discovery
├── extract.ts              # low-level post extraction (GraphQL, magic params, Playwright)
├── spike.ts                # quick test script
└── types.ts                # re-exports domain types
ui/
└── index.html              # single-file dashboard (vanilla JS, no build step)
config/
├── accounts.benchmark-default.json
├── accounts.beauty-sample.json
└── accounts.sample.json
docs/
└── index.html              # static GitHub Pages demo
```

## License

MIT
