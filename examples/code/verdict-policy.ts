// Excerpt from the production code (private repo). Written by Claude Code under my direction.
// Imports from other modules are trimmed; the logic is unchanged.

/**
 * Claim audit — shared types and pure helpers for the source-grounded fact
 * layer (claim extraction → blind verification → policy). No AI, no network:
 * everything here is deterministic and unit-tested; the agents live elsewhere.
 *
 * Why a separate layer: the earlier fact checks verify that the
 * article matches the brief, and QA scores accuracy against the brief. All
 * three are closed-world — a wrong figure in research passes every gate. This
 * layer checks claims against primary sources fetched live, and it is blind:
 * the verifier never sees the article or the research, only the claim, so it
 * cannot inherit the researcher's mistake.
 */

export const CLAIM_TYPES = [
  'spec',
  'procedure',
  'causal',
  'compatibility',
  'legal',
  'safety',
  'price',
  'date',
  'health',
] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];
export type ClaimRisk = 'high' | 'medium';
export const VERDICTS = ['supported', 'contradicted', 'unverifiable', 'outdated'] as const;
export type Verdict = (typeof VERDICTS)[number];
export type AuditAction = 'block' | 'revise' | 'flag' | 'ok';

export interface AuditClaim {
  id: string;
  /** The sentence in the article the claim came from, verbatim. */
  sentence: string;
  /** The claim restated so it stands alone — entities named, no pronouns. */
  claim: string;
  type: ClaimType;
  risk: ClaimRisk;
}

export interface AuditVerdict {
  id: string;
  verdict: Verdict;
  source_url?: string;
  /** Verbatim passage from the source that decides the verdict. */
  quote?: string;
  source_tier?: 1 | 2 | 3;
  note: string;
}

/** Outcome of the deterministic quote check — kept separately from the
 *  verdict so a fetch problem is never mistaken for an auditor problem. */
export type QuoteCheck = 'verified' | 'not_found' | 'unreachable' | 'no_quote' | 'no_source' | 'blocked_source' | 'skipped';

const QUOTE_CHECK_REASON: Record<QuoteCheck, string> = {
  verified: 'quote confirmed',
  blocked_source: "source is on the site's blocked list",
  not_found: 'quote not found in source',
  unreachable: 'source unreachable for the automated check',
  no_quote: 'no quote given',
  no_source: 'no source given',
  skipped: 'not checked',
};

export interface CheckedVerdict extends AuditVerdict {
  /** Whether `quote` was found in the fetched source text. */
  quote_verified: boolean;
  quote_check: QuoteCheck;
  /** The verdict after the quote check: unconfirmed evidence is no evidence. */
  effective: Verdict;
  action: AuditAction;
}

export interface SourceTiers {
  /** Primary sources: manufacturers' own documentation, standards, statutes, peer review. */
  tier1: string[];
  /** Established secondary sources: major retailers' spec pages, official bodies, major press. */
  tier2: string[];
  /** Never evidence, not even for a quote: competitor and AI-written guide sites (2026-11-05). */
  blocked?: string[];
}

/** Tiers every site starts from; a site adds its manufacturers and institutions. */
export const DEFAULT_TIERS: SourceTiers = {
  tier1: [
    '.gov',
    '.edu',
    'nih.gov',
    'who.int',
    'europa.eu',
    'iso.org',
    'ul.com',
    'nfpa.org',
    'iccsafe.org',
    'doi.org',
    'nature.com',
    'sciencedirect.com',
    'jamanetwork.com',
    'thelancet.com',
    'bmj.com',
    'cochranelibrary.com',
    // Peer-reviewed publishers' journal sites (tier 1 per the auditor skill).
    'plos.org',
    'mdpi.com',
    'springer.com',
    'wiley.com',
    'frontiersin.org',
    'oup.com',
    'tandfonline.com',
    'lww.com',
    'sagepub.com',
    'physiology.org',
    'ahajournals.org',
  ],
  tier2: [
    'homedepot.com',
    'lowes.com',
    'amazon.com',
    'bhphotovideo.com',
    'consumerreports.org',
    'nytimes.com',
    'bbc.com',
    'bbc.co.uk',
    'reuters.com',
    'apnews.com',
    'mayoclinic.org',
    'clevelandclinic.org',
    'harvard.edu',
    'britannica.com',
  ],
};

/**
 * Fold text for comparison: case, unicode punctuation, thousands separators,
 * unit spacing (400V = 400 V) and everything that is not a letter, digit or %
 * — but keep decimal points so 6.8 kW and 68 kW stay different.
 */
export function normalizeForMatch(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/(\d),(\d{3})\b/g, '$1$2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .replace(/(\d)\.(\d)/g, '$1DECIMAL$2')
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .replace(/DECIMAL/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

const SHINGLE = 6;
// One stray token (a footnote marker, a decoded symbol) inside an 18-word quote
// breaks five of thirteen shingles; 0.6 still passes that and still rejects a
// paraphrase, which shares almost none.
const SHINGLE_HIT_RATIO = 0.6;

/**
 * Does `quote` appear in `pageText`? Exact after folding; long quotes may also
 * pass on a 6-word shingle overlap of 60%, which absorbs an extractor's stray
 * footnote marker or line break without letting a paraphrase through.
 */
export function quoteAppears(pageText: string, quote: string): boolean {
  const q = normalizeForMatch(quote);
  const p = normalizeForMatch(pageText);
  if (q.length === 0 || p.length === 0) return false;
  if (p.includes(q)) return true;
  const words = q.split(' ');
  if (words.length < SHINGLE + 2) return false;
  let hits = 0;
  const total = words.length - SHINGLE + 1;
  for (let i = 0; i < total; i++) {
    if (p.includes(words.slice(i, i + SHINGLE).join(' '))) hits++;
  }
  return hits / total >= SHINGLE_HIT_RATIO;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

/**
 * Tier of a source URL by hostname suffix; anything unlisted is tier 3.
 * An entry with a path ("s3.amazonaws.com/maker-docs") matches
 * that exact host and path prefix only, for a maker's files on a shared host
 * where listing the host would admit anyone's bucket.
 */
/** Does the URL's host (and path, for entries with one) match an entry of the list? */
export function hostMatches(url: string, list: string[]): boolean {
  const host = hostOf(url);
  if (!host) return false;
  const path = pathOf(url);
  return list.some((d) => {
    const entry = d.toLowerCase().replace(/^www\./, '');
    const slash = entry.indexOf('/');
    if (slash >= 0) {
      const prefix = entry.slice(slash).replace(/\/+$/, '');
      return host === entry.slice(0, slash) && (path === prefix || path.startsWith(prefix + '/'));
    }
    return entry.startsWith('.') ? host.endsWith(entry) : host === entry || host.endsWith('.' + entry);
  });
}

export function sourceTier(url: string, tiers: SourceTiers = DEFAULT_TIERS): 1 | 2 | 3 {
  if (hostMatches(url, tiers.tier1)) return 1;
  if (hostMatches(url, tiers.tier2)) return 2;
  return 3;
}

/** A blocked host is never evidence; the verdict is voided as if it had no source. */
export function isBlockedSource(url: string, tiers: SourceTiers = DEFAULT_TIERS): boolean {
  return hostMatches(url, tiers.blocked ?? []);
}

export function mergeTiers(base: SourceTiers, extra?: Partial<SourceTiers>): SourceTiers {
  return {
    tier1: [...base.tier1, ...(extra?.tier1 ?? [])],
    tier2: [...base.tier2, ...(extra?.tier2 ?? [])],
    blocked: [...(base.blocked ?? []), ...(extra?.blocked ?? [])],
  };
}

// ── Policy ───────────────────────────────────────────────────────

/** Verdict × risk → what happens to the page. The queue a human sees is
 *  `block` and `revise`; `flag` is logged; `ok` is stored with its source. */
export function decideAction(effective: Verdict, risk: ClaimRisk): AuditAction {
  switch (effective) {
    case 'supported':
      return 'ok';
    case 'contradicted':
      return risk === 'high' ? 'block' : 'revise';
    case 'unverifiable':
    case 'outdated':
      return risk === 'high' ? 'revise' : 'flag';
  }
}

/**
 * Apply the quote check and the policy. A verdict whose quote is not in the
 * fetched source is evidence the auditor imagined — it becomes unverifiable
 * whichever way it pointed, and the note says why. Tier-3 support is not
 * support either: a claim confirmed only by a blog stays unverifiable.
 */
/** Two rules the skill states, made true for any auditor model:
 *  - prices move, so a current price that differs from the claim is "outdated"
 *    (revise or flag), never a block;
 *  - a contradiction is always surfaced, but one whose only source is tier 3
 *    (a blog, a forum) is flagged for a human, never a block. */
export function applyVerdictPolicy(v: CheckedVerdict, type: ClaimType, risk: ClaimRisk): CheckedVerdict {
  if (v.effective !== 'contradicted') return v;
  if (type === 'price') {
    return {
      ...v,
      effective: 'outdated',
      action: decideAction('outdated', risk),
      note: `${v.note} [price differs — treated as outdated, prices move]`.trim(),
    };
  }
  if (v.source_tier === 3 && v.action === 'block') {
    return { ...v, action: 'flag', note: `${v.note} [tier-3 source — flagged for a human, not blocked]`.trim() };
  }
  return v;
}

export function finalizeVerdict(
  v: AuditVerdict,
  risk: ClaimRisk,
  quoteCheck: QuoteCheck,
  tier: 1 | 2 | 3 | undefined,
  /** Extra detail for the reviewer, e.g. the HTTP status of an unreachable source. */
  detail?: string,
): CheckedVerdict {
  const quoteVerified = quoteCheck === 'verified';
  let effective: Verdict = v.verdict;
  let note = v.note;
  if (v.verdict !== 'unverifiable') {
    if (!quoteVerified) {
      effective = 'unverifiable';
      const reason = detail ? `${QUOTE_CHECK_REASON[quoteCheck]} (${detail})` : QUOTE_CHECK_REASON[quoteCheck];
      note = `${note} [${reason} — evidence unconfirmed]`.trim();
    } else if (v.verdict === 'supported' && tier === 3) {
      effective = 'unverifiable';
      note = `${note} [only a tier-3 source — not accepted as verification]`.trim();
    }
  }
  return {
    ...v,
    source_tier: tier ?? v.source_tier,
    quote_verified: quoteVerified,
    quote_check: quoteCheck,
    effective,
    note,
    action: decideAction(effective, risk),
  };
}

