/**
 * Fork (2026-11-16): the agents' cards — make_cards, card_list, card_edit —
 * on ANY Kartice deck: a teaching course's (cards on plan steps), a practice
 * session's, or a standalone named deck (both on short topic labels; an
 * agent creates a named deck when no existing one fits). The agent's own
 * session's deck when none is named. Changes go through the same card
 * actions as Kartice (delete = the tombstone "Obriši" sets, so a restore
 * brings the card back with its history). Text edits are stored beside the
 * original (CardState.edit) and can be reverted.
 */
import {
	buildCards,
	CARD_ANSWER_FIELD,
	deletedCards,
	emit,
	normalizeOptions,
	ownState,
	resolveCorrect,
	toSerbianLatin,
	type Card,
	type CardTool,
	type ChatRecord,
} from "../core";
import type { CardEditInput, CardListInput, MakeCardInput } from "../agent/tools/aids.ts";
import { createStandaloneDeck, listStandaloneDecks, MAX_DECK_TITLE } from "../store/decks.ts";
import { draftProblem, toDraft } from "./card-generation.ts";
import { applyCardAction, cardSettings, deckNodeIds, MAX_TOPIC_LABEL, type CardAction } from "./cards.ts";
import { deckKind, deckRecord, usesTopicLabels } from "./decks.ts";
import { stores } from "./stores.ts";

const PAGE = 40;
export const MAX_CARD_FRONT = 1_000;
export const MAX_CARD_BACK = 3_000;

const KIND_LABEL: Record<CardTool, string> = { explain: "free-recall", quiz: "multiple-choice", exercise: "exercise" };
const DECK_LABEL = { course: "course", practice: "practice session", deck: "named deck" } as const;

const clip = (t: string, n: number) => {
	const s = t.replace(/\s+/g, " ").trim();
	return s.length > n ? `${s.slice(0, n)}…` : s;
};

const liveCards = (chat: ChatRecord): Card[] =>
	buildCards({ messages: chat.messages, cards: chat.cards, tree: chat.tree, settings: cardSettings(), examDate: chat.planTarget?.date ?? null, now: Date.now() });

/** A card's front and back as plain text (what an edit changes). */
export function cardFaces(tool: CardTool, args: Record<string, unknown>): { front: string; back: string } {
	const front = String(args.question ?? "");
	if (tool === "explain") return { front, back: String(args.correctAnswer ?? "") };
	if (tool === "quiz") {
		let right = "";
		try {
			const opts = normalizeOptions(args.options as never);
			right = resolveCorrect(args.correctAnswer as never, opts).indices.map((i) => opts[i - 1]?.label ?? "").filter(Boolean).join(" | ");
		} catch {
			/* a malformed old card still lists */
		}
		const explanation = String(args.explanation ?? "").trim();
		return { front, back: [right && `Correct: ${right}`, explanation && `Explanation: ${explanation}`].filter(Boolean).join(" · ") };
	}
	return { front, back: `(${String(args.format ?? "exercise")} exercise) ${String(args.explanation ?? "")}`.trim() };
}

/** Every deck an agent could use, except the caller's own session: courses
 *  with a plan, practice sessions with cards, and all named decks. */
export function otherDecksText(callerId: string): string {
	const rows: string[] = [];
	const ids = [...stores.chatStore.listChats().map((s) => s.id), ...listStandaloneDecks().map((d) => d.id)];
	for (const id of ids) {
		if (id === callerId) continue;
		const chat = deckRecord(id);
		if (!chat) continue;
		const kind = deckKind(chat);
		const n = liveCards(chat).length;
		const gone = deletedCards(chat.messages, chat.cards).length;
		const hasPlan = (chat.tree?.nodes.length ?? 0) > 0;
		if (kind === "course" && !hasPlan && n === 0 && gone === 0) continue;
		if (kind === "practice" && n === 0 && gone === 0) continue;
		rows.push(`- ${chat.id} — "${toSerbianLatin(chat.title)}" (${DECK_LABEL[kind]}, ${n} card${n === 1 ? "" : "s"}${gone ? `, ${gone} deleted` : ""})`);
	}
	return rows.length ? `Other decks (pass the id as deck):\n${rows.join("\n")}` : "No other decks yet.";
}

function stepLabel(chat: ChatRecord, nodeId: string): string {
	const node = chat.tree?.nodes.find((n) => n.id === nodeId);
	return node ? `step ${nodeId} "${toSerbianLatin(node.title)}"` : usesTopicLabels(chat) ? `topic "${nodeId}"` : `step ${nodeId}`;
}

function cardLine(chat: ChatRecord, c: { id: string; tool: CardTool; nodeId: string; args: Record<string, unknown> }, status: string, extra: string): string {
	const faces = cardFaces(c.tool, c.args);
	const edited = ownState(chat.cards, c.id)?.edit ? " · text edited" : "";
	return `- id: ${c.id} · ${KIND_LABEL[c.tool]} · ${stepLabel(chat, c.nodeId)} · ${status}${extra}${edited}\n  Front: ${clip(faces.front, 220)}\n  Back: ${clip(faces.back, 300)}`;
}

function deckName(chat: ChatRecord, callerId: string): string {
	if (chat.id === callerId) return chat.kind === "practice" ? "this practice session's deck" : "this course's deck";
	const kind = deckKind(chat);
	const noun = kind === "deck" ? "named deck" : kind === "practice" ? "practice session's deck" : "course deck";
	return `the ${noun} "${toSerbianLatin(chat.title)}" (${chat.id})`;
}

/** card_list: one deck's cards with ids (paged), its plan steps or topics,
 *  and the other decks. */
export function cardListText(callerId: string, input: CardListInput): string {
	const chat = deckRecord(input.deck?.trim() || callerId);
	if (!chat) return `No deck "${input.deck}". ${otherDecksText(callerId)}`;
	const cards = liveCards(chat);
	const gone = input.includeDeleted ? deletedCards(chat.messages, chat.cards) : [];
	const q = input.query?.trim().toLowerCase();
	const matches = (c: { args: Record<string, unknown>; nodeId: string; tool: CardTool }) => {
		if (input.step && c.nodeId !== input.step) return false;
		if (!q) return true;
		const f = cardFaces(c.tool, c.args);
		return `${f.front} ${f.back} ${c.nodeId}`.toLowerCase().includes(q);
	};
	const rows = [
		...cards.filter(matches).map((c) => cardLine(chat, c, c.status, ` · reviews ${c.reps}, lapses ${c.lapses}${c.due ? ` · due ${new Date(c.due).toISOString().slice(0, 10)}` : ""}`)),
		...gone.filter(matches).map((c) => cardLine(chat, c, "DELETED", "")),
	];
	const offset = Math.max(0, input.offset ?? 0);
	const page = rows.slice(offset, offset + PAGE);
	const head = `"${toSerbianLatin(chat.title)}" — ${deckName(chat, callerId)} (${DECK_LABEL[deckKind(chat)]}): ${cards.length} card${cards.length === 1 ? "" : "s"}${input.includeDeleted ? `, ${gone.length} deleted` : ""}${q || input.step ? `; ${rows.length} match` : ""}.`;
	const steps = usesTopicLabels(chat)
		? `Cards here carry topic labels (nodeId for make_cards)${cards.length ? `: ${[...new Set(cards.map((c) => `"${c.nodeId}"`))].join(", ")}` : ""}.`
		: (chat.tree?.nodes.length ?? 0) > 0
			? `Plan steps (nodeId for make_cards): ${chat.tree!.nodes.map((n) => `${n.id}: ${toSerbianLatin(n.title)}`).join("; ")}.`
			: "No plan steps yet, so this deck can't take new cards.";
	const more = offset + PAGE < rows.length ? `\n… ${rows.length - offset - PAGE} more — call again with offset ${offset + PAGE}, or narrow with query/step.` : "";
	const off = chat.cards?.enabled === false ? "\nThis deck is switched off in Kartice." : "";
	return [head + off, steps, page.length ? page.join("\n") + more : "No cards match.", otherDecksText(callerId)].join("\n\n");
}

/** make_cards: free-recall cards into this session's deck, another deck by
 *  id, or a new named deck (created only when the cards are valid). */
export function makeCardsIn(callerId: string, input: { deck?: string; newDeck?: string; cards: MakeCardInput[] }): string {
	const newDeck = input.newDeck?.trim();
	if (newDeck && input.deck?.trim()) return "No cards added: pass deck OR newDeck, not both.";
	if (newDeck && newDeck.length > MAX_DECK_TITLE) return `No cards added: a deck name has at most ${MAX_DECK_TITLE} characters.`;
	const target = newDeck ? null : deckRecord(input.deck?.trim() || callerId);
	if (!newDeck && !target) return input.deck ? `No cards added: no deck "${input.deck}". ${otherDecksText(callerId)}` : "This session is gone.";
	const topics = newDeck ? true : usesTopicLabels(target!);
	const drafts = input.cards.map((c) => ({ nodeId: topics ? c.nodeId.trim() : c.nodeId, tool: "explain" as const, question: c.front.trim(), correctAnswer: c.back.trim() }));
	const labels = new Set(drafts.map((d) => d.nodeId).filter((id) => id.length > 0 && id.length <= MAX_TOPIC_LABEL));
	const nodeIds = topics ? labels : deckNodeIds(target!, []);
	if (!topics && !nodeIds.size) {
		const name = target!.id === callerId ? "This course" : `"${toSerbianLatin(target!.title)}"`;
		return `No cards added: ${name} has no plan steps yet, so cards can't be attached to a step. Put them in another deck, or create a named deck with newDeck.`;
	}
	const problems = drafts
		.map((d, i) => [i + 1, topics && !nodeIds.has(d.nodeId) ? `nodeId must be a short topic label (1-${MAX_TOPIC_LABEL} characters)` : draftProblem(d, nodeIds)] as const)
		.filter(([, p]) => p);
	if (problems.length) return `No cards added. Fix: ${problems.map(([i, p]) => `card ${i}: ${p}`).join("; ")}.`;
	let created = "";
	let chat = target;
	if (newDeck) {
		const made = createStandaloneDeck(newDeck);
		chat = deckRecord(made.deck.id);
		created = made.created ? `Created the named deck "${made.deck.title}" (id ${made.deck.id}). ` : `A deck named "${made.deck.title}" already exists (id ${made.deck.id}), so the cards went there. `;
	}
	if (!chat || !applyCardAction(chat, { op: "add", drafts: drafts.map(toDraft) })) return `${created}No cards added: the deck refused them.`;
	emit("record-changed", { chatId: chat.id });
	const where = deckName(chat, callerId);
	const off = !cardSettings().enabled ? " Note: Kartice are switched off in Settings, so they won't come up until the learner turns them on." : chat.cards?.enabled === false ? ` Note: ${where} is switched off in Kartice.` : "";
	return `${created}Added ${drafts.length} card${drafts.length === 1 ? "" : "s"} to ${where} (new, they come up in Kartice).${off}`;
}

/** card_edit: apply the changes in order; report each one, honestly — a
 *  change that would change nothing is reported as such, not as done. */
export function cardEditFor(callerId: string, input: CardEditInput): string {
	const found = deckRecord(input.deck?.trim() || callerId);
	if (!found) return `No deck "${input.deck}". ${otherDecksText(callerId)}`;
	const results: string[] = [];
	let changed = 0;
	for (const change of input.changes) {
		const chat = deckRecord(found.id);
		if (!chat) return "That deck is gone.";
		const id = change.id.trim();
		const live = liveCards(chat).find((c) => c.id === id);
		const dead = live ? undefined : deletedCards(chat.messages, chat.cards).find((c) => c.id === id);
		const card = live ?? dead;
		if (!card) {
			results.push(`✗ ${id}: no such card in this deck (card_list shows the ids).`);
			continue;
		}
		const state = ownState(chat.cards, id);
		const fail = (why: string) => results.push(`✗ ${id}: ${why}`);
		let action: CardAction | null = null;
		let done = "";
		if (dead && change.action !== "restore") {
			fail(change.action === "delete" ? "already deleted." : "it is deleted — restore it first.");
			continue;
		}
		switch (change.action) {
			case "delete":
				action = { op: "flags", cardId: id, deleted: true };
				done = "deleted (restore brings it back with its history)";
				break;
			case "restore":
				if (!dead) { fail("not deleted."); break; }
				action = { op: "flags", cardId: id, deleted: false };
				done = "restored";
				break;
			case "suspend":
				if (state?.suspended) { fail("already suspended."); break; }
				action = { op: "flags", cardId: id, suspended: true };
				done = "suspended (never due until unsuspended)";
				break;
			case "unsuspend":
				if (!state?.suspended) { fail("not suspended."); break; }
				action = { op: "flags", cardId: id, suspended: false };
				done = "unsuspended";
				break;
			case "known":
				if (state?.known) { fail("already marked known."); break; }
				action = { op: "flags", cardId: id, known: true };
				done = "marked known (out of the queue)";
				break;
			case "unknown":
				if (!state?.known) { fail("not marked known."); break; }
				action = { op: "flags", cardId: id, known: false };
				done = "back in the queue (no longer marked known)";
				break;
			case "edit": {
				const front = change.front?.trim();
				const back = change.back?.trim();
				if (!front && !back) { fail("edit needs front and/or back."); break; }
				if (front && front.length > MAX_CARD_FRONT) { fail(`front is longer than ${MAX_CARD_FRONT} characters.`); break; }
				if (back && back.length > MAX_CARD_BACK) { fail(`back is longer than ${MAX_CARD_BACK} characters.`); break; }
				if (back && !CARD_ANSWER_FIELD[card.tool]) { fail("an exercise card's answer is the exercise itself — only its front (the question) can change."); break; }
				action = { op: "edit", cardId: id, ...(front ? { question: front } : {}), ...(back ? { answer: back } : {}) };
				done = `text changed (${[front && "front", back && (card.tool === "quiz" ? "explanation" : "back")].filter(Boolean).join(" + ")}); review history kept`;
				break;
			}
			case "revert":
				if (!state?.edit) { fail("its text was never changed."); break; }
				action = { op: "revert", cardId: id };
				done = "original text restored";
				break;
		}
		if (!action) continue;
		if (!applyCardAction(chat, action)) {
			fail("the deck refused the change.");
			continue;
		}
		changed++;
		results.push(`✓ ${id}: ${done}.`);
	}
	if (changed) emit("record-changed", { chatId: found.id });
	return `${changed} of ${input.changes.length} change${input.changes.length === 1 ? "" : "s"} applied to ${deckName(found, callerId)}:\n${results.join("\n")}\nTell the learner exactly what changed.`;
}
