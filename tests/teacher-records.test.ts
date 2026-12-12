/** Fork (2026-11-09): the teacher manages Zadaci and makes cards on request. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { PATHS } from "../config.ts";
import { chatStore } from "../src/store/chats.ts";
import { logAttempt, problemLog } from "../src/server/problems.ts";
import { makeCardsFor, planStepsText, problemEditFor, problemListText, problemStatsText } from "../src/server/teacher-records.ts";
import { resolveDate } from "../src/core/problems.ts";

const file = path.join(PATHS.data, "problems.json");
let saved: Buffer | null = null;
const chat = chatStore.createChat("teacher records test");
const other = chatStore.createChat("teacher records other");

before(() => {
	saved = fs.existsSync(file) ? fs.readFileSync(file) : null;
	if (saved) fs.unlinkSync(file);
	chatStore.saveTree(chat.id, { nodes: [{ id: "inv", title: "Инверзне функције" }], edges: [], version: 1 } as never);
});

after(() => {
	if (saved) fs.writeFileSync(file, saved);
	else if (fs.existsSync(file)) fs.unlinkSync(file);
	for (const c of [chat, other]) fs.rmSync(path.join(PATHS.chats, `${c.id}.json`), { force: true });
});

describe("teacher: problem log", () => {
	it("lists this course's entries with ids, and edits them by id", () => {
		const a = logAttempt({ source: "Zbirka", reference: "92z", outcome: "read", chatId: chat.id }).entry;
		logAttempt({ source: "Zbirka", reference: "93k", outcome: "hint", chatId: other.id });
		const list = problemListText(chat.id, {});
		assert.match(list, new RegExp(`id ${a.id}`));
		assert.doesNotMatch(list, /93k/, "another course's entry is not in scope course");
		assert.match(problemListText(chat.id, { scope: "all" }), /93k/);

		assert.match(problemEditFor(chat.id, { action: "schedule", id: a.id, date: "2026-12-01" }), /2026-12-01/);
		assert.equal(resolveDate(problemLog().entries.find((e) => e.id === a.id)!), "2026-12-01");
		problemEditFor(chat.id, { action: "unschedule", id: a.id });
		assert.equal(resolveDate(problemLog().entries.find((e) => e.id === a.id)!), null);
		problemEditFor(chat.id, { action: "auto", id: a.id });
		assert.notEqual(resolveDate(problemLog().entries.find((e) => e.id === a.id)!), null, "back to the outcome rule");
		assert.match(problemEditFor(chat.id, { action: "delete", id: a.id }), /Deleted "92z"/);
		assert.equal(problemLog().entries.some((e) => e.id === a.id), false);
		assert.match(problemEditFor(chat.id, { action: "delete", id: "nope" }), /No entry/);
		assert.match(problemEditFor(chat.id, { action: "schedule", id: "x" }), /date|No entry/);
	});

	it("plans an unattempted problem for a day; its first attempt makes it ordinary", () => {
		assert.match(problemEditFor(chat.id, { action: "plan", source: "Zbirka", reference: "117b", date: "2026-11-16" }), /Planned "117b"/);
		const planned = problemLog().entries.find((e) => e.reference === "117b")!;
		assert.equal(planned.attempts.length, 0);
		assert.equal(resolveDate(planned), "2026-11-16");
		assert.match(problemListText(chat.id, { scheduledOnly: true }), /117b.*not attempted yet/);
		const after = logAttempt({ source: "Zbirka", reference: "117b", outcome: "clean", chatId: chat.id }).entry;
		assert.equal(after.id, planned.id, "the attempt joins the planned entry");
		assert.equal(resolveDate(after), null, "a clean solve follows the rule");
		assert.match(problemEditFor(chat.id, { action: "plan", source: "Zbirka", reference: "118b" }), /date/);
	});
});

describe("teacher: problem_log_stats", () => {
	it("counts the whole log by default, joins archive sub-topics, and filters by scope, category and since", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-archive-"));
		const prev = process.env.LH_ARCHIVE_DIR;
		try {
			fs.writeFileSync(
				path.join(dir, "podaci.json"),
				JSON.stringify({ zadaci: [{ id: "S_1", oblasti: ["Algebra", "Polinomi", "Teorija brojeva"] }, { id: "S_2", oblasti: ["Geometrija", "Trigonometrija"] }, { id: "S_4" }] }),
			);
			process.env.LH_ARCHIVE_DIR = dir;
			logAttempt({ source: "DMS arhiva", reference: "S 1", trackerId: "S_1", branch: "Algebra", outcome: "hint", note: "pao na: ideja", chatId: chat.id });
			logAttempt({ source: "DMS arhiva", reference: "S 2", trackerId: "S_2", outcome: "clean", chatId: other.id });
			logAttempt({ source: "Zbirka", reference: "S 3", category: "skola", outcome: "slow", chatId: other.id });
			logAttempt({ source: "DMS arhiva", reference: "S 4", trackerId: "S_4", outcome: "clean", chatId: other.id });

			const all = problemStatsText(chat.id, {});
			assert.match(all, /ceo dnevnik/, "scope all by default");
			assert.match(all, /^\| Algebra \| \d+ \|/m);
			assert.match(all, /^\| Geometrija \| 1 \|/m, "no branch → the archive's main area");
			assert.match(all, /^\| Polinomi \| 1 \| 1 \| 0 \/ 0 \/ 1 \/ 0 \/ 0 \| premalo podataka \(1\) \| 1 \/ 0 \/ 0 \|$/m);
			assert.match(all, /^\| Trigonometrija \| 1 \|/m);
			assert.doesNotMatch(all, /^\| Teorija brojeva \|/m, "a second main area is not a sub-topic");
			assert.doesNotMatch(all, /Arhiva zadataka nije dostupna/);
			assert.match(all, /^\| bez oblasti \| \d+ \|/m, "an archive record without areas doesn't break the count");

			const course = problemStatsText(chat.id, { scope: "course" });
			assert.match(course, /samo ova sesija/);
			assert.doesNotMatch(course, /Trigonometrija/, "another session's problem is out of scope course");
			assert.match(problemStatsText(chat.id, { category: "skola" }), /kategorija: Matematika — škola · od početka: \d+ zadat/);
			assert.match(problemStatsText(chat.id, { category: "nope" }), /Unknown category "nope". Categories: skola/);
			assert.match(problemStatsText(chat.id, { since: "12.12.2026" }), /since must be a date/);
			assert.equal(problemStatsText(chat.id, { since: "2999-01-01" }), "No attempted problems match.");
			assert.match(problemStatsText(chat.id, { scope: "course", since: "2999-01-01" }), /Try scope "all"/);
		} finally {
			if (prev === undefined) delete process.env.LH_ARCHIVE_DIR;
			else process.env.LH_ARCHIVE_DIR = prev;
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("teacher: cards", () => {
	it("adds explain cards to this course's deck, all-or-nothing", () => {
		assert.match(planStepsText(chat.id), /inv: Inverzne funkcije/, "steps in Latin");
		assert.match(makeCardsFor(chat.id, [{ nodeId: "nope", front: "Q", back: "A" }]), /No cards added.*unknown nodeId/);
		assert.equal(chatStore.getChat(chat.id)?.cards?.generated?.length ?? 0, 0);
		const out = makeCardsFor(chat.id, [
			{ nodeId: "inv", front: "Kako proveriš da funkcija ima inverznu?", back: "Injektivnost: $f(x_1)=f(x_2)\\Rightarrow x_1=x_2$, plus skup vrednosti." },
			{ nodeId: "inv", front: "Zašto periodična funkcija nema inverznu?", back: "$f(x)=f(x+T)$ za $x\\ne x+T$ — nije injektivna." },
		]);
		assert.match(out, /Added 2 cards/);
		const generated = chatStore.getChat(chat.id)?.cards?.generated ?? [];
		assert.equal(generated.length, 2);
		assert.equal(generated[0]!.tool, "explain");
		assert.equal(generated[0]!.args.question, "Kako proveriš da funkcija ima inverznu?");
		assert.match(String(generated[0]!.args.correctAnswer), /Injektivnost/);
	});

	it("a course without a plan can't take cards", () => {
		assert.match(makeCardsFor(other.id, [{ nodeId: "x", front: "Q", back: "A" }]), /no plan steps/);
	});
});

describe("teacher: which agents get the tools", () => {
	it("teaching and practice sessions get the log and card tools (practice: its own deck); the prober gets none", async () => {
		const { agentAids } = await import("../src/server/aids.ts");
		const teach = agentAids(chat.id);
		assert.ok(teach.problemList && teach.problemStats && teach.problemEdit && teach.makeCards && teach.cardList && teach.cardEdit);
		assert.equal(teach.cardDeck, "course");
		const practice = chatStore.createChat("teacher records practice", "practice");
		try {
			const aids = agentAids(practice.id);
			assert.ok(aids.problemList && aids.problemStats && aids.problemEdit, "practice manages the log and reads its stats");
			assert.ok(aids.makeCards && aids.cardList && aids.cardEdit, "practice has its own deck (fork, 2026-11-16)");
			assert.equal(aids.cardDeck, "practice");
		} finally {
			fs.rmSync(path.join(PATHS.chats, `${practice.id}.json`), { force: true });
		}
		const prober = agentAids();
		assert.equal(prober.problemEdit ?? prober.problemStats ?? prober.makeCards ?? prober.logProblem ?? prober.cardEdit, undefined, "the prober gets none");
	});
});
