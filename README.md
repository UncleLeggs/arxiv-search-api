# arXiv Search API

[![CI](https://github.com/UncleLeggs/arxiv-search-api/actions/workflows/ci.yml/badge.svg)](https://github.com/UncleLeggs/arxiv-search-api/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](package.json)

Real-time [arXiv](https://arxiv.org) search, returned as clean, structured JSON — in the
exact request/response contract that [SearchAPI.io](https://www.searchapi.io) uses for its
144 search engines.

**Live demo:** [`arxiv-search-api.onrender.com`](https://arxiv-search-api.onrender.com) · [run a query in your browser](https://arxiv-search-api.onrender.com/api/v1/search?engine=arxiv&q=retrieval+augmented+generation&num=3)

```bash
curl --get https://arxiv-search-api.onrender.com/api/v1/search \
  -d engine="arxiv" \
  -d q="retrieval augmented generation"
```

> Hosted on a free tier that sleeps when idle — the **first** request may take ~50s to
> wake the service. Everything after it is fast (repeat queries are served from cache).

> **Why this exists.** SearchAPI.io covers Google Scholar, OpenAlex, Google Patents and
> Google Dataset Search — but **not arXiv**, the single largest source of open-access
> preprints in CS, physics and maths. This is that missing engine, built to drop straight
> into their catalogue: same `engine=` routing, same `api_key` auth, same
> `search_metadata` / `search_parameters` / `search_information` / `organic_results` /
> `pagination` envelope. Point an existing SearchAPI client at it and it just works.
>
> *Independent project — not affiliated with SearchAPI.io or arXiv. It calls the public
> [arXiv API](https://info.arxiv.org/help/api/index.html), self-throttles, caches, and
> sends a descriptive User-Agent, per arXiv's terms of use.*

## Quick start

```bash
npm install
npm run dev        # http://localhost:8080
# then:
curl "http://localhost:8080/api/v1/search?engine=arxiv&q=graph+neural+networks&num=3"
```

No configuration is required to boot. See [`.env.example`](.env.example) for the knobs.

## Endpoint

```
GET /api/v1/search
```

| Parameter   | Required | Default     | Description                                                                 |
| ----------- | -------- | ----------- | --------------------------------------------------------------------------- |
| `engine`    | ✅       | —           | Must be `arxiv`.                                                            |
| `q`         | ◻︎*      | —           | Free-text query (maps to arXiv `all:`). Phrases are quoted automatically.   |
| `title`     | ◻︎*      | —           | Title search (`ti:`).                                                       |
| `author`    | ◻︎*      | —           | Author search (`au:`).                                                      |
| `category`  | ◻︎*      | —           | arXiv category, e.g. `cs.CL`, `hep-th` (`cat:`).                            |
| `id_list`   | ◻︎*      | —           | Comma-separated arXiv IDs, e.g. `2612.07802,2401.00001`.                    |
| `sort_by`   |          | `relevance` | `relevance`, `date` (newest submitted), or `last_updated`.                  |
| `page`      |          | `1`         | 1-based page number.                                                        |
| `num`       |          | `10`        | Results per page. Values above 100 are clamped, not rejected.               |
| `api_key`   | †        | —           | Required only if the server sets `DEMO_API_KEY`. Query param or `Bearer`.   |

\* At least one of `q`, `title`, `author`, `category`, `id_list` is required. They combine with `AND`.
† Mirrors SearchAPI.io's `api_key`; off by default so the demo is open.

## Example response

`GET /api/v1/search?engine=arxiv&q=retrieval+augmented+generation&num=1`

```jsonc
{
  "search_metadata": {
    "id": "search_9f1c0a3b7e2d4a6c8b0e1f2a",
    "status": "Success",
    "created_at": "2026-12-07T14:30:00.000Z",
    "request_time_taken": 0.412,
    "parsing_time_taken": 0.003,
    "total_time_taken": 0.415,
    "request_url": "https://arxiv-search-api.onrender.com/api/v1/search?engine=arxiv&q=retrieval+augmented+generation&num=1",
    "source_url": "https://export.arxiv.org/api/query?search_query=all%3A%22retrieval+augmented+generation%22&start=0&max_results=1&sortBy=relevance&sortOrder=descending"
  },
  "search_parameters": {
    "engine": "arxiv",
    "q": "retrieval augmented generation",
    "sort_by": "relevance",
    "page": 1,
    "num": 1
  },
  "search_information": {
    "total_results": 18028,
    "page": 1,
    "results_per_page": 1,
    "query_displayed": "retrieval augmented generation"
  },
  "organic_results": [
    {
      "position": 1,
      "arxiv_id": "2612.07802v1",
      "title": "Beyond Query Resampling: Reference-Pool Intervals ...",
      "link": "https://arxiv.org/abs/2612.07802v1",
      "pdf_link": "https://arxiv.org/pdf/2612.07802v1",
      "summary": "Retrieval evaluations compare systems with one or a few LLM relevance judges ...",
      "authors": ["Tengfei Shao"],
      "published": "2026-12-04T16:52:51Z",
      "updated": "2026-12-04T16:52:51Z",
      "primary_category": "cs.AI",
      "categories": ["cs.AI", "cs.CL", "cs.IR"],
      "comment": "30 pages, 6 figures, 5 tables",
      "doi": null,
      "journal_ref": null
    }
  ],
  "pagination": {
    "current": 1,
    "previous_page": null,
    "next_page": 2,
    "previous": null,
    "next": "https://arxiv-search-api.onrender.com/api/v1/search?engine=arxiv&q=retrieval+augmented+generation&num=1&page=2"
  }
}
```

Errors always come back as `{ "error": "..." }` with a matching HTTP status
(`400` invalid query, `401` bad `api_key`, `502`/`504` upstream problems).

## MCP server

The same engine is also exposed over the
[Model Context Protocol](https://modelcontextprotocol.io), so an agent can search arXiv
as a tool rather than through HTTP. **One engine, two front doors** — a tool call gets the
identical validation, request coalescing, rate limiting and caching as a REST request.

```bash
npm run build
npm run mcp:start      # stdio; or `npm run mcp` to run from source
```

Point a client at the compiled binary:

```jsonc
{
  "mcpServers": {
    "arxiv-search": {
      "command": "node",
      "args": ["/absolute/path/to/arxiv-search-api/dist/mcp/server.js"]
    }
  }
}
```

### Tools

| Tool | Arguments | Purpose |
| --- | --- | --- |
| `search_arxiv` | `query`, `title`, `author`, `category`, `id_list`, `sort_by`, `page`, `num` — at least one filter | Search arXiv. Filters combine with `AND`. |
| `get_arxiv_paper` | `arxiv_id` | Full metadata for one paper. |

Both are annotated `readOnlyHint` and `openWorldHint`: they only read, and from the live
internet. Each returns a readable text block *and* `structuredContent`, so a model can
either quote the prose or work with the fields.

### Two details that matter for agents

**Failures come back as tool results, not protocol errors.** An upstream 503 or a bad
category returns `isError: true` with the message in the content block, so the model can
read what went wrong and fix its own call. Throwing instead would surface a transport
error it cannot learn from.

**Error messages use the tool's vocabulary, not the REST API's.** The HTTP endpoint calls
the free-text field `q`; the tool calls it `query`. An early version told the model to
"provide at least one of: q, title, …", which would have sent it to invent a `q`
parameter the schema does not have and fail validation on the retry. The check now runs
against the MCP names before delegating.

> **stdio note.** On a stdio transport, stdout *is* the protocol channel — anything
> written there that is not JSON-RPC corrupts the stream. Every diagnostic in the server
> goes to stderr.

## How it works

```
request ──▶ validate (zod) ──▶ build arXiv query ──▶ cache?
                                                       │ miss
                                                       ▼
                                           single flight: already fetching
                                           this exact URL? wait for it ─────┐
                                                       │ no                 │
                                                       ▼                    │
                                           rate-limited fetch (arXiv Atom)  │
                                                       │                    │
                                           parse Atom XML ──▶ cache         │
                                                       │ ◀──────────────────┘
request ◀────────── SearchAPI-shaped JSON envelope ◀───┘
```

- **Validation** — [zod](https://zod.dev) schema; bad input is a clean `400`, never a stack trace.
- **Politeness** — three separate mechanisms, in order of how much they save:
  - *Request coalescing* ([`single-flight.ts`](src/lib/single-flight.ts)) — concurrent
    requests for the same upstream URL share **one** fetch. A cache alone cannot do this:
    the check and the fill are two steps, and the `await` between them is a scheduling
    point, so without coalescing N simultaneous callers all miss and all call arXiv.
    Measured, cache off: 6 concurrent identical requests cost **1** upstream call, down
    from 6.
  - *Rate limiting* — spaces whatever calls remain by `MIN_UPSTREAM_INTERVAL_MS`.
  - *Caching* — a TTL+LRU cache serves later repeats instantly.

  Every call also carries a descriptive `User-Agent`, as arXiv's terms ask.
- **Resilience** — upstream timeouts (`AbortController`) and non-200s become `504`/`502`, not hangs.
- **Parsing** — [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) with namespace stripping; handles single-vs-many authors/categories, hard-wrapped abstracts, and optional `doi`/`journal_ref`.

## Project layout

```
src/
  config.ts              env-driven config, safe defaults
  app.ts                 Express app: routing, api_key gate, error handler
  server.ts              listen + graceful shutdown
  lib/{cache,http,errors,single-flight}.ts
  mcp/
    server.ts            MCP server: tool registration + stdio transport
    tools.ts             tool schemas, rendering, and the engine calls
  engines/arxiv/
    params.ts            query contract (zod) + arXiv query builder
    parse.ts             Atom XML → normalized results
    index.ts             orchestration + response envelope
    types.ts             result shapes
                         (HTTP fetch + rate limiting are shared in lib/http.ts)
test/                    parser, params, HTTP and coalescing tests (real arXiv fixtures)
```

The engine lives under `src/engines/arxiv/` precisely so a second engine
(`src/engines/<name>/`) can be added behind the same `engine=` switch — the way
SearchAPI's own catalogue grows.

## Scripts

| Command            | What it does                          |
| ------------------ | ------------------------------------- |
| `npm run dev`      | Hot-reloading dev server (tsx).       |
| `npm run build`    | Type-check + compile to `dist/`.      |
| `npm start`        | Run the compiled server.              |
| `npm test`         | Run the Vitest suite.                 |
| `npm run mcp`      | Run the MCP server from source.       |
| `npm run mcp:start`| Run the compiled MCP server.          |
| `npm run typecheck`| Type-check only.                      |

## Deploy

A [`Dockerfile`](Dockerfile) (multi-stage, non-root) and a [`render.yaml`](render.yaml)
blueprint are included. On [Render](https://render.com): **New → Blueprint**, point it at
this repo, deploy. Works anywhere that runs a container and sets `PORT`.

## License

[MIT](LICENSE) © Oleg Maksimov
