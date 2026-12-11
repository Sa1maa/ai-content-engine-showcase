// Excerpt from the production code (private repo). Written by Claude Code under my direction.
// Imports from other modules are trimmed; the logic is unchanged.

/**
 * Seeded-error evaluation for the claim audit: plant known errors in an
 * article's text, run the extractor and auditor over it, and score what they
 * did with each planted error. Pure functions — src/claim-audit-eval.ts does the
 * I/O and the agent calls.
 *
 * Why seeded errors: the auditor's value is its error rates, not its design.
 * Recall on planted errors (by type) and false flags on untouched claims are
 * the two numbers that say whether it works; nothing about the architecture
 * does.
 */
import type { AuditClaim, CheckedVerdict, ClaimType } from './verdict-policy';
import { normalizeForMatch } from './verdict-policy';

export interface Mutation {
  type: ClaimType;
  /** Verbatim sentence from the article text. */
  original_sentence: string;
  /** The same sentence with exactly one fact made wrong. */
  mutated_sentence: string;
  /** What was changed and what the truth was — the ground truth for scoring. */
  truth_note: string;
}

export interface AppliedMutation extends Mutation {
  applied: boolean;
}

/** Replace each mutation's original sentence in `text`; exact first, then
 *  whitespace-insensitive. Unmatched mutations are kept, marked unapplied. */
export function applyMutations(
  text: string,
  mutations: Mutation[],
): { text: string; applied: AppliedMutation[] } {
  let out = text;
  const applied: AppliedMutation[] = [];
  for (const m of mutations) {
    const original = m.original_sentence?.trim() ?? '';
    const mutated = m.mutated_sentence?.trim() ?? '';
    if (!original || !mutated || original === mutated) {
      applied.push({ ...m, applied: false });
      continue;
    }
    if (out.includes(original)) {
      out = out.replace(original, mutated);
      applied.push({ ...m, applied: true });
      continue;
    }
    const loose = new RegExp(
      original
        .split(/\s+/)
        .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s+'),
    );
    if (loose.test(out)) {
      out = out.replace(loose, mutated);
      applied.push({ ...m, applied: true });
      continue;
    }
    applied.push({ ...m, applied: false });
  }
  return { text: out, applied };
}

function tokens(s: string): Set<string> {
  return new Set(normalizeForMatch(s).split(' ').filter((t) => t.length > 2));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

const COVER_JACCARD = 0.5;

/** Did this extracted claim come from the mutated sentence? */
export function claimCoversMutation(claim: AuditClaim, m: Mutation): boolean {
  const mutated = normalizeForMatch(m.mutated_sentence);
  if (!mutated) return false;
  for (const candidate of [claim.sentence, claim.claim]) {
    const c = normalizeForMatch(candidate);
    if (!c) continue;
    if (c.includes(mutated) || mutated.includes(c)) return true;
    if (jaccard(tokens(candidate), tokens(m.mutated_sentence)) >= COVER_JACCARD) return true;
  }
  return false;
}

export interface EvalPageResult {
  pageId: string;
  mutations: AppliedMutation[];
  claims: AuditClaim[];
  verdicts: CheckedVerdict[];
}

export interface RecallCounts {
  seeded: number;
  /** A claim covering the mutated sentence was extracted at all. */
  extracted: number;
  contradictedRaw: number;
  flaggedRaw: number;
  contradictedEff: number;
  flaggedEff: number;
}

export interface EvalSummary {
  byType: Record<string, RecallCounts>;
  total: RecallCounts;
  untouched: {
    claims: number;
    supported: number;
    unverifiable: number;
    outdated: number;
    contradictedRaw: number;
    contradictedEff: number;
    quoteVerifiedShare: number;
    /** Why quotes failed, so a fetch problem is never read as an auditor problem. */
    quoteChecks: Record<string, number>;
  };
  /** Untouched claims the auditor calls contradicted — real errors or auditor errors; a human decides. */
  falsePositives: Array<{
    pageId: string;
    claim: string;
    verdict: string;
    source_url?: string;
    quote?: string;
    note: string;
  }>;
  /** Planted errors nothing caught, with what would have caught them. */
  misses: Array<{
    pageId: string;
    type: ClaimType;
    mutated_sentence: string;
    truth_note: string;
    stage: 'extraction' | 'verification';
    /** For verification misses: the covering verdicts' raw verdict and quote check. */
    verdicts?: string[];
  }>;
}

const empty = (): RecallCounts => ({
  seeded: 0,
  extracted: 0,
  contradictedRaw: 0,
  flaggedRaw: 0,
  contradictedEff: 0,
  flaggedEff: 0,
});

export function scoreEval(pages: EvalPageResult[]): EvalSummary {
  const byType: Record<string, RecallCounts> = {};
  const total = empty();
  const untouched = {
    claims: 0,
    supported: 0,
    unverifiable: 0,
    outdated: 0,
    contradictedRaw: 0,
    contradictedEff: 0,
    quoteVerifiedShare: 0,
    quoteChecks: {} as Record<string, number>,
  };
  const falsePositives: EvalSummary['falsePositives'] = [];
  const misses: EvalSummary['misses'] = [];
  let withQuote = 0;
  let quoteVerified = 0;

  for (const page of pages) {
    const verdictById = new Map(page.verdicts.map((v) => [v.id, v]));
    const covered = new Set<string>();
    for (const m of page.mutations) {
      if (!m.applied) continue;
      const bucket = (byType[m.type] ??= empty());
      const covering = page.claims.filter((c) => claimCoversMutation(c, m));
      for (const c of covering) covered.add(c.id);
      const vs = covering.map((c) => verdictById.get(c.id)).filter((v): v is CheckedVerdict => !!v);
      const counts = {
        extracted: covering.length > 0,
        contradictedRaw: vs.some((v) => v.verdict === 'contradicted'),
        flaggedRaw: vs.some((v) => v.verdict !== 'supported'),
        contradictedEff: vs.some((v) => v.effective === 'contradicted'),
        flaggedEff: vs.some((v) => v.effective !== 'supported'),
      };
      for (const b of [bucket, total]) {
        b.seeded++;
        if (counts.extracted) b.extracted++;
        if (counts.contradictedRaw) b.contradictedRaw++;
        if (counts.flaggedRaw) b.flaggedRaw++;
        if (counts.contradictedEff) b.contradictedEff++;
        if (counts.flaggedEff) b.flaggedEff++;
      }
      if (!counts.extracted) {
        misses.push({ pageId: page.pageId, type: m.type, mutated_sentence: m.mutated_sentence, truth_note: m.truth_note, stage: 'extraction' });
      } else if (!counts.flaggedEff) {
        misses.push({
          pageId: page.pageId,
          type: m.type,
          mutated_sentence: m.mutated_sentence,
          truth_note: m.truth_note,
          stage: 'verification',
          verdicts: vs.map((v) => `${v.verdict}/${v.quote_check}${v.source_tier ? `/tier${v.source_tier}` : ''}`),
        });
      }
    }
    for (const c of page.claims) {
      if (covered.has(c.id)) continue;
      const v = verdictById.get(c.id);
      if (!v) continue;
      untouched.claims++;
      untouched.quoteChecks[v.quote_check] = (untouched.quoteChecks[v.quote_check] ?? 0) + 1;
      if (v.quote) {
        withQuote++;
        if (v.quote_verified) quoteVerified++;
      }
      if (v.verdict === 'contradicted') untouched.contradictedRaw++;
      if (v.effective === 'contradicted') {
        untouched.contradictedEff++;
        falsePositives.push({ pageId: page.pageId, claim: c.claim, verdict: v.effective, source_url: v.source_url, quote: v.quote, note: v.note });
      } else if (v.effective === 'supported') untouched.supported++;
      else if (v.effective === 'outdated') untouched.outdated++;
      else untouched.unverifiable++;
    }
  }
  untouched.quoteVerifiedShare = withQuote ? quoteVerified / withQuote : 0;
  return { byType, total, untouched, falsePositives, misses };
}

/** Render the summary as a fixed-width table for the terminal. */
export function formatSummary(s: EvalSummary): string {
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '–');
  const row = (name: string, c: RecallCounts) =>
    `${name.padEnd(14)} ${String(c.seeded).padStart(6)} ${pct(c.extracted, c.seeded).padStart(9)} ${pct(c.contradictedRaw, c.seeded).padStart(9)} ${pct(c.flaggedRaw, c.seeded).padStart(9)} ${pct(c.contradictedEff, c.seeded).padStart(9)} ${pct(c.flaggedEff, c.seeded).padStart(9)}`;
  const lines = [
    `${'type'.padEnd(14)} ${'seeded'.padStart(6)} ${'extracted'.padStart(9)} ${'contra/raw'.padStart(9)} ${'flag/raw'.padStart(9)} ${'contra/eff'.padStart(9)} ${'flag/eff'.padStart(9)}`,
    ...Object.entries(s.byType)
      .sort((a, b) => b[1].seeded - a[1].seeded)
      .map(([t, c]) => row(t, c)),
    row('TOTAL', s.total),
    '',
    `untouched claims: ${s.untouched.claims} — supported ${s.untouched.supported}, unverifiable ${s.untouched.unverifiable}, outdated ${s.untouched.outdated}, contradicted raw ${s.untouched.contradictedRaw} / effective ${s.untouched.contradictedEff}; quotes verified ${Math.round(s.untouched.quoteVerifiedShare * 100)}%`,
    `quote checks on untouched claims: ${Object.entries(s.untouched.quoteChecks)
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`)
      .join(', ')}`,
  ];
  return lines.join('\n');
}
