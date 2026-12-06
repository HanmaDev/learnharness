# Speed plan (2026-12-06)

Measured on a copy of the real data, built app (0.8.0), headless Edge.

## Where the time goes

Big practice session (`chat_mwvan9zn`, 11.6 MB file, 3,165 messages):

- **Opening:** the server needs 5–7 s to build a 28 MB page (10 MB of data + 18 MB of HTML); the session is usable after ~14 s. The page has 340,000 elements, 289,000 of them pieces of 11,500 math formulas (KaTeX); the tab uses 424 MB. 0.6.0 was the same (6.5 s on the server).
- **Unused data:** 6.6 MB of the 10 MB are 282 page images the tutor read with `read`. The screen never shows them (only learner photos), but every load sends them to the browser.
- **Extra downloads:** after opening, the model picker downloads the whole chat (10 MB) to read its settings, and the coverage panel does the same for one field; a smaller session (2.3 MB) was downloaded 3× on open.
- **While the tutor writes:** every streamed chunk rebuilds the view of the whole session: ~70 ms on the big session (1.5 ms on a 400-message one) before React draws anything. Half of it is a repeated scan of all messages for every finished problem (`problemInputForConclude`, `modelSolutionForConclude`, `cleanToolCallIds`). With chunks arriving many times a second this is what makes typing and scrolling stutter during a turn.
- At rest typing is fine (no keystroke ≥ 16 ms) and headless scrolling is mostly fine (p95 17 ms), but every scroll and layout works over the 340,000-element page.

## A. Invisible fixes (nothing changes on screen)

1. **View rebuild:** index the session once per rebuild instead of rescanning it per finished problem (target: 70 ms → ≤ 20 ms on the big session).
2. **Streaming:** at most one view rebuild per screen frame; chunks that arrive faster are merged.
3. **Page images:** `read` result images are left out of what the browser receives (page, chat GET, live stream). They stay in the chat file and still go to the tutor.
4. **Small reads:** the model picker and coverage panel ask for just the fields they need instead of the whole chat.
5. **Math:** each formula's KaTeX output is cached, so a formula is rendered once per session, not on every redraw; same output.

## B. Long sessions (learner's choice, see below)

**Decision (learner, 2026-12-06): windowing.** Only rows near the screen are drawn; the others keep their place as empty blocks of their last measured (or estimated) height and are drawn as they come near, dropped when far away. The scrollbar may adjust as older parts get drawn. Jumps to an old place (plan step, quote link, answered question) draw it first, then scroll. Rows the learner interacted with (opened, selected text in) stay drawn so nothing they opened collapses behind their back.

## C. Order

A1–A5 with tests → B as chosen → measure before/after with the same scripts (open time, elements, memory, per-chunk cost, scroll frames, typing) → full suite → review → build → back up → install (ask first) → push.

## D. Results (2026-12-06, same data copy, built app, headless Edge, warm server)

| Big practice session (3,165 messages) | Before | After |
|---|---|---|
| Usable after opening | 14.3 s | 1.4 s |
| Server response (page) | 7.4 s | 0.7 s |
| Page HTML | 28.3 MB | 4.3 MB |
| Elements on the page | 340,000 | 3,600 |
| Tab memory | 424 MB | 40–80 MB |
| Main thread blocked while opening | 2.9 s | 0.4 s |
| View rebuild per streamed chunk | 72 ms | 4.4 ms (and at most one redraw per frame) |
| Typing, script time per keystroke | — | ~1.4 ms |

Middle session (2.3 MB): usable after 2.5 s → 1.2 s, 38,000 → 1,800 elements, the whole chat is no longer downloaded three times on open.

Scrolling now draws rows as they come near. Realistic wheel scrolling: frames p50 11 ms, p95 21 ms, worst 34 ms; a very fast flick (12,000 px/s): p95 29 ms, worst 47–56 ms (before: p95 17 ms, worst 67 ms, but with the whole session on the page).

**A5 (KaTeX cache) not done:** measured at 0.11 ms per formula (render + conversion), about 1 ms per row, so it is not what limits drawing; the cache would only help formulas drawn a second time.

Review fixes (same day): a message-link arrival stops watching once the learner scrolls, types or clicks (an undrawn-and-redrawn passage no longer pulls them back); Find also reads text kept under `data` (thinking cards, plans, steers), Markdown links and TeX glyphs, ignoring whitespace; rows that appear near the end or change id when a turn settles are drawn from their first paint, vanished ids are forgotten; a selection that ends outside the rows (select all) draws every row it covers, 200 per frame, so copy gets everything (≈15 s for the 1,208-row session in headless Edge, faster with a GPU); saved row heights are kept for the 20 most recently used chats; only the `read` tool's images are left out (plugin tool images are untouched).

Implementation notes: `components/transcript-window.tsx` (windowing; Find draws its matching rows 24 per frame and releases them on close; message links and citations draw their row first), `src/core/browser-payload.ts` (tool-result image bytes left out), `indexMessages` in `src/core/native-messages.ts`, `?view=settings|coverage` on `GET /api/chats/[id]`, frame-coalesced redraws in `components/session.ts`.
