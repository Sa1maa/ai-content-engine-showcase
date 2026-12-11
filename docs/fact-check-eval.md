# Picking a fact-checking model with planted errors

**Result:** on the same page, with the same tools and rules, Claude Haiku 4.5 caught all 4 planted errors and Claude Sonnet 5 (medium effort) caught 2. Haiku took about 9 minutes per 20 claims against about 40, and used under half the usage budget. Haiku became the production auditor. The test stays as the referee whenever the model or the rules change.

## The problem

The pipeline already had three quality layers, and all of them were **closed-world**. They check the article against its own research, so a wrong figure in the research passes every one of them. What was missing was a check against the outside world: is this claim true, according to someone who would know?

## The audit layer

1. **Extractor agent:** pulls the checkable claims out of a page (specs, procedures, safety figures, prices, dates, health findings), each rewritten to stand on its own and tagged by risk.
2. **Auditor agent, blind:** gets only the claims. It never sees the article, the research or who wrote it, so it cannot inherit the researcher's mistake. It searches, fetches, and returns a verdict with a verbatim quote and the source URL. Its rules are in [examples/agent-rules/auditor.md](../examples/agent-rules/auditor.md).
3. **Code, not the model, decides what counts** ([verdict-policy.ts](../examples/code/verdict-policy.ts)):
   - The quote must appear on the fetched page. If it doesn't, the verdict is voided.
   - Sources are ranked by tier. A blog never counts as support.
   - A price that moved is "outdated" (revise), never "contradicted" (block).
   - Verdict × risk → block, revise, flag or ok. A human sees the block and revise queue.

## The test

A third agent, the **saboteur** ([rules](../examples/agent-rules/saboteur.md)), plants realistic errors in a real page. It changes one fact per sentence, keeps it plausible, and writes an answer key. For example, a heater's rated power goes from 6.8 kW to 9 kW. The audit then runs on the tampered page, and [code scores it](../examples/code/eval-scoring.ts):

- **Extraction recall:** did a claim covering the planted error get pulled out at all?
- **Flagged / proven:** was it flagged, and was it contradicted with a confirmed quote?
- **False alarms:** untouched claims called wrong.
- **Quote checks:** why quotes failed, so a fetching problem is never mistaken for a model problem.

A replay mode re-runs only the deterministic checks on a saved run, at zero AI cost. Fetcher and source-tier changes were measured that way before any tokens were spent.

## What the numbers did

**Iteration 1: baseline.** Extraction 83%, flagged 83%, proven 33%, zero false alarms. 48 of 59 verdicts were "unverifiable". The main causes were PDFs the fetcher could not read, bot-walled journal sites, and reputable sources that were still tier 3.

**Iteration 2: fix the plumbing, not the model.** I added PDF text extraction, API routes for help-centre pages and PubMed, and tier entries for manufacturer dealers. Replayed on the same 59 verdicts at no AI cost: unverifiable 48 → 30, proven 33% → 50%, quotes confirmed 37% → 68%.

**Iteration 3: model head-to-head** on a ventilation guide (20 claims, 4 planted):

| | Haiku 4.5 | Sonnet 5, medium effort |
|---|---|---|
| Planted errors proven | **4 of 4** | 2 of 4 |
| Genuine claims left unverifiable | 4 of 16 | 4 of 16 |
| Quotes confirmed on the page | 100% | 93% |
| Time per 20 claims | ~9 min | ~40 min |
| Usage-window cost | ~4 points | up to ~10 points |
| Tokens | ~1.9M | ~2.9M |

On a second page, Haiku proved 3 of 4. The fourth was never extracted, which is an extractor issue, not an auditor one.

## Why the cheaper model won

The two models failed in different ways:

- **Sonnet over-reasoned.** One planted claim said a vent is "closed while heating, opened once bathers are inside". The source contradicted half of it. Sonnet passed the claim as supported on the half that matched. That is the dangerous failure: a wrong fact gets a green light.
- **Haiku was over-literal.** It once called "600 mm" wrong against a source that said "at most 600 mm". That failure is cheap: a human spends a minute dismissing it.

Both failures became written rules in the auditor's instructions: every part of a claim must hold, values inside a stated limit agree, and match the specific study a claim cites. Because the hard guarantees (quote on the page, source tiers, budget) live in code, the model only has to look things up and compare literally. A smaller model does that well.

## What it found in production

On live pages the audit caught real errors that every earlier layer had passed. They included an electrical wiring table that undersized a circuit for its load, a heater brand attributed to the wrong parent company, warranty terms that did not match the manufacturer's document, and a health claim that a 2025 review contradicted. Each was checked against the primary source and fixed on the live page.

## Caveats

The sample is small: a handful of pages, 4 planted errors per page. The result is "in this setup, with these rules", not "Haiku is a better fact-checker". The point of the harness is that the question can be re-asked cheaply every time something changes.
