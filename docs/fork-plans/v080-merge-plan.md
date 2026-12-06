# Merge upstream v0.8.0 (+13 fixes) into the fork — plan (2026-12-06)

Branch `merge/upstream-0.8.0`, merging `upstream/main` (58553c6a: v0.8.0 + 13 later fixes) into fork `main` (b14077c6). 27 files conflict (≈ 48 hunks + package-lock); 21 more files changed on both sides and merged cleanly (to be checked by typecheck/tests). Analysis: four read-only passes (UI/chat, agent/server, shell/settings, lh-popravke). No hunk needs a learner design decision.

## What we gain
Typing-delay and long-transcript work, CSS `content-visibility` for older rows, sidebar session folders + compact list + transcript width, side-by-side question cards with option letters, Start-expanded settings and the Why toggle, per-segment prompt editor and on-demand model-list refresh, Pele diagram renderer (Mermaid removed), community plugin catalog (off until opted in), extraction readiness check, Claude Code fixes (refusal reasons, dropped-stream retry, `claude.exe` on Windows, held questions on a bare `send_to_user`), Gemini tool-call fix, auth.json kept intact on errors, Windows console hidden during code checks, Next.js 16.4.6 (clears the build's security notice), Pi 1.7.0 (GPT-6.2 Sol/Astra, Claude Fable).

## Resolutions (per file)
- **chat.tsx / session-core.ts** — take upstream's `PluginSessionTopBarActions` (same per-keystroke fix as the fork's, with tests); delete the fork's `live-top-bar-actions.tsx`. KEEP the fork's structural sharing (`shareViewMessages`), row cache (`cachedRow`) and memoized context values — upstream has no equivalent for whole-transcript re-renders. Add upstream's new row inputs to `cachedRow` deps: `mi < newestTurnFrom`, and whether the row holds `activeMarkdownPartId`. `syncTurns`: upstream's light stats read + `setPlanTarget(stats.planTarget)` (add `planTarget` to the `?view=stats` route and `SessionStatsSnapshot`). Plan chip: upstream toggle + the fork's `PlanProgressChip`. Drop upstream `sideEntries` (? icons not used).
- **question-dock / answered-card / practice-cards / path-input** — upstream layout (option letters, side-by-side) + fork Talk props, photos, ghost dictation, code blocks in options (`MarkdownInsideControl`); ThinkingCard keeps fork photos, drops `defaultOpen` (upstream setting).
- **dispatch-card** — take upstream's one-second tick (same as the fork's).
- **question-core / 20-question-tools.md / tools.ts** — upstream wording (no "end your turn"; question tools wait inside the call) + fork suffixes (code fencing note, "Tutor chooses" paragraph); remove the same sentence from the fork's `exercise` tool.
- **compaction.ts** — take upstream's image fix (`[image]`, covers more cases, guarded); drop the fork's `learnerSummaryText` and its test.
- **models.ts** — combine: Serbian Latin `localizedContext` + upstream `wireModel` / Gemini signature guard; import `normalizeContext` from the Pi root.
- **claude-code/stream.ts** — `if (!this.retired) this.turn.endOnClose(message)`.
- **learner-image.ts** — keep fork SVG/normalize helpers + upstream `learnerImageFromBytes` (PDF figure crops).
- **55-images.md** — merged heading; both bodies kept.
- **jobs.ts / index.ts / chat-handler.ts / narration-guard test** — union of imports/exports/assertions; side chats stay private.
- **main.cjs** — upstream startup announcement + fork window handover; keep device sync incl. silent layout-conflict merge.
- **sidebar / plan-block / plan-window / md-blocks / agent-section / globals.css** — unions (fork links + folders; fork plan progress + upstream plan layout; `passive` + `InsideControl`; three-way Quizzing on `SettingsSegmentedControl`; both CSS rules). Upstream's compact list hides the fork's "% done" line — upstream behaviour, compact is off by default.
- **package.json** — upstream versions (next ^16.4.6, Pi 1.7.0, pele, temml, shiki ^3.23.0), Mermaid & co removed; keep fork-only deps (CodeMirror langs, sql.js, mathjs, mathlive, qrcode, ts-fsrs); version 0.8.0; regenerate the lock.

## lh-popravke → source (then the plugin steps aside)
1. **Tool names** — `claude-code/transcript.ts` replays calls/results with the full `mcp__learnharness__` names + a short "Tool names" note in the Claude Code system prompt (upstream still replays bare names).
2. **Research brief** — fixed upstream (no implicit turn cap); nothing to port.
3. **Photos as JPEG** — `image-processing/resize-core.mjs`: JPEG first for photos (written so the plugin's regex no longer matches).
4. **Chat read cache** — `store/chats.ts`: stat-keyed cache (size+mtime+ino) returning clones, invalidated on write/delete; summary cache for the session list.
5. **Hourly backups + slow-request log** — `BACKUP_EVERY_MS = 60 * 60_000` (startup/quit backups unchanged; KEEP 40 ≈ 40 h of history); `src/server/slow-requests.ts` logs requests ≥ 1 s ("spor zahtev").

The plugin syncs to every computer, so it gets a v1.2.0 that does nothing on app ≥ 0.8.0 (the laptop keeps its fixes until it is updated); once both computers run the new build it can be removed.

## Order
1. Resolve conflicts per above; `npm install` (regenerate lock); typecheck, lint, full suite vs the known Windows failures; fix the 21 cleanly-merged files where tests or types say so (e.g. `tests/plan-progress.test.tsx` needs `layout`).
2. Port the lh-popravke fixes with tests; version-gate the plugin.
3. Dev check on a copy of the data: practice typing (re-measure), a teaching session, Kartice, Test znanja, side panel, sidebar folders, plan.
4. Reviewer; build; back up; install (ask first); restart once; check the log.
