# Architecture

Each site is a JSON spec (pages, search intent, the reader, internal links, partner offers) plus its own agent instructions, which sit on top of shared base rules. Each site has its own SQLite database. One pipeline drives every site.

## Stages

| Stage | Agent or code | Why it exists |
|---|---|---|
| Derive | Code | Turns the spec into a brief per page: reader, intent, must-cover points, links, word budget per section. Refuses to run if a page would be an orphan with no inbound links. |
| Research | Agent with web search | Fills the brief's gaps. Every figure is stored with its source quote, and the quote is re-checked on the fetched page. Warnings, not a gate. |
| Write | Agent | Drafts from the brief and research only. It may use first-person experience only from the site owner's own recorded lines. |
| Structural gate | Code | Checks headings, link placement, length, banned phrasing and unsourced first-person stories. A failure goes back to the writer with the named violations. |
| QA | Agent | Scores tone, accuracy against research, completeness and reader value. Below the threshold, the draft goes back once with notes. |
| Cut | Agent | Only for drafts more than 10% over length. The cut ships only if no link is lost, no figure is added, quotes are unchanged and the structure holds. |
| Claim audit | Agents + code | Open-world fact-check against ranked sources. See [fact-check-eval.md](fact-check-eval.md). |
| Review check | Code | A list of the faults I kept finding by hand while reading pages, now tested by a script before I read anything. |
| Publish | Code | WordPress (pending review) or static staging. Guards refuse to remove what earns money from a live page, or to overwrite hand edits. |

## Operations

- **Job queue:** one pipeline run at a time per site, billing set per job. A usage limit requeues the job and stops the runner with the reset time.
- **Weekly:** page-health scan (broken markup, lost affiliate links, dead redirects), index-coverage check, and an AI-written recap of the week across all sites and repositories.
- **Monthly:** a refresh list of pages losing search ground, measured against both the previous 28 days and the same weeks a year earlier, so a seasonal dip doesn't flag every page.

## A rule about rules

When I find a fault while reading a page, I fix it at the highest level it applies to:

1. A script check, if code can test it.
2. The shared writer and QA rules, if it holds on every site.
3. The site's own rules.

Then it gets fixed on every page and sister site that has it. A fault fixed only in one site's notes comes back on the next site.
