# AI Sentiment Index

**Live:** [sentimentindex.ai](https://sentimentindex.ai)

[![AI Sentiment Index — current value and 30-day trend](https://sentimentindex.ai/opengraph-image)](https://sentimentindex.ai)

I was curious: how does the media *actually* feel about AI right now? Not what Twitter thinks, not what VCs are pitching — what are the major outlets writing, and is the overall tone positive or negative?

So I built this. The AI Sentiment Index tracks daily media sentiment about AI across 13 major tech and news outlets, scores each headline, and plots the trend over time.

## How It Works

Python scripts run several times a day via GitHub Actions. They pull RSS feeds from 13 outlets — TechCrunch, NYT, BBC, Wired, The Verge, MIT Tech Review, Bloomberg, and more. Each headline and summary is scored using Claude Opus for context-aware sentiment analysis. Claude scores the *stance toward AI* (not just word sentiment), so "Anthropic Wins Court Order Pausing Ban" correctly scores positive even though words like "ban" sound negative. VADER serves as a fallback when the API key isn't available. Results are stored in Supabase (Postgres).

The frontend is a Next.js app deployed on Vercel. The chart is interactive — click any data point to drill into that day's headlines.

Full details on the scoring approach — including how Claude compares to VADER and why lexicon-based scoring failed on news headlines — are on the [methodology page](https://sentimentindex.ai/methodology).

## Stack

- **Frontend:** Next.js 16, Tailwind CSS, Chart.js (react-chartjs-2)
- **Database:** Supabase (Postgres)
- **Data pipeline:** Python (Claude Opus scoring, VADER fallback), GitHub Actions (cron, several times a day)
- **Hosting:** Vercel

## What You See

- An interactive sentiment chart — click any day to drill into the headlines
- Volume bars showing headline count per day
- Filter by source to compare how individual outlets differ
- Filter by time range (1W, 1M, 3M, 6M, 1Y, All)
- Browse the actual headlines with sentiment scores
- A page for every day ([example](https://sentimentindex.ai/day/2026-11-19)) and a recap for every month ([all months](https://sentimentindex.ai/monthly))
- An outlet [leaderboard](https://sentimentindex.ai/leaderboard), most positive to most critical

## API

Free, no key, CORS open to any origin. Responses are CDN-cached and refresh shortly after each ingest run. Full docs: [sentimentindex.ai/data](https://sentimentindex.ai/data).

| Endpoint | Returns |
|---|---|
| [`/api/v1/latest`](https://sentimentindex.ai/api/v1/latest) | Latest reading, 1-day change, 7- and 30-day averages, per-outlet breakdown |
| [`/api/v1/daily`](https://sentimentindex.ai/api/v1/daily) | Full daily series (JSON) with per-outlet means |
| [`/api/v1/daily.csv`](https://sentimentindex.ai/api/v1/daily.csv) | Daily series as CSV |
| [`/api/v1/outlets`](https://sentimentindex.ai/api/v1/outlets) | Outlet rankings for 30 days, 365 days, all time |
| [`/feed.xml`](https://sentimentindex.ai/feed.xml) | RSS: one item per completed day |

```bash
curl https://sentimentindex.ai/api/v1/latest
```

```python
import pandas as pd
df = pd.read_csv("https://sentimentindex.ai/api/v1/daily.csv", parse_dates=["date"])
```

## MCP server

Ask Claude, or any MCP client, about AI news coverage and get answers from the index itself. The server is remote (Streamable HTTP), read-only and free, with no account or key. Full docs: [sentimentindex.ai/mcp-docs](https://sentimentindex.ai/mcp-docs).

```
https://sentimentindex.ai/mcp
```

- **Claude (web, desktop, mobile):** Settings → Connectors → Add custom connector, then paste the URL. Leave the OAuth fields empty.
- **Claude Code:** `claude mcp add --transport http ai-sentiment-index https://sentimentindex.ai/mcp`
- **Anything else:** point a Streamable HTTP client at the URL, or try the tools by hand with `npx @modelcontextprotocol/inspector`.

| Tool | Returns |
|---|---|
| `get_latest` | The last complete day's reading, the 7- and 30-day means, each outlet's mean that day |
| `get_daily_series` | The index for each day in a range, for all outlets or one |
| `get_outlet_rankings` | Outlets ranked most positive to most critical over 30 days, 365 days and all time |
| `get_day` | One day's reading and its headlines, each with its score, the reason for it and a link |
| `search_headlines` | Headlines whose titles match a query, with score, reason and link, and how many match in all |
| `get_methodology` | What the score measures, the collection eras and the known limitations |

Things to ask once it is connected:

- "How are the major news outlets covering AI right now, and which ones are the most critical?"
- "Has AI news coverage gotten more negative since 2025? Tell me anything that would make that comparison misleading."
- "How has coverage of Nvidia been scored this year? Compare Bloomberg and CNBC."

Every response carries the date it runs through and an attribution line. The server keeps no accounts and stores no tool arguments; see the [privacy policy](https://sentimentindex.ai/privacy). Questions: hello@veterandesign.com, or open an [issue](https://github.com/bradshroyer/aisentimentindex/issues).

## Dataset

The full dataset — every scored headline and daily aggregate since January 2025 — is exported weekly to [`data/export/`](data/export):

- `daily_scores.json` — the index: one row per day with mean, counts, and per-source breakdowns
- `headlines.json` / `headlines.csv` — every scored headline (title, summary, source, date, score, the one-line reason for it, which scorer produced it)

Field-by-field documentation is in [`data/export/README.md`](data/export/README.md). Free to use with attribution (MIT); see [`CITATION.cff`](CITATION.cff). The export doubles as the project's backup: RSS feeds have no backfill, so the database is otherwise the only copy.

## Project Structure

```
app/                     → Next.js app (App Router)
  api/v1/                → public JSON/CSV API (static, ISR-cached)
  mcp/                   → MCP server endpoint (tools in lib/mcp/)
  day/[date]/            → one page per day
  monthly/               → monthly recaps
components/              → React components (chart, table, filters, stats)
lib/                     → Supabase client, data fetching, types
data/export/             → weekly dataset export (JSON + CSV)
scripts/
  fetch_and_build.py     → RSS fetch + Claude/VADER scoring → Supabase
  export_data.py         → dump both tables to data/export/
  rescore.py             → re-run Claude over VADER-fallback rows
  schema.sql             → Supabase table definitions
  migrations/            → SQL migrations applied via Supabase SQL editor
.github/workflows/       → GitHub Actions: ingest cron (several times a day) + weekly export
server.json              → the MCP server's listing for the official MCP Registry
```

## Running Locally

```bash
# Install dependencies
npm install
pip install -r requirements.txt

# Set environment variables in .env
NEXT_PUBLIC_SUPABASE_URL=your-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-key
ANTHROPIC_API_KEY=your-anthropic-key  # optional, falls back to VADER

# Run the Next.js dev server
npm run dev

# Fetch new headlines (writes to Supabase)
python scripts/fetch_and_build.py
```

## License

MIT
