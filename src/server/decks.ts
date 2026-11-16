/**
 * Fork (2026-11-16): one door to every Kartice deck — a session's (teaching
 * course or practice session, stored in its chat record) or a standalone
 * named deck (store/decks.ts). Card code reads a deck as a ChatRecord-shaped
 * view and writes its cards through updateDeckCards, so reviews, flags,
 * edits and generated cards work the same everywhere.
 */
import type { ChatRecord, CourseCards } from "../core";
import { getStandaloneDeck, isStandaloneDeckId, updateStandaloneDeckCards } from "../store/decks.ts";
import { stores } from "./stores.ts";

export { isStandaloneDeckId } from "../store/decks.ts";

/** A deck by id: a session's chat record, or a standalone deck as one
 *  (no messages, no plan). Null when neither exists. */
export function deckRecord(id: string): ChatRecord | null {
	if (isStandaloneDeckId(id)) {
		const deck = getStandaloneDeck(id);
		return deck ? { id: deck.id, title: deck.title, createdAt: deck.createdAt, updatedAt: deck.updatedAt, messages: [], cards: deck.cards } : null;
	}
	return stores.chatStore.getChat(id);
}

/** Change a deck's cards (read/change/write in the deck's own store). */
export function updateDeckCards(id: string, change: (cards: CourseCards) => void): CourseCards {
	return isStandaloneDeckId(id) ? updateStandaloneDeckCards(id, change) : stores.chatStore.updateCards(id, change);
}

/** Decks whose cards carry topic labels instead of plan steps: practice
 *  sessions and standalone decks. */
export function usesTopicLabels(chat: Pick<ChatRecord, "id" | "kind">): boolean {
	return chat.kind === "practice" || isStandaloneDeckId(chat.id);
}

/** "course" / "practice session" / "deck" — how agents and the overview name it. */
export function deckKind(chat: Pick<ChatRecord, "id" | "kind">): "course" | "practice" | "deck" {
	return isStandaloneDeckId(chat.id) ? "deck" : chat.kind === "practice" ? "practice" : "course";
}
