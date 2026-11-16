/**
 * Fork (2026-11-16): Test znanja uses the lesson exercise formats — blanks,
 * order, find-mistake, match, sql, html. Authoring rules (the lesson checks,
 * plus the SQL reference run before the test opens), grading with partial
 * credit, the grader's text, and the test page's widgets.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	placementAnswerText,
	placementExerciseAnswer,
	placementExerciseStarted,
	placementTestProblems,
	type PlacementAnswer,
	type PlacementQuestion,
	type PlacementTestInput,
} from "../src/core/placement.ts";
import { parseQuestionInput } from "../src/core/tool-parts.ts";
import { placementTestTool } from "../src/agent/tools/placement.ts";
import { ExerciseQuestion } from "../components/placement-dock.tsx";

const setupSql = "CREATE TABLE users(name TEXT, age INT); INSERT INTO users VALUES ('Ana',31),('Ivo',25),('Mia',40);";

const Q: Record<string, PlacementQuestion> = {
	blanks: { id: "b1", kind: "blanks", question: "Dopuni upit.", language: "sql", template: "SELECT name {{1}} users {{2}} age > 30", blanks: [{ accept: ["FROM"] }, { accept: ["WHERE"] }] },
	order: { id: "o1", kind: "order", question: "Redosled klauzula.", language: "sql", steps: ["SELECT", "FROM", "WHERE", "ORDER BY"] },
	mistake: { id: "m1", kind: "find-mistake", question: "Koja linija je pogrešna?", lines: ["$(x^2)' = 2x$", "$(\\sin x)' = -\\cos x$", "$(e^x)' = e^x$"], mistakeLine: 2, correctAnswer: "Izvod sinusa je kosinus, bez minusa." },
	match: { id: "t1", kind: "match", question: "Spoji tag i namenu.", pairs: [{ left: "<ul>", right: "lista" }, { left: "<a>", right: "link" }, { left: "<img>", right: "slika" }, { left: "<p>", right: "pasus" }] },
	sql: { id: "s1", kind: "sql", question: "Imena korisnika starijih od 30.", setupSql, referenceSql: "SELECT name FROM users WHERE age > 30" },
	html: { id: "h1", kind: "html", question: "Dodaj red zaglavlja.", starterCode: "<table><tr><td>Ana</td></tr></table>", correctAnswer: "<table><tr><th>Ime</th></tr><tr><td>Ana</td></tr></table> — a header row with <th>." },
};

const test = (questions: PlacementQuestion[]): PlacementTestInput => ({
	title: "Test",
	topics: [
		{ id: "a", title: "A", questions: questions.slice(0, 3) },
		{ id: "b", title: "B", questions: questions.slice(3).length ? questions.slice(3) : [{ id: "z", kind: "short", question: "?", correctAnswer: "x" }] },
	],
});

describe("Test znanja — the lesson exercise formats", () => {
	it("accepts every format written like a lesson exercise", () => {
		assert.deepEqual(placementTestProblems(test(Object.values(Q))), []);
	});

	it("applies the lesson checks and names the question", () => {
		const problems = placementTestProblems(test([
			{ ...Q.blanks!, blanks: [{ accept: ["FROM"] }] },
			{ ...Q.order!, steps: ["SELECT", "FROM"] },
			{ ...Q.mistake!, correctAnswer: undefined },
			{ ...Q.match!, pairs: Q.match!.pairs!.slice(0, 2) },
			{ ...Q.html!, correctAnswer: "  " },
			{ ...Q.sql!, referenceSql: undefined },
		]));
		const has = (re: RegExp) => assert.ok(problems.some((p) => re.test(p)), `${re} in ${JSON.stringify(problems)}`);
		has(/"b1": blanks has 1 entry but the template has 2 gap/);
		has(/"o1": order needs `steps`/);
		has(/"m1": a find-mistake question needs correctAnswer/);
		has(/"t1": match needs `pairs`/);
		has(/"h1": an html question needs correctAnswer/);
		has(/"s1": sql needs `referenceSql`/);
		assert.ok(!problems.some((p) => /explanation/.test(p)), "our correctAnswer stands in for the lesson explanation");
	});

	it("keeps each field to the kinds it belongs to", () => {
		const problems = placementTestProblems(test([
			{ id: "q1", kind: "quiz", question: "?", options: [{ label: "a", value: "a" }, { label: "b", value: "b" }, { label: "c", value: "c" }], correctAnswer: "a", starterCode: "x", language: "sql" },
			{ ...Q.blanks!, tests: { program: "python", args: ["-"], code: "x" } },
			{ id: "c1", kind: "code", question: "?", language: "java", correctAnswer: "x", tests: { program: "python", args: ["-"], code: "x" }, publicTests: { program: "python", args: ["-"], code: "x" } },
		]));
		const has = (re: RegExp) => assert.ok(problems.some((p) => re.test(p)), `${re} in ${JSON.stringify(problems)}`);
		has(/"q1": starterCode belongs only to code, sql and html/);
		has(/"q1": language belongs only to/);
		has(/"b1": tests and publicTests belong only to kind "code"/);
		has(/"c1": a code question needs language \(c \/ cpp \/ python\)/);
	});

	it("accepts language on sql and html questions (the exercise tool does too)", () => {
		assert.deepEqual(placementTestProblems(test([{ ...Q.sql!, language: "sql" }, { ...Q.html!, language: "html" }, Q.blanks!])), []);
	});

	it("grades the arguments the tool validated, not the model's raw ones (8 → \"8\", \"2\" → 2)", () => {
		const raw = test([
			{ id: "p1", kind: "blanks", question: "2^3 = {{1}}", template: "2^3 = {{1}}", blanks: [{ accept: [8 as unknown as string] }] },
			{ ...Q.mistake!, mistakeLine: "2" as unknown as number },
			Q.order!,
		]);
		const parsed = parseQuestionInput("placement_test", raw) as unknown as PlacementTestInput;
		assert.ok(parsed, "the dock's parse accepts what the tool's boundary accepts");
		const [blanks, mistake] = parsed.topics[0]!.questions;
		assert.equal(placementExerciseAnswer(blanks!, { format: "blanks", values: ["8"] }).correct, true);
		assert.equal(placementExerciseAnswer(mistake!, { format: "find-mistake", line: 2 }).correct, true);
		assert.equal(raw.topics[0]!.questions[1]!.mistakeLine, "2", "the stored record itself is untouched");
	});

	it("checks SQL questions against a real database before the test opens", async () => {
		const run = (q: PlacementQuestion) => placementTestTool.execute("call_1", test([q, Q.blanks!, Q.order!]), undefined, undefined) as Promise<{ content: Array<{ text: string }> }>;
		assert.match((await run(Q.sql!)).content[0]!.text, /Question posed/);
		assert.match((await run({ ...Q.sql!, referenceSql: "SELECT nme FROM users" })).content[0]!.text, /"s1": .*no such column/i);
	});

	it("grades with partial credit and itemizes what was wrong", () => {
		const blanks = placementExerciseAnswer(Q.blanks!, { format: "blanks", values: ["from", "HAVING"] });
		assert.equal(blanks.correct, false);
		assert.equal(blanks.score, 0.5);
		assert.deepEqual((blanks.exercise!.gaps as Array<{ ok: boolean }>).map((g) => g.ok), [true, false]);

		const order = placementExerciseAnswer(Q.order!, { format: "order", order: [0, 2, 1, 3] });
		assert.equal(order.score, 0.5);

		const match = placementExerciseAnswer(Q.match!, { format: "match", picks: [0, 1, 3, 2] });
		assert.equal(match.score, 0.5);

		const mistake = placementExerciseAnswer(Q.mistake!, { format: "find-mistake", line: 2 }, "  minus ne treba  ");
		assert.equal(mistake.correct, true);
		assert.equal(mistake.why, "minus ne treba");

		const sql = placementExerciseAnswer(Q.sql!, { format: "sql", query: "SELECT name FROM users WHERE age > 30", matched: true, columns: ["name"], rows: [["Ana"], ["Mia"]] });
		assert.equal(sql.correct, true);
		assert.equal(sql.score, 1);

		const html = placementExerciseAnswer(Q.html!, { format: "html", code: "<table><tr><th>Ime</th></tr></table>" });
		assert.equal(html.correct, undefined, "the grader scores markup");
		assert.equal(html.score, undefined);
		assert.match(String(html.exercise!.code), /<th>Ime/);
	});

	it("counts a question as worked only once the learner changed something", () => {
		assert.equal(placementExerciseStarted(undefined), false);
		assert.equal(placementExerciseStarted({ format: "blanks", values: ["", " "] }), false);
		assert.equal(placementExerciseStarted({ format: "blanks", values: ["", "x"] }), true);
		assert.equal(placementExerciseStarted({ format: "order", order: [1, 0, 2] }), true, "a stored order means a move");
		assert.equal(placementExerciseStarted({ format: "find-mistake", line: 0 }), false);
		assert.equal(placementExerciseStarted({ format: "match", picks: [-1, 2] }), true);
		assert.equal(placementExerciseStarted({ format: "html", code: "  " }), false);
	});

	it("the grader's text carries results, reasons and the partial credit in autoGraded", () => {
		const t = test([Q.blanks!, Q.mistake!, Q.html!, Q.order!]);
		const answers: PlacementAnswer[] = [
			placementExerciseAnswer(Q.blanks!, { format: "blanks", values: ["FROM", "x"] }),
			placementExerciseAnswer(Q.mistake!, { format: "find-mistake", line: 2 }, "nema minusa"),
			placementExerciseAnswer(Q.html!, { format: "html", code: "<th>" }),
			{ qid: "o1", value: "", dontKnow: true, correct: false },
		];
		const out = JSON.parse(placementAnswerText(t, answers)) as { note: string; topics: Array<{ autoGraded: string; questions: Array<Record<string, unknown>> }> };
		assert.equal(out.topics[0]!.autoGraded, "1.5/2", "html has no app grade; blanks 0.5 + find-mistake 1");
		assert.equal(out.topics[1]!.autoGraded, "0/1");
		const [b, m, h] = out.topics[0]!.questions;
		assert.equal(b!.score, 0.5);
		assert.ok(b!.result && !("answer" in b!), "the itemized result replaces the raw answer");
		assert.equal(m!.why, "nema minusa");
		assert.equal((h!.result as { graded: boolean }).graded, false);
		assert.equal(out.topics[1]!.questions[0]!.answer, "(ne znam)");
		assert.match(out.note, /partial credit/);
	});

	it("the test page shows the lesson widgets, plus a reason field for find-mistake", () => {
		const render = (q: PlacementQuestion) => renderToStaticMarkup(<ExerciseQuestion toolCallId="call_1" q={q} response={undefined} why="" onChange={() => {}} onWhy={() => {}} />);
		assert.match(render(Q.blanks!), /data-testid="exercise-gap-2"/);
		assert.match(render(Q.order!), /data-testid="exercise-order"/);
		const mistake = render(Q.mistake!);
		assert.match(mistake, /data-testid="exercise-lines"/);
		assert.match(mistake, /data-testid="placement-why"/);
		assert.match(render(Q.match!), /data-testid="exercise-match"/);
		assert.match(render(Q.sql!), /data-testid="exercise-sql"/);
		assert.match(render(Q.html!), /data-testid="exercise-html"/);
		assert.equal(render({ id: "x", kind: "short", question: "?", correctAnswer: "a" }), "", "other kinds render nothing here");
	});
});
