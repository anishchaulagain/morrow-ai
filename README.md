# Morrow AI

**A verification layer between your LLM and the application consuming its output.**

Most AI tooling answers "what did the model say?" and "what did it cost?". Morrow AI
answers a harder question: **should you believe it?**

It sits between a model and the code that depends on its output, checks every claim
against the source evidence, and decides whether the result should be accepted,
corrected, regenerated, or sent to a human — then records the whole decision so you can
reconstruct it months later.

> Status: early. The foundation and data model are in place; the verification engine is
> being built. See [docs/PLAN.md](docs/PLAN.md) for the phase plan.

---

## The idea

A model that returns a bare value can only ever be second-guessed by another model.
A model that must **point at the passage it used** can be checked against the document
itself — no second opinion required.

So every claim Morrow AI handles carries three things:

```jsonc
{
  "path": "invoice.total",
  "value": 1240.5,
  "sourceQuote": "Total due: $1,240.50", // <- the claim that can be checked
  "claimedPage": 2,
}
```

That one requirement turns a large class of hallucinations into a **string search**.
If the quote does not appear in the document, the field is wrong, and you know it
before spending a single token on a judge model.

## How verification works

Stages run cheapest-first and short-circuit. Deterministic checks cost microseconds;
judge models cost money and latency. There is no reason to pay for the second when the
first already has the answer.

| #   | Stage                        | Catches                                                                                                    |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | **Deterministic validation** | Schema violations, bad formats, line items that don't sum to the total. No model involved.                 |
| 2   | **Evidence grounding**       | Fabricated citations — a quoted passage that is nowhere in the document.                                   |
| 3   | **Coordinate verification**  | Right answer, wrong place. The value exists, but not in the region the model pointed at.                   |
| 4   | **Judge model**              | Contradiction and unsupported inference, where the evidence is real but doesn't say what the model claims. |
| 5   | **Calibration**              | Overconfidence. Tracks ECE and Brier score so a stated 90% actually means 90%.                             |
| 6   | **Decision**                 | Routes to `accept` / `correct` / `regenerate` / `escalate` under an explicit, versioned policy.            |

Every stage writes a verdict with a reason. Nothing is a black box score.

## What gets recorded

A run is only useful if you can take it apart afterwards. Morrow AI persists:

- the **trace** — every stage, with model, prompt version, tokens, cost, latency, input
  and output
- every **claim**, and the evidence that was found for it (including bounding boxes)
- every **verdict**, with the stage that produced it and why
- every **decision**, with the policy version that made it
- **human corrections**, which feed straight back into evaluation datasets

Which means you can answer: _why did this field get escalated on Tuesday, and would the
new prompt have caught it?_

## Architecture

```
apps/
  web/        Next.js dashboard — traces, metrics, document inspector, review queue
  api/        Fastify API + background worker
packages/
  core/       domain types and Zod schemas (claims, evidence, verdicts, decisions)
  providers/  LanguageModel interface, OpenAI-compatible and mock adapters
  ingest/     PDF -> page rasters + text spans with bounding boxes
  verify/     the verification engine
  db/         Prisma schema, migrations, client
docker/       Postgres 16 + pgvector
```

Dependencies point one way. `core` depends on nothing. `verify` never imports `db` — it
is a pure function from claims to verdicts, which is exactly why it can be tested
exhaustively without a database or a network.

### Models

Morrow AI talks to any **OpenAI-compatible** `/v1/chat/completions` endpoint, so one
adapter covers Ollama, vLLM, LM Studio, Together, Groq and OpenRouter. The model is a
config value, not a code dependency:

```bash
MORROW_BASE_URL="http://localhost:11434/v1"   # Ollama
MORROW_MODEL="qwen2.5:14b-instruct"
MORROW_JUDGE_MODEL="qwen2.5:14b-instruct"
```

Where possible the judge should be a **different** model from the generator. A judge
that shares the generator's blind spots cannot see the generator's mistakes.

There is also a deterministic `mock` provider. The test suite runs against it, so CI
needs no model host and no API key.

## Getting started

Requires Node 22+, pnpm 10+, and Docker.

```bash
pnpm install
cp .env.example .env

pnpm db:up          # Postgres 16 + pgvector on port 5433
pnpm db:migrate     # apply migrations
pnpm db:generate    # generate the Prisma client

pnpm test
```

| Command                       | What it does                                   |
| ----------------------------- | ---------------------------------------------- |
| `pnpm dev`                    | Run every app in watch mode                    |
| `pnpm build`                  | Build all packages and apps                    |
| `pnpm test`                   | Run the test suite (mock provider, no network) |
| `pnpm lint`                   | ESLint across the workspace                    |
| `pnpm typecheck`              | Strict TypeScript check                        |
| `pnpm db:up` / `pnpm db:down` | Start / stop Postgres                          |
| `pnpm db:studio`              | Open Prisma Studio                             |

Postgres binds to **5433**, not 5432, so it won't collide with an existing local
install.

## Roadmap

- [x] **P0** — workspace, strict TypeScript, linting, CI, full Postgres data model
- [ ] **P1** — provider layer: `LanguageModel` interface, OpenAI-compatible + mock adapters
- [ ] **P2** — ingest: PDF to text spans with bounding boxes
- [ ] **P3** — verification engine: validation, grounding, coordinates, judge, calibration, policy
- [ ] **P4** — API: runs, traces, review endpoints, live progress
- [ ] **P5** — dashboard: trace explorer, document inspector with overlays, review queue
- [ ] **P6** — evaluation: gold datasets, batch runner, regression gate in CI

Deliberately deferred, with seams left in place: multi-model benchmarking, agent
workflow visualisation, the RAG module, prompt-version A/B testing.

## License

Not yet licensed.
