# Speed pass 2: launch time (plan, 2026-12-12)

The learner asked: "Make the app 10x faster and more performant." The first speed pass (speed-plan.md, 5f6b714d) already made the inside of the app fast. This pass measures what is still slow.

## Where the time goes now

All measurements are on this PC, with the installed 0.8.0 build (1537e0f1), and use a copy of the real data folder.

| What | Now | Notes |
|---|---|---|
| **Launch: double-click → window** | **~17–20 s** | main.log, every launch since 0.8.0 |
| ↳ server boot ("starting server" → Next "Ready") | 2.6–3.9 s in the app, 0.4–1.1 s in a test run | why the app is slower is unknown (see C) |
| ↳ **first page after "Ready"** | **13.2–14.2 s in a test run, 14–15 s in the app** | the second page takes 13 ms |
| ↳ backup on start | 0.12 s | not worth changing |
| ↳ subscription code loaded before the server | 0.08 s | not worth changing |
| Server render of a chat (switching chats) | 0.04–0.46 s | the biggest chat (4.3 MB of HTML) is the slow end |
| Other pages (Kartice, Beleške, Statistika, Zadaci) | 6–13 ms | |
| Typing / scrolling (from pass 1) | 1.4 ms per key; scroll p95 28 ms | already near the floor |
| Learner message → reply object created | 0.06–0.4 s | LearnHarness's own preparation |
| First model call of a turn | median 7.4 s (p25 4.3, p75 11.4) | covers the Claude Code start, MCP connect, the model's thinking and its answer; the split is not measured |

### The 14 s first page

A CPU profile of the first request breaks it down:
- **~10–11 s: the plugin file check** (`regularFile` in `src/server/plugin-host.ts`).
  - At startup every core-plugin file is read through it, about 320 files (rich-code-blocks has 142 fonts).
  - For each file it runs `fs.realpathSync` on the plugin root and on every path segment.
  - On Windows that is the JavaScript realpath. It `lstat`s each of the ~14 folders from `C:\` down, so ~19,000 `lstat`s at ~0.5 ms each, ~28 ms per file.
  - The same check runs on **every plugin asset request** (fonts, chunks), costing ~28 ms of blocked server each.
- ~0.5 s: Next preloads every page's code before serving the first page (`experimental.preloadEntriesOnStart`, on by default).
- ~1–1.5 s: loading the server's own code, and the first render.

**The experiment.** A stand-in in which a real path is the parent's real path plus the name, unless the entry is a link, brought the first page down to **2.2–2.6 s after start (from 13.9–14.2 s)**.

**Rejected after measuring:**
- Node's compile cache: about 0.2 s, within the noise.
- Native realpath for everything: slower, because every module lookup paid a system call.

## Proposed changes

**A. Plugin file check without the repeated folder walk** (`src/server/plugin-host.ts`).
- Resolve each plugin root's real path once, then check each path segment once with `lstat`.
- The safety stays the same:
  - Any symlink or junction is still refused. I checked that Windows junctions report `isSymbolicLink()` in Node 24.
  - No file can resolve outside its package.
- `collect` already `lstat`s each entry, so the second `lstat` of the same file is dropped.
- Expected: **launch −10 to −11 s**, and plugin asset requests ~28 ms → ~1 ms.

**B. Launch timing lines in main.log** (`electron/main.cjs`).
- One line per launch with the time of each step: app ready, startup window painted, server started, server "Ready", first page answered, window shown.
- Then the next real launches show where the remaining seconds go.
- It also shows why the server boots in 2.6–3.9 s inside the app but in 0.4–1.1 s in a test run.

**C. (Option) Don't preload every page's code before the first page** (`next.config.ts`, `experimental.preloadEntriesOnStart: false`).
- **Measured** (copy of the installed server, with the path fix stood in, two runs each):

  | | Preload on | Preload off |
  |---|---|---|
  | First page | 1.34 s | 1.04–1.06 s |
  | First visit: big chat | 436–443 ms | 405–453 ms |
  | First visit: second chat | 182–228 ms | 187–223 ms |
  | First visit: Kartice, Beleške, Statistika, Zadaci | 5–10 ms | 6–12 ms |

- So: −0.3 s at launch, with no measurable cost later.

**D. (Later, after B's numbers) Start the server earlier.**
- Overlap the server boot with Electron's window setup.
- This changes the startup order in main.cjs: the OneDrive/device checks and the backup must still run before the server touches the data.

**E. Claude Code start per message: measured, then a decision.**
- The learner approved the measurement on 2026-12-12. The runs were complete print-mode runs with LearnHarness's flags, a tiny prompt and haiku, and none were killed.
- **Spawn → `system/init`: 0.53–0.57 s warm, 2.2 s on the first (cold) run.** That doesn't include the MCP bridge connect, which LearnHarness adds through `--mcp-config`.
- **The rest of the 7.4 s median is the model**: replaying the context and thinking.
- A warm spare process could save at most ~0.5–1 s per message, so it's probably not worth the complexity.
- **Found while measuring:** the CLI's login has expired.
  - The error was: "Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login`".
  - That explains "not signed in" at the end of the big chat.
  - Nothing measures model latency until the learner signs in again.
  - The fix is the learner's own login, not an app change.

**Startup order as it is now** (`electron/main.cjs` `main()`):
1. `app.whenReady`
2. The startup window, which waits for its first paint (≤ 1.5 s).
3. `deviceStartup`, which may show dialogs, writes the OneDrive lock and merges layout conflicts.
4. The ChatGPT and subscription setup (0.08 s).
5. The restore check and the backup (0.12 s).
6. **Spawn the server, then wait until GET / answers.**
7. IPC handlers, menu and updater.
8. `createWindow` → `loadURL` → `ready-to-show`.

Only steps 4–5 (~0.2 s) can move after the spawn without changing what the dialogs and the backup protect. Bigger overlaps would mean things like creating the window while the server boots, or starting the server before the device checks. They depend on where the real launch spends its time, which B measures.

## Decisions (learner, 2026-12-12)

- Scope: **everything**.
- Startup order: **measure first**. Ship A + B + C, install, read the real launch timings, then reorder only the steps that cost time (same task).
- Warm spare Claude Code process: **skipped**. It saves too little next to the model's own time.

## Final plan for this round

**A. The plugin file check** (`src/server/plugin-host.ts`).
1. `regularFile`:
   - `lstat` the root once (now twice).
   - `lstat` every segment, as now.
   - Drop the `realpathSync` calls on the root and on every segment.
   - Why that's safe: Node's own (JavaScript) `realpathSync` decides what to follow by `lstat`. With every segment already refused if it's a link, the file's real path is always the root's real path plus these same segments, so the extra calls checked nothing new.
   - `lstat` reports symlinks, drive-letter junctions and AppExecLinks as links. Volume mount points, cloud placeholders and hard links aren't links to it, so they passed the old check too; the reviewer verified this.
   - A comment in the code says this.
2. `snapshot` → `collect`:
   - The walk already `lstat`s every entry and only recurses into real directories.
   - Files it finds are read directly, not walked again through `regularFile`.
   - The manifest still goes through `regularFile`.
3. Asset requests (`asset()`) keep calling `regularFile` per request. With 1 above, that costs ~1 ms instead of ~28 ms.
4. Expected: plugin startup **~10.5 s → ~0.2 s**.

**B. One launch-timing line in main.log** (`electron/main.cjs`).
- It's in English, like the other main.log lines, and the times are measured from the moment the Electron process starts. For example:
  `startup: app ready 0.6 s · startup window 1.0 s · device check 1.0 s · backup 1.2 s · server spawned 1.3 s · server Ready 3.9 s · server up 6.0 s · window shown 7.2 s`
- It's written when the main window is first shown. The existing lines stay.
- "device check" and "backup" (added after review) keep a OneDrive dialog's wait from looking like startup cost.

**C. `experimental.preloadEntriesOnStart: false`** in `next.config.ts`, with a comment pointing to the measurements above.

**Then:**
- Build and install, with a backup first; the install helper asks before closing the app.
- Read the real `startup:` line, then plan step D (the order) with those numbers and ask before changing it.

- **Launch: ~17–20 s → ~5–8 s.** The server's part goes from ~14 s to ~2 s.
- After that, the rest is Electron's own start and the server boot, which B will measure, and D could overlap.
- The inside of the app was already fast after pass 1, so there's no 10x left there.

## Checks

- Tests:
  - A new test that the plugin check still refuses a symlinked or junctioned file or folder, and files outside the package.
  - The existing plugin-host tests.
  - The full suite against the Windows baseline (18 failures).
- Typecheck and lint.
- Launch timing again with the measure-start script: first page after start.
- Then build, install, and read the real launch line from main.log.

## Typing, dictation, code and LaTeX (measured 2026-12-12)

The learner asked for input to be checked too. Measured in an offscreen Electron window on a copy of the data, 35 ms between keys; "script" is JavaScript time per keystroke, and a frame is 16 ms.

| Where | Text | Script per key | Events over 16 ms |
|---|---|---|---|
| Practice chat composer (big chat) | plain / LaTeX / code | 1.0 / 1.0 / 1.7 ms | all within one or two frames |
| Same, with a 4,000-character draft | plain | 1.1 ms | same |
| Teaching chat composer | plain / LaTeX | 1.3 / 1.2 ms | same |
| "Thinking while reading" box | plain / LaTeX | 0.7 / 0.8 ms | same |
| **Placement test (38 questions), text answer** | plain / LaTeX | **6.8 / 6.4 ms** | same, but 5–7x the composer |
| **Placement test, math answer (MathLive)** | math | **7.8 ms** | same |

- No long tasks in any of them. The composer is at the frame floor; there is nothing to win there.
- **The placement test is the outlier.** Every keystroke re-renders all 38 questions, and each question and option goes through `ToolContentResponse`, which runs `repairMathForDisplay` on its text. That function does full Markdown parses (micromark `fromMarkdown`) and isn't memoized, so one keystroke re-parses ~86 texts that didn't change. The CPU profile's top code is the Markdown parser.
- The same component draws the question and options in the quiz dock, the practice dock, in-chat exercises and card reviews, so typing in their answer boxes pays the same cost, scaled by how many texts are on screen.
- **Dictation** was tuned in pass 1 and earlier: the language is cached per window, the token and the mic start in parallel, and speech said before the connection is ready is queued, not dropped. The one gap is a token older than 3 minutes: the click then waits on a fresh token (one Deepgram round trip) before the socket opens, but speech is still queued. Not changed.
- **Streaming replies with LaTeX** are already batched to one render per frame (`components/session.ts`), and Streamdown memoizes finished blocks. Not measured live: that needs a real tutor turn.
- **Navigation:** chat switches 0.1–0.7 s, other pages 20–90 ms after the first open.
- **Found and left alone:** the live-update stream (`/api/events`) sends nothing until its first 25 s heartbeat, so the window counts it as opened 25 s after load and refetches its data once then (~13 requests, no UI stall measured). Sending a byte at connect would move that refetch into the launch itself, which is worse.

### Proposed input fix

**E. Memoize the tool-text repair.**
- Wrap `ToolContentResponse` (`components/ai-elements/message.tsx`) in `memo`, so an unchanged question or option text skips the render.
- Cache `repairMathForDisplay` results by text (a small bounded cache; it's a pure function of the string), so remounts and callers that pass new props each render don't re-parse either.
- Expected: the placement test from ~7 ms to ~1–2 ms of script per key, and the same kind of cut in the quiz, practice and exercise answer boxes. Nothing changes on screen.
- Checks: a test that the repair runs once for an unchanged text across re-renders, the existing message and math tests, then the same typing measurement again.

## Results (2026-12-12, before install)

**Typing (fix E), new build, same measurement:**

| Where | Before | After |
|---|---|---|
| Placement test, text answer (plain / LaTeX) | 6.8 / 6.4 ms | 2.9 / 2.9 ms |
| Placement test, math answer | 7.8 ms | 4.4 ms |
| Practice chat composer (control) | 1.0 ms | 1.1 ms |

The question and option texts no longer re-render on a keystroke (React commit probe). What's left in the placement test is the rest of the 38 rows (photo trays, icons); memoizing each row was offered and not chosen.

**Server start, first page (`measure-start.mjs`, same data copy):**
- Warm (the server folder was used minutes before): old build 1.6–1.7 s, new build 1.0 s.
- Cold (the folder untouched for an hour or more, like a real launch): old build 13.9–14.3 s. That's the case where the profile showed 9 s in `lstat`.
- **The new build's cold start isn't measured yet.** A freshly built or copied folder starts warm, so the honest number comes from the `startup:` line in main.log on a normal launch, or from timing `cold-new` and `cold-old` copies again after they have sat idle.
- Caveat on the earlier "13.9 → 2.2–2.6 s": those stand-in runs came after the cold run, so part of that gain was the warm cache.
- On Python's cold standard library tree, reading a file for the first time cost ~4.7 ms (likely the antivirus scanning it) while a cold `lstat` cost ~0.2 ms. The old build's cold `lstat` cost (~27 ms per looked-up file) doesn't match that, so how much the fix saves cold is still open.

## Real launch after install (2026-12-12 19:21)

`startup: app ready 0.3 s · startup window 1.1 s · device check 1.2 s · backup 2.1 s · server spawned 2.1 s · server Ready 5.4 s · server up 16.6 s · window shown 16.8 s`

- From main.log, server start to first page: this launch 14.5 s. Today's two earlier launches took 16.7 and 18.3 s; November and December launches took 16–36 s, mostly 20–24 s.
- The rare relaunch within a minute of the previous one took 2.1–4.6 s even on the old build. So most of a normal launch is a **cold-file cost** that warm measurements don't show.
- In this launch, Next was Ready 3.3 s after spawn. The first page then waited ~8.6 s before its handler ran (the awaited `initializePlugins` in `instrumentation.ts`, plus whatever else loads first) and took 2.6 s to render.
- Defender's last signature update was at 14:14, so signature updates don't explain when folders go cold.
- **Next step:** a CPU profile of a cold start of the new build (the `cold-new` copy after it has sat idle, or `measure-start.mjs --prof` on the installed folder before the next launch), to see where those ~11 s go now that the plugin check is out of the way.

## Cold start, profiled (2026-12-12 20:12)

The `cold-new` and `cold-old` copies sat idle for ~55 minutes and then started cold. The first page came at 13.1 s for the new build and 11.7 s for the old: the plugin fix doesn't help cold.

- **Nearly all of it is opening and reading files:** `open` 6.3 s + `readFileUtf8` 5.2 s of 13.1 s. Up to its first page, the server reads 1,374 files (28 MB).

| Cause (new build, cold) | Time | Files |
|---|---|---|
| AI-provider library `@earendil-works/pi-ai` + the OpenAI SDK, imported at startup | 4.35 s | ~500 |
| Next's own server code | 3.9 s | 377 |
| Reading every core-plugin asset (plugin snapshot) | 2.6 s | 307 (11.6 MB) |
| Page code for the first render | 1.7 s | 31 (6.5 MB) |

- The cost is mostly **per file opened (~8 ms cold)**, not per byte: likely the antivirus checking each file the first time it's opened after a while. A folder goes cold again after roughly an hour unused, and every normal launch starts cold.
- **Parallel reads hide it.** I read the same 1,371 files in parallel (32 at a time) from the installed folder after it had sat idle: 0.93 s cold, 47 ms warm. The server started from that folder then served its first page in 1.8 s, against ~13 s cold without it.

### Proposed fix F: prewarm the server's files at launch

- At app ready (0.3 s), `electron/main.cjs` starts a small helper process. It runs Electron as Node with a 32-thread pool and reads the listed files in parallel, discarding the bytes. It isn't awaited, and it's killed on quit.
- By the time the server is spawned (~2.1 s: startup window, device check, backup), most files are warm.
- Expected: window shown at ~4 s instead of ~17 s, ~4x.
- The list is the files the server reads up to its first page, plus `.next/static` (the window's own scripts).
- Nothing about what the server reads or checks changes. If the list is missing or stale, the launch is just as slow as today.
- Not planned, because the prewarm hides them: lazy loading of pi-ai and lazy plugin assets.
- Step D (spawning the server earlier) stays a separate question.

**Decision (2026-12-12):** the list is recorded at build time, not at runtime.

### Fix F as built

- `scripts/record-prewarm-list.mjs` runs in the build after the smoke test.
  - It boots the staged server the way the app does: Electron's Node, a throwaway home and data folder, and the desktop secret.
  - It loads `/` and the API routes the home page asks for first.
  - `scripts/prewarm-recorder.cjs` (loaded with `--require`) records every file the server opens or reads in its own folder, in first-use order.
  - The scripts, styles and fonts that the home page's HTML refers to are added after them.
  - Output: `.next/standalone/prewarm-files.txt`. The build fails if fewer than 200 server files were recorded.
- `electron/prewarm.cjs` reads the list and reads the files 32 at a time. It drops any entry that leaves the server folder, and it prints one line: `prewarm: read/listed files, MB, ms`.
- `electron/main.cjs` starts it first thing in `main()`, one tick after the file has loaded. It runs as a separate Node-mode process with `UV_THREADPOOL_SIZE=32` and is killed on quit.
  - Its line goes to `main.log`.
  - It adds a `prewarm done` step to the startup line.
- Tests are in `tests/desktop-prewarm.test.ts`: the reader, the recorder, and the spawn arguments.
- **After review:**
  - The step also runs in the release workflow and in the documented Windows/Linux steps (`docs/desktop-release.md`), not only in `desktop:dist`.
  - The `package.json` files Node reads on the way to each file are added (`scripts/lib/prewarm-list.mjs`). Node reads them internally, where the recorder can't see them.
  - The sidebar's `/api/cards`, `/api/problems` and `/api/events` are loaded too.
  - A prewarm that fails or exits without its line is now logged.
  - Result: 1,557 files (1,412 read by the server, 59 `package.json`, 86 page assets), 42 MB. The packaged script reads them from inside `app.asar` (49 ms warm).

## Fix F installed (2026-12-13 05:45)

First launch right after installing, compared with the first launch after the previous install (fix E, 2026-12-12 19:21). Both started from freshly installed, unopened files:

| Step | Fix E install | Fix F install |
|---|---|---|
| server spawned | 2.1 s | 1.5 s |
| prewarm done | — | 2.1 s (1,557 files, 42 MB, read in 1.7 s; 49 ms when warm) |
| server Ready | 5.4 s | 2.2 s |
| server up (first page) | 16.6 s | 4.6 s |
| window shown | 16.8 s | **4.8 s** |

The prewarm took 1.7 s instead of 0.05 s, so the files were cold, and the server didn't pay for it. About 1.5 s is still left between Ready and the first page, compared with a warm first GET of ~0.9 s. A cold launch after a definitions update will show whether that is cold files outside the list.

### What makes the files cold

The "about an hour idle" explanation was wrong. On 2026-12-13 at 05:43, copies last opened at 20:14 the evening before were still warm after 9 h idle. Fresh copies made with `cp` were warm straight away.

What fits every measurement is the antivirus definitions update (Defender event 2000):
- One came at 20:11:21, a minute before the cold profile at 20:12.
- None came overnight.
- They arrive 2–3 times a day here (07:08 and 19:25 on Dec 11; 08:08, 14:14 and 20:11 on Dec 12).

After an update, every file seems to be scanned again on its next open. So the first app launch after each update is a cold launch, and so is the first launch after installing. A controlled A/B (copy without the prewarm against copy with it) is scheduled to run right after the next update.

### Controlled cold A/B after a definitions update (2026-12-13 09:10)

A definitions update landed at 09:08. Two minutes later, two copies of the installed server (made at 05:47 and warm until then) were started. The node binary and test data were warmed first, so only the server files differed:

| Run | Prewarm | First page | Total |
|---|---|---|---|
| A: no prewarm (cold) | — | 13.7 s (listening only at 3.1 s) | **13.7 s** |
| B: installed app's prewarm, then start | 1.16 s | 1.66 s | **2.8 s** |
| A again (warm) | — | 0.99 s | 0.99 s |

This confirms the cause: after a definitions update every file is cold again, and copies made hours earlier went from warm to 13.7 s. With the prewarm, a cold first page takes 2.8 s instead of 13.7 s, about 5x faster. In the app the prewarm overlaps the startup window, device check and backup, so less of it shows. The remaining ~0.7 s over warm is probably files outside the list.
