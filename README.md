# AI content engine: a showcase

A one-person publishing business run by a multi-agent AI pipeline. In 2026 it took 16 websites from an empty spec to live, with 700+ published pages in English and Finnish. Each page is researched, drafted, gate-checked, scored, fact-audited and published by the system, and a human reads it before release.

This repo is a showcase, not the production code. It explains how the system works, what I measured, and what I changed because of the measurements. It includes a few excerpts from the real code and agent rules. The production repository is private because it holds site plans and partner setups.

**My role:** I designed the architecture, wrote the agent instructions and quality rules, built the evaluations, and run the sites. The code is written by Claude Code under my direction, and I review and operate it. That split is deliberate, and it is how I work.

## How a page gets made

```mermaid
flowchart LR
    S[Site spec<br/>pages, intent, links] --> D[Derive<br/>brief per page]
    D --> R[Research agent<br/>web search, every figure<br/>stored with its source quote]
    R --> W[Writer agent]
    W --> G{Structural gate<br/>code, no AI}
    G -- fail: named violations --> W
    G -- pass --> Q{QA agent<br/>tone, accuracy,<br/>completeness}
    Q -- fail: notes --> W
    Q -- pass --> C[Cutter agent<br/>only if over length]
    C --> A[Claim audit<br/>blind fact-check<br/>against sources]
    A --> H[Human review]
    H --> P[Publish<br/>WordPress or static site<br/>on Cloudflare]
    P --> M[Weekly health checks,<br/>Search Console + GA4,<br/>refresh list]
```

| Layer | What it catches | How |
|---|---|---|
| Structural gate | Wrong headings, links in the wrong place, length overruns, banned phrasing, first-person stories with no source | Deterministic code. Free, instant, never argues |
| QA agent | Tone, reader value, completeness, numbers missing from the research | Model with a rubric. A signal, not a verdict |
| Claim audit | A wrong figure that every earlier layer accepted because the research itself was wrong | Blind auditor, ranked sources, quote re-checked by code |
| Human | Judgment calls | I read the page before it goes live |

## Design principles

1. **Hard guarantees live in code, judgment lives in the model.** If a rule can be tested, a script tests it. The model handles only what code cannot, such as tone, relevance and reading a source. This is why a cheaper model was enough for fact-checking (see below).
2. **Tools gather data, agents reason.** Tools fetch, query and compute. They never call a model. Each agent gets its own instructions and does all its own reasoning, so no decision hides inside a helper.
3. **Measure the AI before trusting it.** Every change to the auditor's model or rules is re-scored on planted errors. A design that sounds right counts for nothing until it does well on that test.
4. **Unconfirmed evidence is no evidence.** An auditor verdict whose quote cannot be found on the fetched page is voided automatically, whichever way it pointed.
5. **Guards against the pipeline's own mistakes.** A re-publish that would remove affiliate links, booking widgets or images from a live page is refused. Posts edited by hand in WordPress are never overwritten silently.
6. **Cost has a hard ceiling.** All agent work runs on a flat-rate subscription. On a usage limit the run stops and reports the reset time. It never falls back to per-token billing on its own.

## The case study worth reading

[**Picking a fact-checking model with planted errors**](docs/fact-check-eval.md). A seeded-error test showed that the smaller, cheaper model caught more planted errors than the larger one, and ran 4x faster. It also showed why: the larger model talked itself out of a contradiction.

## What else the system does

- **Research with receipts.** Every figure the writer may use is stored with the exact source sentence and re-checked on the fetched page. A dated quote is tested against this year and next, so last year's announcement gets caught.
- **Length control.** Each page has a word ceiling and each section gets a budget. A separate cutter agent trims overlong drafts, and the cut ships only if no link, quote or structure is lost.
- **Two publishing targets.** WordPress for the older sites. For the newer ones, a static renderer (Astro on Cloudflare) builds each site from its database.
- **Operations on a schedule.** A job queue, weekly page-health scans, a monthly list of pages losing search ground, index-coverage checks, and a Friday recap agent that summarises the week.
- **Distribution.** A Pinterest lane: a planner weighs season against search demand, a pin-writing agent drafts the pins, templates render them, and they post through the API.

## In this repo

| Path | What it is |
|---|---|
| [docs/architecture.md](docs/architecture.md) | The pipeline stage by stage, with the reason each stage exists |
| [docs/fact-check-eval.md](docs/fact-check-eval.md) | The seeded-error evaluation and model comparison |
| [examples/agent-rules/auditor.md](examples/agent-rules/auditor.md) | The fact auditor's instructions, as used in production |
| [examples/agent-rules/saboteur.md](examples/agent-rules/saboteur.md) | The agent that plants errors for the test |
| [examples/code/verdict-policy.ts](examples/code/verdict-policy.ts) | The code that turns an auditor's answer into an action, and voids unconfirmed evidence |
| [examples/code/eval-scoring.ts](examples/code/eval-scoring.ts) | How planted-error recall and false alarms are scored |
| [examples/code/money-surface.ts](examples/code/money-surface.ts) | The guard that stops a re-publish from deleting what earns |

Stack: Claude (Opus, Sonnet, Haiku) via the Anthropic SDK and Claude Agent SDK, TypeScript, SQLite, Astro, Cloudflare Workers, WordPress REST API, Google Search Console and GA4 APIs, Pinterest API.

Contact: [linkedin.com/in/villelaukkanen](https://www.linkedin.com/in/villelaukkanen) · [villelaukkanen.com](https://villelaukkanen.com)
