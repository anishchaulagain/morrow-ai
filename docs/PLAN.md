# Morrow AI — Implementation Plan

## Decisions

| Area      | Choice                         | Why                                                                                                                                                 |
| --------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repo      | pnpm workspace + Turborepo     | One language end to end; shared types between engine, API and dashboard without a publish step.                                                     |
| Dashboard | Next.js 15, App Router         | Server components suit read-heavy trace and metric views.                                                                                           |
| API       | Fastify (Node 22)              | Long-running verification jobs and streaming run progress do not belong in Next.js route handlers.                                                  |
| Database  | Postgres 16 + pgvector, Prisma | Relational trace data with vector retrieval in one engine. Docker Compose for local parity.                                                         |
| Models    | OpenAI-compatible adapter      | One adapter covers Ollama, vLLM, LM Studio, Together, Groq and OpenRouter. The specific open-source model is a config value, not a code dependency. |

## Architecture

```
apps/
  web/        Next.js dashboard
  api/        Fastify API + background worker
packages/
  core/       domain types and Zod schemas (claims, evidence, verdicts, decisions)
  providers/  LanguageModel interface, OpenAI-compatible and mock adapters
  ingest/     PDF -> page rasters + text spans with bounding boxes
  verify/     the verification engine
  db/         Prisma schema, migrations, client
docker/       Postgres + pgvector
```

Dependencies point one way: `core` depends on nothing, `providers`/`ingest`/`verify`
depend on `core`, apps depend on packages. `verify` never imports `db` — it is a pure
function from claims to verdicts, which is what makes it testable without a database.

## The v1 vertical slice

One path, working end to end: ingest a PDF, extract structured fields, verify every
field against the document, decide what to do, persist the trace, inspect it in the
dashboard.

| #   | Stage                    | What it does                                                                                                                                                                   |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Ingest                   | `pdfjs-dist` text items with transform matrices become normalised spans with bounding boxes, plus a page raster for the viewer.                                                |
| 2   | Extract                  | A schema-constrained model call returns each field as `value` + `sourceQuote` + `claimedPage`.                                                                                 |
| 3   | Deterministic validation | Schema conformance, type and format rules, cross-field arithmetic, date and currency sanity. No model involved — exact, cheap, runs first.                                     |
| 4   | Evidence grounding       | Locate `sourceQuote` in the real page text (exact, then normalised, then fuzzy). Produces the bounding box. A quote that is absent from the document is a fabricated citation. |
| 5   | Coordinate verification  | Does the matched box actually contain the claimed value, on the claimed page? Catches right-answer-wrong-location errors that text-only checks miss.                           |
| 6   | Judge                    | A second pass, ideally a different model, rates entailment of value against evidence: supported / contradicted / unsupported.                                                  |
| 7   | Calibration              | Fuse the signals into one confidence; track ECE and Brier score against labelled data so a stated 90% means something.                                                         |
| 8   | Decision                 | accept / correct / regenerate (bounded, escalating retries) / escalate to human review.                                                                                        |
| 9   | Trace                    | Every step persisted with prompt version, model, tokens, cost, latency, inputs, outputs and verdicts.                                                                          |
| 10  | Dashboard                | Run list, trace timeline, document viewer with bounding-box overlay, verdict panel, review queue, metrics overview.                                                            |

Stages run cheapest-first and short-circuit. A field whose citation does not exist in
the document is rejected before a single judge token is spent.

## Phases

- **P0 Foundation** — workspace tooling, strict TypeScript, ESLint/Prettier, Vitest,
  Docker Postgres + pgvector, the full Prisma schema, CI. _(current)_
- **P1 Core + providers** — domain schemas, `LanguageModel` interface, OpenAI-compatible
  and mock adapters, token/cost accounting, retry and timeout handling.
- **P2 Ingest** — PDF parsing, bounding-box normalisation, page rasterisation, a span
  index with fuzzy search.
- **P3 Verify engine** — stages 3 to 8, each a pure function, composed by an
  orchestrator. The heaviest test coverage in the repo lives here.
- **P4 API** — Fastify routes, job queue, trace writer, SSE for live run progress.
- **P5 Dashboard** — overview metrics, trace explorer, document inspector with overlays,
  review queue.
- **P6 Eval harness** — gold dataset format, batch runner, regression gate that fails CI
  when reliability drops against a baseline.

Deliberately out of scope for v1, with seams left in place: multi-model benchmarking
matrix, agent workflow visualisation, the RAG module, prompt-version A/B testing.

## Conventions

- Conventional Commits, small and scoped.
- Strict TypeScript everywhere, including `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`.
- Tests run against the mock provider. CI needs no model host and no API key.
