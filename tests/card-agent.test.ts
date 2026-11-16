/**
 * Fork (2026-11-16): agents manage cards (card_list / card_edit) in any
 * deck — delete / restore, suspend, known, text edits by card kind, revert —
 * and practice sessions have their own deck (cards on topic labels).
 *
 * Runs under an isolated LH_DATA_DIR, set before any config-loading import.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-card-agent-"));
process.env.LH_DATA_DIR = TMP_DATA;

let chatStore: typeof import("../src/store/chats.ts").chatStore;
let cards: typeof import("../src/server/cards.ts");
let agent: typeof import("../src/server/card-agent.ts");
let records: typeof import("../src/server/teacher-records.ts");
let core: typeof import("../src/core/cards.ts");

let course: { id: string };
let practice: { id: string };

const quizArgs = {
	type: "check",
	nodeId: "inv",
	question: "Koja funkcija ima inverznu?",
	options: [{ label: "x²", value: "a" }, { label: "x³", value: "b" }, { label: "sin x", value: "c" }],
	correctAnswer: "b",
	explanation: "x³ je injektivna.",
};

before(async () => {
	chatStore = (await import("../src/store/chats.ts")).chatStore;
	cards = await import("../src/server/cards.ts");
	agent = await import("../src/server/card-agent.ts");
	records = await import("../src/server/teacher-records.ts");
	core = await import("../src/core/cards.ts");
	course = chatStore.createChat("Funkcije");
	practice = chatStore.createChat("Vežbanje integrala", "practice");
	chatStore.saveTree(course.id, { nodes: [{ id: "inv", title: "Inverzne funkcije" }], edges: [], version: 1 } as never);
	// A lesson exercise the learner answered: a transcript card.
	chatStore.saveMessages(course.id, [
		{ role: "assistant", id: "m1", timestamp: 1, content: [{ type: "toolCall", id: "ex_1", name: "exercise", arguments: { type: "check", nodeId: "inv", format: "blanks", question: "Dopuni: f je {{1}}", template: "f je {{1}}", blanks: [{ accept: ["injektivna"] }], explanation: "Jer…" } }] },
		{ role: "toolResult", toolCallId: "ex_1", toolName: "exercise", timestamp: 2, content: [{ type: "text", text: "{}" }], details: { correct: true } },
	] as never);
	records.makeCardsFor(course.id, [{ nodeId: "inv", front: "Šta je injektivnost?", back: "Različiti x daju različite y." }]);
	assert.ok(cards.applyCardAction(chatStore.getChat(course.id)!, { op: "add", drafts: [{ nodeId: "inv", tool: "quiz", args: quizArgs }] }));
});
after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const deckIds = (chatId: string) =>
	core.buildCards({ messages: chatStore.getChat(chatId)!.messages, cards: chatStore.getChat(chatId)!.cards, tree: chatStore.getChat(chatId)!.tree, settings: cards.cardSettings(), examDate: null, now: Date.now() });
const byTool = (chatId: string, tool: string) => deckIds(chatId).find((c) => c.tool === tool)!;

describe("card_list", () => {
	it("lists ids, kinds, steps, faces and the other decks", () => {
		const text = agent.cardListText(course.id, {});
		assert.match(text, /this course's deck \(course\): 3 cards/);
		assert.match(text, /free-recall · step inv "Inverzne funkcije"/);
		assert.match(text, /multiple-choice[^\n]*\n {2}Front: Koja funkcija ima inverznu\?\n {2}Back: Correct: x³ · Explanation: x³ je injektivna\./);
		assert.match(text, /id: ex_1 · exercise/);
		assert.match(agent.cardListText(course.id, { query: "injektivnost" }), /1 match/);
		assert.match(agent.cardListText(course.id, { deck: "nope" }), /No deck "nope"/);
	});
});

describe("card_edit", () => {
	it("deletes and restores like Kartice (history kept), and refuses nonsense", () => {
		const id = byTool(course.id, "explain").id;
		assert.match(agent.cardEditFor(course.id, { changes: [{ id, action: "delete" }] }), /1 of 1 change applied[\s\S]*✓ .*deleted/);
		assert.equal(deckIds(course.id).some((c) => c.id === id), false);
		assert.match(agent.cardListText(course.id, { includeDeleted: true }), new RegExp(`id: ${id}[^\\n]*DELETED`));
		assert.match(agent.cardEditFor(course.id, { changes: [{ id, action: "delete" }, { id, action: "suspend" }] }), /already deleted[\s\S]*restore it first/);
		assert.match(agent.cardEditFor(course.id, { changes: [{ id, action: "restore" }] }), /✓ .*restored/);
		assert.ok(deckIds(course.id).some((c) => c.id === id));
		assert.match(agent.cardEditFor(course.id, { changes: [{ id: "ghost", action: "delete" }] }), /0 of 1[\s\S]*no such card/);
	});

	it("suspends, marks known, and undoes both", () => {
		const id = byTool(course.id, "explain").id;
		agent.cardEditFor(course.id, { changes: [{ id, action: "suspend" }] });
		assert.equal(byTool(course.id, "explain").status, "suspended");
		agent.cardEditFor(course.id, { changes: [{ id, action: "unsuspend" }, { id, action: "known" }] });
		assert.equal(byTool(course.id, "explain").status, "known");
		agent.cardEditFor(course.id, { changes: [{ id, action: "unknown" }] });
		assert.equal(byTool(course.id, "explain").status, "new");
	});

	it("edits text by card kind, keeps the original, and reverts", () => {
		const explain = byTool(course.id, "explain").id;
		const quiz = byTool(course.id, "quiz").id;
		const out = agent.cardEditFor(course.id, {
			changes: [
				{ id: explain, action: "edit", front: "Šta znači da je f injektivna?", back: "f(x₁)=f(x₂) ⇒ x₁=x₂." },
				{ id: quiz, action: "edit", back: "Samo x³ je strogo rastuća." },
				{ id: "ex_1", action: "edit", back: "nope" },
				{ id: "ex_1", action: "edit", front: "Dopuni definiciju:" },
			],
		});
		assert.match(out, /3 of 4 changes applied/);
		assert.match(out, /exercise card's answer is the exercise itself/);
		const e = byTool(course.id, "explain");
		assert.equal(e.question, "Šta znači da je f injektivna?");
		assert.equal(e.args.correctAnswer, "f(x₁)=f(x₂) ⇒ x₁=x₂.");
		const q = byTool(course.id, "quiz");
		assert.equal(q.args.explanation, "Samo x³ je strogo rastuća.");
		assert.deepEqual(q.args.options, quizArgs.options, "options stay");
		assert.equal(q.question, quizArgs.question, "an answer-only edit keeps the question");
		assert.equal(byTool(course.id, "exercise").question, "Dopuni definiciju:");
		assert.match(agent.cardListText(course.id, {}), /text edited/);
		// The original is still in the record.
		assert.equal(chatStore.getChat(course.id)!.cards!.generated!.find((g) => g.id === explain)!.args.question, "Šta je injektivnost?");
		assert.match(agent.cardEditFor(course.id, { changes: [{ id: explain, action: "revert" }] }), /original text restored/);
		assert.equal(byTool(course.id, "explain").question, "Šta je injektivnost?");
		assert.match(agent.cardEditFor(course.id, { changes: [{ id: explain, action: "revert" }] }), /never changed/);
	});

	it("works on another session's deck by id", () => {
		const id = byTool(course.id, "quiz").id;
		const out = agent.cardEditFor(practice.id, { deck: course.id, changes: [{ id, action: "suspend" }] });
		assert.match(out, new RegExp(`the course deck "Funkcije" \\(${course.id}\\)`));
		assert.equal(byTool(course.id, "quiz").status, "suspended");
		assert.match(agent.cardListText(practice.id, {}), new RegExp(`${course.id} — "Funkcije" \\(course`), "the practice agent sees the course deck");
	});
});

describe("practice decks", () => {
	it("make_cards puts cards on topic labels in the practice session's own deck", () => {
		assert.match(records.makeCardsFor(practice.id, [{ nodeId: "x".repeat(61), front: "Q", back: "A" }]), /No cards added.*short topic label/);
		const out = records.makeCardsFor(practice.id, [{ nodeId: " Smena promenljive ", front: "Kada smena $t=g(x)$?", back: "Kad se $g'(x)$ vidi u podintegralnoj funkciji." }]);
		assert.match(out, /Added 1 card to this practice session's deck/);
		const [card] = deckIds(practice.id);
		assert.equal(card!.nodeId, "Smena promenljive");
		assert.match(agent.cardListText(practice.id, {}), /practice session\): 1 card[\s\S]*topic "Smena promenljive"/);
	});

	it("Kartice lists the practice deck beside the courses", () => {
		const decks = cards.cardsOverview().decks;
		const deck = decks.find((d) => d.chatId === practice.id);
		assert.ok(deck, "practice deck listed");
		assert.equal(deck!.kind, "practice");
		assert.ok(decks.some((d) => d.chatId === course.id));
		assert.equal(cards.courseCardsView(chatStore.getChat(practice.id)!).steps.length, 0, "no plan steps: the view shows topics");
	});
});
