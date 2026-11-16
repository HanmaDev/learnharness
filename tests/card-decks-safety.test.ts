/**
 * Fork (2026-11-16, review round 2): named decks survive a bad file (moved
 * aside, never overwritten), their reviews count in Statistika, and a
 * background job's result waits while a practice problem is open.
 *
 * Runs under an isolated LH_DATA_DIR, set before any config-loading import.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-card-decks-safety-"));
process.env.LH_DATA_DIR = TMP_DATA;
after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

describe("decks.json", () => {
	it("an unreadable file is moved aside (kept), and a fresh one starts", async () => {
		const decks = await import("../src/store/decks.ts");
		fs.mkdirSync(TMP_DATA, { recursive: true });
		const file = path.join(TMP_DATA, "decks.json");
		fs.writeFileSync(file, "{ torn");
		assert.deepEqual(decks.listStandaloneDecks(), []);
		const aside = fs.readdirSync(TMP_DATA).filter((f) => f.startsWith("decks.unreadable-"));
		assert.equal(aside.length, 1, "the bad file is kept beside, not overwritten");
		assert.equal(fs.readFileSync(path.join(TMP_DATA, aside[0]!), "utf8"), "{ torn");
		const { deck } = decks.createStandaloneDeck("Integrali");
		assert.equal(decks.getStandaloneDeck(deck.id)?.title, "Integrali");
		assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).decks.length, 1);
	});
});

describe("Statistika", () => {
	it("counts reviews in named decks", async () => {
		const { createStandaloneDeck } = await import("../src/store/decks.ts");
		const { makeCardsFor } = await import("../src/server/teacher-records.ts");
		const { applyCardAction } = await import("../src/server/cards.ts");
		const { deckRecord } = await import("../src/server/decks.ts");
		const { chatStore } = await import("../src/store/chats.ts");
		const caller = chatStore.createChat("Pozivalac");
		const { deck } = createStandaloneDeck("Statistika test");
		assert.match(makeCardsFor(caller.id, [{ nodeId: "T", front: "Q?", back: "A" }], { deck: deck.id }), /Added 1 card/);
		const card = deckRecord(deck.id)!.cards!.generated![0]!;
		assert.ok(applyCardAction(deckRecord(deck.id)!, { op: "review", cardId: card.id, rating: 3 }));
		const { GET } = await import("../app/api/stats/route.ts");
		const view = (await (await GET(new Request("http://x/api/stats"))).json()) as { courses: Array<{ id: string }>; last30: unknown };
		assert.ok(view.courses.some((c) => c.id === deck.id), "the named deck is a stats source");
		assert.match(JSON.stringify(view.last30), /"reviews":1/, "its review is counted");
	});
});

describe("job results wait for an open practice problem", () => {
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	const pair = (name: "problem" | "conclude", id: string) => [
		{ id: `msg_a_${id}`, role: "assistant", content: [{ type: "toolCall", id, name, arguments: name === "problem" ? { statement: "S", mode: "recall", modelSolution: "M" } : { outcome: "solved" } }], api: "faux", provider: "test", model: "m", usage, stopReason: "toolUse", timestamp: 1 },
		{ id: `msg_r_${id}`, role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: "Tool completed" }], isError: false, timestamp: 2 },
	];
	it("holds while a problem is active in practice; not in a teaching chat; not after conclude", async () => {
		const { awaitsLearner } = await import("../src/server/jobs.ts");
		const posed = pair("problem", "p1") as never[];
		assert.equal(awaitsLearner({ kind: "practice", messages: posed }), true);
		assert.equal(awaitsLearner({ kind: "practice", messages: [...posed, ...(pair("conclude", "c1") as never[])] }), false);
		assert.equal(awaitsLearner({ kind: "teach", messages: [] }), false);
	});
});
