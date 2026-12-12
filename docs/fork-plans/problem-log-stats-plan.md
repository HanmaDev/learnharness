# `problem_log_stats` — progress counts from Zadaci — plan (2026-12-12)

Why: the practice chat *Probni testovi i ponavljanje* has a „Pregled“ command (the DMS B season plan, `OneDrive\Ucenje\Takmicenja-matematika-B\Analiza-4-razred-poredjenje.md`). It asks the agent for a table by area, then by sub-topic: how many problems, how many solved alone on the first attempt, and where the learner usually fails (ideja / izvođenje / zapis). `problem_log_list` can't do it: one line per entry, capped at 80, no grouping. The season is about 650 problems. The plan's prompt already calls `problem_log_stats` when it exists, so the name is fixed.

Re-solve scheduling already exists and does not change.

## Learner decisions (2026-12-12)

1. Sub-topics: one flat table. A sub-topic appears once, whatever the problems' areas (Trigonometrija is under Algebra, Geometrija and Analiza in the archive).
2. Problems without an archive sub-topic count in one „bez podoblasti“ row.
3. `since` selects problems whose FIRST attempt is on or after that day; each keeps all its attempts.
4. „Pao na“ counts read every attempt's note (first tries and redos).
5. Default scope is `all` (the whole log); `course` narrows to this chat.
6. The result is ready Markdown tables with Serbian Latin headers the agent can show as they are.
7. An entry without a branch takes the archive's main area through its `trackerId`, else „bez oblasti“.

## The tool

`problem_log_stats`: read-only. Teacher and practice agents get it, exactly where `problem_log_list` is (a session's agents; not the prober).

Parameters, all optional:

- `scope`: `"all"` (default) or `"course"`. `course` uses the same test as `problem_log_list`: the entry was created in this chat or has an attempt from it.
- `since`: `YYYY-MM-DD`. Only problems whose first attempt is on or after that local day.
- `category`: a category id (`skola`, `takmicenja`, `fizika`, or the learner's own). An unknown id is an error that lists the valid ones.

## Counting

- A problem is a log entry with at least one attempt. Planned entries that were never attempted are not counted; the end of the header line says how many were left out, in the plan's wording (learner, after review). The words follow the number: „(1 planiran, još nerađen zadatak nije uračunat.)“, „(3 planirana, još nerađena zadatka nisu uračunata.)“, „(8 planiranih, još nerađenih nije uračunato.)“.
- **Area**: the entry's `branch`, matched to the app's list (`Algebra`, `Analiza`, `Geometrija`, `Kombinatorika`, `Teorija brojeva`, `Verovatnoća`, `Fizika`, `Ostalo`) ignoring case. Without a branch: the archive's main area through `trackerId`, else „bez oblasti“. Any other branch text is its own row.
- **Sub-topics**: the archive problem's areas after the first (`oblasti[1:]`), without main-area names, which the archive uses for a second main area (the Arhiva filter skips them too). A problem with two sub-topics counts in both, so this table has no total row; a note under it says so. No `trackerId`, an id the archive doesn't have, no sub-topics, or no archive on this computer → „bez podoblasti“. When the archive is missing, a line says the sub-topics are unknown.
- **First attempt**: the earliest attempt by time.
- Per group:
  - **Zadataka**: distinct problems.
  - **Pokušaja**: all attempts.
  - **Prvi pokušaj**: first-attempt counts as `čisto / sporo / hint / pročitao / nerešeno`.
  - **Sam na prvom**: `(clean + slow) / Zadataka` with a rounded percentage, e.g. `98/105 (93%)`. Fewer than 5 problems shows „premalo podataka (n)“ instead.
  - **Pao na (svi pokušaji)**: `ideja / izvođenje / zapis`. An attempt's note counts when it starts with „pao na“. Punctuation before the first word is skipped („pao na — ideja“). The words after it are read up to the first word that is neither a category nor a connector (`i`, `,`, `/`, `+`), or up to other punctuation. „izvod“ (the derivative) is not izvođenje. Grammatical forms count („ideji“, „izvođenju“, „zapisu“), as do Cyrillic, no diacritics („izvodjenje“) and any case. „pao na: ideja i zapis“ counts in both; „pao na: izvođenje, zaboravio zapis“ only in izvođenje. Entry notes (the Zadaci page's description) are not read.
- **Area order**: the app's branch order, then other branch texts A–Z, then „bez oblasti“, then **Ukupno**.
- **Sub-topic order**: most problems first, then A–Z; „bez podoblasti“ last.

## Result (example)

```
Pregled zadataka — ceo dnevnik · sve kategorije · od početka: 253 zadatka, 254 pokušaja. (8 planiranih, još nerađenih nije uračunato.)

### Po oblastima
| Oblast | Zadataka | Pokušaja | Prvi pokušaj (čisto / sporo / hint / pročitao / nerešeno) | Sam na prvom | Pao na, svi pokušaji (ideja / izvođenje / zapis) |
|---|---|---|---|---|---|
| Algebra | 105 | 106 | 95 / 3 / 6 / 1 / 0 | 98/105 (93%) | 4 / 2 / 1 |
| Kombinatorika | 4 | 4 | 3 / 0 / 1 / 0 / 0 | premalo podataka (4) | 0 / 1 / 0 |
| … |
| **Ukupno** | 253 | 254 | … | … | … |

### Po podoblastima
| Podoblast | (same columns) |
| Trigonometrija | 12 | … |
| bez podoblasti | 241 | … |

Zadatak sa više podoblasti broji se u svakoj od njih.
```

No problems match: a short message, plus "Try scope "all"" when the scope was `course`.

## Code

- `src/core/problem-stats.ts` (pure, new; exported from the core barrel): `failedOn(note)`, `problemStats(entries, { since }, archive)` and `problemStatsMarkdown(…)`.
- `src/server/tracker.ts`: `trackerAreas(id)`, which returns the archive's main area and sub-topics for an id, or null.
- `src/server/teacher-records.ts`: `problemStatsText(chatId, input)`. It applies scope and category, joins the archive, and renders.
- `src/agent/tools/aids.ts`: `ProblemStatsInput`, `AgentAids.problemStats`, and the `problem_log_stats` tool with its schema and description.
- `src/server/aids.ts`: wire `problemStats` next to `problemList`.
- Prompts: one sentence each in `teacher/59-problem-log.md` and `practice/00-base.md`: when the learner asks how they are doing by area or sub-topic (a review, „Pregled“), call `problem_log_stats` rather than listing entries.

## Tests

- `tests/problem-stats.test.ts` (pure):
  - first attempt by time, and `since`;
  - area fallback and branch case;
  - sub-topics counted in several rows, and „bez podoblasti“;
  - fewer than 5 → „premalo podataka (n)“;
  - the „pao na“ parser over the forms above;
  - Ukupno, and the order of rows.
- `tests/teacher-records.test.ts`:
  - scope `course` / `all`, category, an unknown category;
  - teacher and practice get `problemStats`, the prober doesn't.

## Order

1. Code, prompts and tests; typecheck, lint, the targeted tests, then the full suite against the Windows baseline.
2. Reviewer subagent, then fixes.
3. Commit to `main`, push to `origin`.
4. Build. Ask the learner before installing, because the install closes the app.
