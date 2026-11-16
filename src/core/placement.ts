/**
 * Placement (fork, 2026-11-08): three ways to start a course — the adaptive
 * probe ("brza"), a full written test over the whole syllabus ("test"), or
 * no testing ("nula"). The test is two question tools: `placement_test`
 * (every topic, 1-4 questions each, one page the learner works through) and
 * `placement_result` (per-topic scores + a proposal the learner confirms or
 * changes). Both answer as kind "ask" with a JSON text, so the answer path,
 * dismissals and replays need nothing new.
 *
 * Pure: no runtime deps besides typebox.
 */
import { Type, type Static } from "typebox";
import { exerciseInputObject, exerciseInputProblems, exerciseResultForModel, gradeExercise, type ExerciseResponse, type ExerciseToolInput } from "./exercise.ts";

export type StartMode = "brza" | "test" | "nula";
export const START_MODES: readonly StartMode[] = ["brza", "test", "nula"];
export const START_MODE_LABELS: Record<StartMode, string> = {
	brza: "Brza provera",
	test: "Test znanja",
	nula: "Od nule",
};

/** The prober's instruction for the chosen start (model-facing, hidden). */
export function startModeText(mode: StartMode): string {
	if (mode === "test")
		return "[Session context] The learner chose to start with a FULL PLACEMENT TEST (Test znanja). After making the goal concrete (one or two ask_user_question at most), build the test with placement_test covering EVERY topic of the syllabus/material — do not run the adaptive probe. Then grade it and call placement_result; after the learner confirms, conclude with probe_done from the confirmed decisions.";
	if (mode === "nula")
		return "[Session context] The learner chose to start FROM ZERO (Od nule): no testing. Ask only what you need to make the goal concrete, then conclude with probe_done immediately — every strand at floor zero (nothing assumed known), so the plan starts from the very beginning.";
	return "[Session context] The learner chose the quick adaptive check (Brza provera): probe as usual.";
}

// ─── placement_test ────────────────────────────────────────────────────────

export const PLACEMENT_QUESTION_KINDS = ["quiz", "short", "math", "code", "blanks", "order", "find-mistake", "match", "sql", "html"] as const;
export type PlacementQuestionKind = (typeof PLACEMENT_QUESTION_KINDS)[number];

/** Fork (2026-11-16): the kinds shaped like the lesson `exercise` tool — the
 *  same fields, the same widgets on the test page, the same grading. */
export const PLACEMENT_EXERCISE_KINDS = ["blanks", "order", "find-mistake", "match", "sql", "html"] as const;
export type PlacementExerciseKind = (typeof PLACEMENT_EXERCISE_KINDS)[number];
export function isPlacementExerciseKind(kind: string): kind is PlacementExerciseKind {
	return (PLACEMENT_EXERCISE_KINDS as readonly string[]).includes(kind);
}

/** Kinds only the grader can score (no app verdict; "Ne znam" stays ungraded). */
export const PLACEMENT_TEACHER_GRADED: ReadonlySet<PlacementQuestionKind> = new Set(["short", "code", "html"]);

/** Fork (2026-11-11): the Coding questions contract — `program` started
 *  directly (no shell) from PATH, `code` on its stdin, the learner's code in
 *  `answer.txt` in a fresh working folder; exit 0 = passed. */
export const placementTestsSchema = Type.Object({
	program: Type.String({ minLength: 1, description: 'The program to start, e.g. "python" (see your coding instructions: C/C++ through a python driver).' }),
	args: Type.Array(Type.String(), { description: 'Its arguments, e.g. ["-"].' }),
	code: Type.String({ minLength: 1, description: "Sent to its stdin: the full test driver. Prints one line per failed case and a final 'N/M tests passed'; exits 1 on any failure." }),
});
export type PlacementTests = Static<typeof placementTestsSchema>;

export const PLACEMENT_LANGUAGES = ["c", "cpp", "python"] as const;
export type PlacementLanguage = (typeof PLACEMENT_LANGUAGES)[number];

export const placementQuestionSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 40, description: "Unique within the test, e.g. 'html-2'." }),
	kind: Type.Union(
		[
			Type.Literal("quiz"), Type.Literal("short"), Type.Literal("math"), Type.Literal("code"),
			Type.Literal("blanks"), Type.Literal("order"), Type.Literal("find-mistake"), Type.Literal("match"), Type.Literal("sql"), Type.Literal("html"),
		],
		{
			description:
				"quiz = multiple choice (app-graded); short = free short answer (YOU grade it from correctAnswer); math = a formula answer (app-graded, Wolfram when unsure); " +
				"code = the learner writes a program (c / cpp / python) in an editor — publicTests run when they ask, the hidden tests run on submit and their results come back to you to grade. " +
				"The lesson exercise formats, with the same fields as the `exercise` tool: blanks (`template` + `blanks`), order (`steps` in the correct order, shown shuffled), " +
				"find-mistake (`lines` + `mistakeLine`; the learner also writes why), match (`pairs`), sql (`setupSql` + `referenceSql`; the learner runs queries on a real SQLite database), " +
				"html (an HTML/CSS editor with a live preview). All app-graded with partial credit except html and the find-mistake reason, which you grade.",
		},
	),
	language: Type.Optional(
		Type.String({
			description:
				"code: REQUIRED, c / cpp / python. blanks / order / find-mistake / match: the code language when the items are code (sql, html, css, js, python, c, cpp, latex…) — omit for prose.",
		}),
	),
	starterCode: Type.Optional(Type.String({ maxLength: 4_000, description: "code / sql / html: optional starting code shown in the editor (e.g. markup or a query to fix)." })),
	publicTests: Type.Optional(placementTestsSchema),
	tests: Type.Optional(placementTestsSchema),
	question: Type.String({ minLength: 1, description: "Markdown; code in fenced blocks; math in $…$." }),
	options: Type.Optional(Type.Array(Type.Object({ label: Type.String(), value: Type.String() }), { description: "quiz: 3-5 options." })),
	template: exerciseInputObject.properties.template,
	blanks: exerciseInputObject.properties.blanks,
	steps: exerciseInputObject.properties.steps,
	lines: exerciseInputObject.properties.lines,
	mistakeLine: exerciseInputObject.properties.mistakeLine,
	pairs: exerciseInputObject.properties.pairs,
	setupSql: exerciseInputObject.properties.setupSql,
	referenceSql: exerciseInputObject.properties.referenceSql,
	correctAnswer: Type.Optional(
		Type.Union([Type.String(), Type.Array(Type.String())], {
			description:
				"quiz: the correct option value(s). short: the model answer you will grade against. math: the expected answer in LaTeX. code: the model solution (Markdown with a fenced code block). " +
				"html: your model markup and what it must do (you grade against it). find-mistake: why that line is wrong (you grade the learner's reason against it). " +
				"blanks / order / match / sql: omit — their fields are the key.",
		}),
	),
});
export type PlacementQuestion = Static<typeof placementQuestionSchema>;

export const placementTestSchema = Type.Object({
	title: Type.String({ minLength: 1, maxLength: 120 }),
	intro: Type.Optional(Type.String({ maxLength: 1_000, description: "One or two sentences for the learner (no answers!)." })),
	topics: Type.Array(
		Type.Object({
			id: Type.String({ minLength: 1, maxLength: 60, description: "A short slug for the topic (becomes the plan strand)." }),
			title: Type.String({ minLength: 1, maxLength: 120 }),
			questions: Type.Array(placementQuestionSchema, { minItems: 1, maxItems: 4 }),
		}),
		{ minItems: 2, maxItems: 25 },
	),
});
export type PlacementTestInput = Static<typeof placementTestSchema>;

export const MAX_PLACEMENT_QUESTIONS = 60;

/** The lesson exercise an exercise-kind question is (validation, widgets, grading). */
export function placementExercise(q: PlacementQuestion): ExerciseToolInput | null {
	if (!isPlacementExerciseKind(q.kind)) return null;
	const ex: ExerciseToolInput = {
		type: "check",
		nodeId: "test",
		format: q.kind,
		question: q.question,
		explanation: typeof q.correctAnswer === "string" ? q.correctAnswer : "",
	};
	if (q.language) ex.language = q.language;
	if (q.template !== undefined) ex.template = q.template;
	if (q.blanks) ex.blanks = q.blanks;
	if (q.steps) ex.steps = q.steps;
	if (q.lines) ex.lines = q.lines;
	if (q.mistakeLine !== undefined) ex.mistakeLine = q.mistakeLine;
	if (q.pairs) ex.pairs = q.pairs;
	if (q.setupSql !== undefined) ex.setupSql = q.setupSql;
	if (q.referenceSql !== undefined) ex.referenceSql = q.referenceSql;
	if (q.starterCode !== undefined) ex.starterCode = q.starterCode;
	return ex;
}

const STARTER_KINDS: ReadonlySet<string> = new Set(["code", "sql", "html"]);
// sql/html name their own language; accepted there (the exercise tool takes it too).
const LANGUAGE_KINDS: ReadonlySet<string> = new Set(["code", "blanks", "order", "find-mistake", "match", "sql", "html"]);

/** Authoring problems the model must fix. */
export function placementTestProblems(input: PlacementTestInput): string[] {
	const problems: string[] = [];
	const total = input.topics.reduce((n, t) => n + t.questions.length, 0);
	if (total > MAX_PLACEMENT_QUESTIONS) problems.push(`at most ${MAX_PLACEMENT_QUESTIONS} questions in total (you have ${total}).`);
	const ids = new Set<string>();
	const topicIds = new Set<string>();
	for (const t of input.topics) {
		if (topicIds.has(t.id)) problems.push(`duplicate topic id "${t.id}".`);
		topicIds.add(t.id);
		for (const q of t.questions) {
			if (ids.has(q.id)) problems.push(`duplicate question id "${q.id}".`);
			ids.add(q.id);
			const ex = placementExercise(q);
			const hasKey = typeof q.correctAnswer === "string" && q.correctAnswer.trim().length > 0;
			if (q.kind === "quiz") {
				const opts = q.options ?? [];
				if (opts.length < 3 || opts.length > 5) problems.push(`question "${q.id}": a quiz needs 3-5 options.`);
				const values = new Set(opts.map((o) => o.value));
				const keys = q.correctAnswer === undefined ? [] : Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer];
				if (!keys.length || keys.some((k) => !values.has(k))) problems.push(`question "${q.id}": correctAnswer must be option value(s).`);
			} else if (ex) {
				// The lesson exercise's own checks; its `explanation` is our correctAnswer.
				for (const p of exerciseInputProblems(ex)) if (!p.startsWith("explanation")) problems.push(`question "${q.id}": ${p}`);
				if (q.kind === "html" && !hasKey) problems.push(`question "${q.id}": an html question needs correctAnswer — your model markup and what it must do.`);
				if (q.kind === "find-mistake" && !hasKey) problems.push(`question "${q.id}": a find-mistake question needs correctAnswer — why that line is wrong.`);
			} else if (!hasKey) problems.push(`question "${q.id}": needs a correctAnswer.`);
			if (q.kind === "code") {
				if (!q.language || !(PLACEMENT_LANGUAGES as readonly string[]).includes(q.language)) problems.push(`question "${q.id}": a code question needs language (c / cpp / python).`);
				if (!q.tests) problems.push(`question "${q.id}": a code question needs hidden tests.`);
				if (!q.publicTests) problems.push(`question "${q.id}": a code question needs publicTests — a few example cases the learner can run.`);
			} else if (q.tests || q.publicTests) problems.push(`question "${q.id}": tests and publicTests belong only to kind "code".`);
			if (q.starterCode !== undefined && !STARTER_KINDS.has(q.kind)) problems.push(`question "${q.id}": starterCode belongs only to code, sql and html.`);
			if (q.language && !LANGUAGE_KINDS.has(q.kind)) problems.push(`question "${q.id}": language belongs only to code and the exercise formats (not quiz, short or math).`);
		}
	}
	return problems;
}

/** What the learner submits for one question. */
export interface PlacementAnswer {
	qid: string;
	/** quiz: the chosen option values; short/math: the text / LaTeX. */
	value: string | string[];
	dontKnow?: boolean;
	/** The app's verdict where it can grade (quiz, math). */
	correct?: boolean;
	/** math: decided by Wolfram|Alpha. */
	checkedBy?: "wolfram";
	/** code: the hidden tests' outcome (run on submit). */
	hidden?: CodeRunSummary;
	/** code: how often the learner ran the public examples. */
	publicRuns?: number;
	/** Photos attached to this question: 1-based positions in the answer's photos. */
	photos?: number[];
	/** Exercise kinds the app grades: the share of items right (0..1) — partial credit. */
	score?: number;
	/** Exercise kinds: the itemized result (which gaps, positions, pairs; the query's rows; the markup). */
	exercise?: Record<string, unknown>;
	/** find-mistake: the learner's reason, for the grader. */
	why?: string;
}

/** Grade one exercise-kind answer (an sql response arrives already run against the reference). */
export function placementExerciseAnswer(q: PlacementQuestion, response: ExerciseResponse, why?: string): PlacementAnswer {
	const ex = placementExercise(q);
	if (!ex) throw new Error(`question "${q.id}" is not an exercise kind`);
	const result = gradeExercise(ex, response);
	const out: PlacementAnswer = { qid: q.id, value: "", exercise: exerciseResultForModel(ex, response, result) };
	if (result.graded !== false) {
		out.correct = result.correct;
		out.score = Math.round(result.score * 100) / 100;
	}
	if (q.kind === "find-mistake" && why?.trim()) out.why = why.trim();
	return out;
}

/** Has the learner worked on this exercise-kind question? A response is
 *  stored only once they change something (order starts shuffled). */
export function placementExerciseStarted(response: ExerciseResponse | undefined | null): boolean {
	if (!response) return false;
	switch (response.format) {
		case "blanks":
			return response.values.some((v) => v.trim().length > 0);
		case "order":
			return true;
		case "find-mistake":
			return response.line >= 1;
		case "match":
			return response.picks.some((p) => p >= 0);
		case "sql":
			return response.query.trim().length > 0;
		case "html":
			return response.code.trim().length > 0;
		case "math":
			return response.latex.trim().length > 0;
	}
}

const points = (n: number) => String(Math.round(n * 100) / 100);

/** One run of a question's tests, as the grader and the page see it. */
export interface CodeRunSummary {
	status: "passed" | "failed" | "error";
	exitCode: number | null;
	stdout: string;
	stderr: string;
	/** Killed at the time limit. */
	timedOut?: boolean;
}

const clip = (t: string, n = 3_000) => (t.length > n ? `${t.slice(0, n)}… [cut]` : t);

export function quizCorrect(q: PlacementQuestion, chosen: readonly string[]): boolean {
	const keys = q.correctAnswer === undefined ? [] : Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer];
	return keys.length > 0 && chosen.length === keys.length && keys.every((k) => chosen.includes(k));
}

/** The test result the prober reads (the answer's text), per topic. */
export function placementAnswerText(test: PlacementTestInput, answers: readonly PlacementAnswer[]): string {
	const by = new Map(answers.map((a) => [a.qid, a]));
	return JSON.stringify({
		placementTest: test.title,
		note:
			"short answers are ungraded: grade them yourself against correctAnswer from your placement_test call. code answers: the code is in `answer`, " +
			"`hiddenTests` is the result of your hidden tests (exit 0 = all passed) — grade with it and by reading the code (partial credit is yours to give). " +
			"blanks / order / find-mistake / match / sql are graded by the app: `result` itemizes what was wrong and `score` is the share of items right — partial credit, it counts toward the topic score. " +
			"html answers (`result.code`) are yours to grade against correctAnswer (the learner saw a live preview). A find-mistake `why` is the learner's reason: check it against correctAnswer — the right line with a wrong or missing reason is not full credit. " +
			"`autoGraded` sums the app-graded scores. " +
			"`photos` are 1-based positions among the attached photos (each photo is sent once, even when two answers share it); a drawing from the Drawing pad, if any, is attached BEFORE the photos and is not counted in those positions. Then call placement_result.",
		topics: test.topics.map((t) => {
			const qs = t.questions.map((q) => {
				const a = by.get(q.id);
				const result = a && !a.dontKnow && a.exercise;
				return {
					qid: q.id,
					kind: q.kind,
					...(result ? { result } : { answer: a?.dontKnow ? "(ne znam)" : (a?.value ?? "(bez odgovora)") }),
					...(a?.correct !== undefined ? { correct: a.correct } : {}),
					...(a?.score !== undefined ? { score: a.score } : {}),
					...(a?.why ? { why: a.why } : {}),
					...(a?.checkedBy ? { checkedBy: "Wolfram|Alpha" } : {}),
					...(q.kind === "code" && a?.hidden
						? { hiddenTests: { status: a.hidden.status, exitCode: a.hidden.exitCode, ...(a.hidden.timedOut ? { timedOut: true } : {}), output: clip(a.hidden.stdout), errors: clip(a.hidden.stderr, 1_500) } }
						: {}),
					...(q.kind === "code" && a?.publicRuns ? { ranPublicExamples: a.publicRuns } : {}),
					...(a?.photos?.length ? { photos: a.photos } : {}),
				};
			});
			const graded = qs.filter((q) => "correct" in q);
			const got = graded.reduce((sum, q) => sum + (q.score ?? (q.correct ? 1 : 0)), 0);
			return { topic: t.id, title: t.title, autoGraded: `${points(got)}/${graded.length}`, questions: qs };
		}),
	});
}

// ─── placement_result ──────────────────────────────────────────────────────

export const PLACEMENT_DECISIONS = ["znam", "ponoviti", "ucim"] as const;
export type PlacementDecision = (typeof PLACEMENT_DECISIONS)[number];
export const PLACEMENT_DECISION_LABELS: Record<PlacementDecision, string> = { znam: "Znam", ponoviti: "Ponoviti", ucim: "Učim od početka" };

export const placementResultSchema = Type.Object({
	summary: Type.Optional(Type.String({ maxLength: 1_500, description: "2-3 sentences for the learner about the overall result." })),
	topics: Type.Array(
		Type.Object({
			id: Type.String({ description: "The topic id from placement_test." }),
			title: Type.String(),
			score: Type.Number({
				minimum: 0,
				maximum: 100,
				description: "Percent right in this topic: the app-graded questions with their partial credit (`score`), plus your grading of short, code and html answers and find-mistake reasons.",
			}),
			proposal: Type.Union([Type.Literal("znam"), Type.Literal("ponoviti"), Type.Literal("ucim")], { description: "znam = already known (skip); ponoviti = known but shaky (quick review); ucim = learn from the start." }),
			note: Type.Optional(Type.String({ maxLength: 300, description: "One short line: what showed this." })),
		}),
		{ minItems: 1, maxItems: 25 },
	),
});
export type PlacementResultInput = Static<typeof placementResultSchema>;

/** The learner's confirmed decisions (the answer's text). */
export function placementDecisionText(result: PlacementResultInput, decisions: Record<string, PlacementDecision>): string {
	const rows = result.topics.map((t) => {
		const d = decisions[t.id] ?? t.proposal;
		return { topic: t.id, title: t.title, score: t.score, decision: d, ...(d !== t.proposal ? { changedByLearner: `from ${t.proposal}` } : {}) };
	});
	return JSON.stringify({
		placementDecisions: rows,
		note: "Confirmed by the learner. Build the plan from these: 'znam' topics are skipped (mark them done after planning), 'ponoviti' get a short review step, 'ucim' are taught fully.",
	});
}
