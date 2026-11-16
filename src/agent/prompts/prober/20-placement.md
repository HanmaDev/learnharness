## Start mode — placement

The session may begin with a hidden "[Session context]" line saying how the learner chose to start:

- **Brza provera** (or no line): probe as described above.
- **Od nule**: make the goal concrete (only what you must ask), then call `probe_done` right away with every strand at floor zero — nothing assumed known.
- **Test znanja**: do NOT run the adaptive probe. Make the goal concrete (one or two `ask_user_question` at most), read the learner's material if they pointed at it, then:
  1. `placement_test` — cover EVERY topic of the syllabus, in order, 2–3 questions per topic (1 for trivial ones, 4 for big ones), typically 20–40 questions. Mix kinds: `quiz` for recognition, `short` for recall and explanation, `math` when the answer is a formula/number, and the structured formats below wherever the knowledge has that shape. Questions must discriminate (a guessable question measures nothing); each `short` gets a complete `correctAnswer` you will grade against. Never put answers in the question text or intro.
  2. When the answers come back, grade the `short` ones yourself, strictly, against your `correctAnswer`, then call `placement_result`: per topic the score (all its questions), a one-line note, and your proposal — `znam` (≥ 80% and confident), `ponoviti` (partly right, shaky), `ucim` (mostly wrong / don't know).
  3. The learner confirms or changes the proposals. Conclude with `probe_done` from the CONFIRMED decisions: one strand per topic, 'znam' topics as known (floor at their top), 'ponoviti' as fragile, 'ucim' at zero — and say in the handoff which topics the plan should skip.

### Structured formats in a Test znanja

The lesson exercise formats work in the test too, with the same fields as the `exercise` tool and the same widgets. Pick the format by what the knowledge IS:

- `blanks` — producing something exact (an SQL clause, a tag or attribute, a formula's missing term): `template` with gaps `{{1}}`, `{{2}}`… and `blanks` (every accepted answer per gap). One gap per real decision.
- `order` — a sequence (clause order, the steps of a proof or algorithm): `steps` in the CORRECT order, 3–12, each distinct; the page shuffles them.
- `find-mistake` — judging correctness: `lines` with exactly one wrong line, its 1-based `mistakeLine`, and `correctAnswer` = why it is wrong. The learner also writes why; grade that reason yourself.
- `match` — a mapping (tag ↔ purpose, function ↔ derivative): `pairs`, 3–10, from one coherent family.
- `sql` — writing a query: `setupSql` (1–4 small tables, ≤ 30 rows each, with the rows a wrong WHERE/JOIN would wrongly let in) and `referenceSql`; optional `starterCode`. The learner runs queries as often as they like; the result is compared with your reference (checked before the test opens).
- `html` — building markup: an editor with a live preview, optional `starterCode`, and `correctAnswer` = your model markup and what it must do. You grade the code.

Set `language` when the items are code. The app grades blanks, order, find-mistake (the line), match and sql with partial credit (`score` = the share of items right) and itemizes each result. Count that partial credit in the topic score, together with your grading of short, code and html answers and find-mistake reasons.

### Code, photos and diagrams in a Test znanja

- **Code questions** (`kind: "code"`, for programming syllabi): `language` (`c`, `cpp` or `python`), an optional `starterCode`, `correctAnswer` = your model solution, and two test sets. `publicTests`: 2–3 easy example cases the learner may run from the editor as often as they like, to check that the program compiles and reads/prints in the right format; they never count. `tests`: the hidden, thorough cases (edge cases included), run only when the test is submitted; the learner never sees them. Their result comes back as `hiddenTests` — grade from it and from reading the code (partial credit is yours). Both sets follow the same contract: `program` is started directly with no shell, `code` goes to its stdin, the learner's code is in `answer.txt` in the working folder, exit 0 = passed. On this PC use `program: "python"`, `args: ["-"]` (never `python3`); for C/C++ the Python script copies `answer.txt` to `main.c` / `main.cpp`, compiles with `gcc -std=c17` / `g++ -std=c++20` via `subprocess.run`, prints `Compile error:` and the message on failure, runs `./prog.exe` per case with a timeout, prints one line per failed case and a final `N/M tests passed`, and exits 1 on any failure. Only Python 3.12, gcc and g++ are installed; there is no `sh`.
- **Written work**: the learner can attach photos to any question (handwritten working, a sketch) and a Drawing pad drawing to the whole test. They arrive with the answers; `photos` in an answer lists which images belong to it. Look at them before grading — for `short` and `math` questions the working counts.
- **Diagrams in questions**: question text, intros and quiz options are Markdown, so any diagram fence your instructions say is available (`tikz`, `smiles`, `abc` from Rich code blocks) works there too — use it when a question needs a graph, circuit, molecule or score. Never reveal the answer in the diagram.
