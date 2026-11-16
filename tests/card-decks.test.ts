/**
 * Fork (2026-11-16, second round): cards go to ANY deck the learner wants —
 * another course's (on its plan steps), a practice session's, or a named
 * deck an agent creates when none fits; lesson questions no longer become
 * cards on their own; the review fixes (no edits on deleted cards, honest
 * no-op reports); background aids in practice only in the pause.
 *
 * Runs under an isolated LH_DATA_DIR, set before any config-loading import.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-card-decks-"));
process.env.LH_DATA_DIR = TMP_DATA;

let chatStore: typeof import("../src/store/chats.ts").chatStore;
let cards: typeof import("../src/server/cards.ts");
let agent: typeof import("../src/server/card-agent.ts");
let records: typeof import("../src/server/teacher-records.ts");
let core: typeof import("../src/core/cards.ts");
let decks: typeof import("../src/store/decks.ts");
let serverDecks: typeof import("../src/server/decks.ts");

let course: { id: string };
let practice: { id: string };

before(async () => {
	chatStore = (await import("../src/store/chats.ts")).chatStore;
	cards = await import("../src/server/cards.ts");
	agent = await import("../src/server/card-agent.ts");
	records = await import("../src/server/teacher-records.ts");
	core = await import("../src/core/cards.ts");
	decks = await import("../src/store/decks.ts");
	serverDecks = await import("../src/server/decks.ts");
	course = chatStore.createChat("Funkcije");
	practice = chatStore.createChat("Vežbanje", "practice");
	chatStore.saveTree(course.id, { nodes: [{ id: "inv", title: "Inverzne funkcije" }], edges: [], version: 1 } as never);
	records.makeCardsFor(course.id, [{ nodeId: "inv", front: "Šta je injektivnost?", back: "Različiti x daju različite y." }]);
});
after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const deckCards = (id: string) => {
	const chat = serverDecks.deckRecord(id)!;
	return core.buildCards({ messages: chat.messages, cards: chat.cards, tree: chat.tree, settings: cards.cardSettings(), examDate: null, now: Date.now() });
};

describe("review fixes", () => {
	it("a deleted card can't be edited or reverted; a no-op flag change is not reported as done", () => {
		const id = deckCards(course.id)[0]!.id;
		agent.cardEditFor(course.id, { changes: [{ id, action: "delete" }] });
		const out = agent.cardEditFor(course.id, { changes: [{ id, action: "edit", front: "X" }, { id, action: "revert" }] });
		assert.match(out, /0 of 2[\s\S]*restore it first[\s\S]*restore it first/);
		assert.equal(chatStore.getChat(course.id)!.cards!.states![id]!.edit, undefined);
		agent.cardEditFor(course.id, { changes: [{ id, action: "restore" }] });
		assert.match(agent.cardEditFor(course.id, { changes: [{ id, action: "unsuspend" }, { id, action: "unknown" }] }), /0 of 2[\s\S]*not suspended[\s\S]*not marked known/);
		agent.cardEditFor(course.id, { changes: [{ id, action: "suspend" }] });
		assert.match(agent.cardEditFor(course.id, { changes: [{ id, action: "suspend" }] }), /already suspended/);
		agent.cardEditFor(course.id, { changes: [{ id, action: "unsuspend" }] });
	});
});

describe("any deck, and named decks", () => {
	it("make_cards fills another course's deck on its plan steps", () => {
		const out = records.makeCardsFor(practice.id, [{ nodeId: "inv", front: "Inverz od $e^x$?", back: "$\\ln x$" }], { deck: course.id });
		assert.match(out, /Added 1 card to the course deck "Funkcije"/);
		assert.ok(deckCards(course.id).some((c) => c.question === "Inverz od $e^x$?"));
		assert.match(records.makeCardsFor(practice.id, [{ nodeId: "nope", front: "Q", back: "A" }], { deck: course.id }), /unknown nodeId/);
		assert.match(agent.cardListText(practice.id, { deck: course.id }), /Plan steps \(nodeId for make_cards\): inv: Inverzne funkcije/);
	});

	it("a course with no plan points to another deck or a new named one", () => {
		const bare = chatStore.createChat("Bez plana");
		assert.match(records.makeCardsFor(bare.id, [{ nodeId: "x", front: "Q", back: "A" }]), /no plan steps[\s\S]*newDeck/);
	});

	it("creates a named deck only for valid cards, reuses one with the same name, and treats it like any deck", () => {
		assert.match(records.makeCardsFor(course.id, [{ nodeId: "", front: "Q", back: "A" }], { newDeck: "Integrali" }), /No cards added.*topic label/);
		assert.equal(decks.listStandaloneDecks().length, 0, "nothing created for invalid cards");
		const out = records.makeCardsFor(course.id, [{ nodeId: "Smena", front: "Kada smena?", back: "Kad se vidi izvod unutrašnje funkcije." }], { newDeck: "Integrali" });
		const deckId = /Created the named deck "Integrali" \(id (deck_[^)\s]+)\)/.exec(out)?.[1];
		assert.ok(deckId, out);
		assert.match(records.makeCardsFor(course.id, [{ nodeId: "Parcijalna", front: "Formula?", back: "uv minus integral v du" }], { newDeck: "integrali" }), /already exists/);
		assert.equal(decks.listStandaloneDecks().length, 1);
		const list = agent.cardListText(course.id, { deck: deckId });
		assert.match(list, /\(named deck\): 2 cards/);
		assert.match(list, /topic "Smena"/);
		assert.match(agent.cardListText(practice.id, {}), new RegExp(`${deckId} — "Integrali" \\(named deck, 2 cards\\)`), "listed among the other decks");
		const card = /id: (\S+) · free-recall · topic "Smena"/.exec(list)![1]!;
		assert.match(agent.cardEditFor(course.id, { deck: deckId, changes: [{ id: card, action: "suspend" }] }), /1 of 1 change applied to the named deck "Integrali"/);
		const overview = cards.cardsOverview().decks.find((d) => d.chatId === deckId);
		assert.equal(overview?.kind, "deck");
		assert.equal(overview?.total, 1, "the suspended card is out of the total");
		assert.equal(cards.courseCardsView(serverDecks.deckRecord(deckId)!).steps.length, 0, "Kartice shows topics for it");
		assert.match(records.makeCardsFor(course.id, [{ nodeId: "x", front: "Q", back: "A" }], { deck: "deck_missing" }), /no deck "deck_missing"/);
		assert.match(records.makeCardsFor(course.id, [{ nodeId: "x", front: "Q", back: "A" }], { deck: deckId, newDeck: "Y" }), /not both/);
	});
});

describe("cards only on request", () => {
	it("lesson questions asked after the cutoff don't become cards; earlier ones stay", () => {
		const later = chatStore.createChat("Posle");
		chatStore.saveTree(later.id, { nodes: [{ id: "s", title: "S" }], edges: [], version: 1 } as never);
		const q = (id: string, at: number) => [
			{ role: "assistant", id: `m_${id}`, timestamp: at, content: [{ type: "toolCall", id, name: "explain", arguments: { type: "check", nodeId: "s", question: `Pitanje ${id}?`, correctAnswer: "x" } }] },
			{ role: "toolResult", toolCallId: id, toolName: "explain", timestamp: at + 1, content: [{ type: "text", text: "{}" }], details: {} },
		];
		chatStore.saveMessages(later.id, [...q("old", core.LESSON_CARDS_UNTIL - 60_000), ...q("new", core.LESSON_CARDS_UNTIL + 60_000)] as never);
		assert.deepEqual(deckCards(later.id).map((c) => c.id), ["old"]);
	});
});

describe("practice: background aids only in the pause", () => {
	it("demo and visual refuse while a problem is active", async () => {
		const { practiceTools } = await import("../src/agent/tools/practice.ts");
		const ctx = { chatId: "c", chatStore: { getChat: () => null }, jobs: { chatId: "c", jobStore: null as never, spawn: (() => {}) as never, searchAvailable: () => false } };
		const tools = practiceTools(ctx as never, { problemActive: true });
		for (const name of ["visual", "demo"]) {
			const r = (await tools[name]!.execute("t1", { brief: "x", title: "y" } as never, undefined as never)) as { content: Array<{ text: string }> };
			assert.match(r.content[0]!.text, /not while a problem is active/);
		}
	});
});
