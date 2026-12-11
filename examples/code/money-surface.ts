// Excerpt from the production code (private repo). Written by Claude Code under my direction.
// Imports from other modules are trimmed; the logic is unchanged.

/**
 * The money surface of a post body: the parts that earn or that someone placed
 * by hand on purpose, and that a re-push can silently delete.
 *
 *   - sponsored links (any <a> whose rel carries "sponsored"), by href
 *   - affiliate boxes, by their kicker title
 *   - marked blocks: At a glance, My picks, the ads-off marker
 *   - booking widgets (GetYourGuide data-gyg-widget, Stay22 embeds)
 *
 * Used twice: the push guard compares the live post with the outgoing body
 * (guardLiveLoss in publish.ts), and the weekly page-health scan compares this
 * week's live post with last week's snapshot. Pure functions, no I/O.
 *
 * Why: on 2026-11-15 a routine re-push of a travel site's costs page deleted a
 * hand-placed stay box (injectAffiliateCtas strips every affiliate-cta div not in
 * the spec), and nothing noticed for four days.
 */

export interface MoneySurface {
  /** Normalised hrefs of sponsored links, one entry per link (duplicates kept). */
  sponsored: string[];
  /** Kicker titles of affiliate-cta boxes. */
  boxes: string[];
  /** Marked blocks present in the body (each listed once). */
  blocks: string[];
  /** Booking widget embeds. */
  widgets: number;
}

const BLOCK_MARKERS: [string, RegExp][] = [
  ['At a glance box', /class="at-a-glance"/],
  ['My picks block', /class="our-picks"/],
  ['ads-off marker', /id="ad-management-config-settings"[^>]*data-blocklist-all="1"/],
];

/** /go/x, /go/x/ and https://site/go/x/ are the same link; &amp; and & too. */
export function normaliseHref(href: string): string {
  return href
    .replace(/&amp;/g, '&')
    .replace(/^https?:\/\/[^/]+(?=\/go\/)/i, '')
    .replace(/\/$/, '');
}

/**
 * A /go/ slug whose affiliates.json entry has a direct `href` (Amazon) is
 * rewritten to that href on every push (affiliate-inline.ts), so the two forms
 * are the same link. Build the alias map once per site and pass it to
 * moneySurface on both sides of a comparison.
 */
export function goAliases(affiliates: Record<string, { go_slug: string; href?: string }>): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of Object.values(affiliates)) if (e.href) m.set(`/go/${e.go_slug}`, normaliseHref(e.href));
  return m;
}

export function moneySurface(html: string, aliases?: Map<string, string>): MoneySurface {
  const sponsored: string[] = [];
  for (const tag of html.match(/<a\b[^>]*>/gi) || []) {
    if (!/\brel="[^"]*\bsponsored\b/i.test(tag)) continue;
    const href = tag.match(/\bhref="([^"]*)"/i)?.[1];
    if (!href) continue;
    const n = normaliseHref(href);
    sponsored.push(aliases?.get(n) ?? n);
  }
  const boxes: string[] = [];
  for (const m of html.matchAll(/<div class="affiliate-cta">\s*<p class="affiliate-cta-kicker"><strong>([^<]*)<\/strong>/g)) {
    boxes.push(m[1].trim());
  }
  const untitled = (html.match(/<div class="affiliate-cta">/g) || []).length - boxes.length;
  for (let i = 0; i < untitled; i++) boxes.push('(untitled box)');
  const blocks = BLOCK_MARKERS.filter(([, re]) => re.test(html)).map(([name]) => name);
  const widgets = (html.match(/\bdata-gyg-widget="/g) || []).length + (html.match(/stay22\.com\/embed\//g) || []).length;
  return { sponsored, boxes, blocks, widgets };
}

/** Items in `before` that `after` has fewer of (multiset difference, each missing copy listed). */
function missing(before: string[], after: string[]): string[] {
  const left = new Map<string, number>();
  for (const x of after) left.set(x, (left.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of before) {
    const n = left.get(x) ?? 0;
    if (n > 0) left.set(x, n - 1);
    else out.push(x);
  }
  return out;
}

/**
 * What `after` has lost compared with `before`, one human-readable line per
 * loss. Additions are never losses. Empty array = nothing lost.
 */
export function surfaceLosses(before: MoneySurface, after: MoneySurface): string[] {
  const out: string[] = [];
  const links = missing(before.sponsored, after.sponsored);
  if (links.length) out.push(`${links.length} affiliate link(s): ${[...new Set(links)].join(', ')}`);
  for (const b of missing(before.boxes, after.boxes)) out.push(`box "${b}"`);
  for (const b of missing(before.blocks, after.blocks)) out.push(b);
  if (after.widgets < before.widgets) out.push(`${before.widgets - after.widgets} booking widget(s)`);
  return out;
}
