/**
 * Standalone card decks (fork, 2026-11-16): named Kartice decks that belong
 * to no session — an agent makes one when no existing deck fits ("Integrali").
 * data/decks.json, read-modify-write with an atomic replace, in the data
 * folder so backups and the OneDrive sync carry it. A file this build can't
 * read is moved aside, never overwritten.
 *
 * Each deck keeps its cards exactly like a session does (CourseCards:
 * generated cards + the learner's states), so all of Kartice works on it;
 * the server reads one through a ChatRecord-shaped view (server/decks.ts).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import type { CourseCards } from "../core/cards.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

export const STANDALONE_DECK_PREFIX = "deck_";
export const MAX_DECK_TITLE = 80;

export interface StandaloneDeck {
	id: string;
	title: string;
	createdAt: string;
	updatedAt: string;
	cards: CourseCards;
}

interface DeckFile {
	version: 1;
	decks: StandaloneDeck[];
}

const FILE = () => path.join(PATHS.data, "decks.json");

export function isStandaloneDeckId(id: string): boolean {
	return id.startsWith(STANDALONE_DECK_PREFIX);
}

function validDeck(d: unknown): d is StandaloneDeck {
	if (!d || typeof d !== "object") return false;
	const x = d as Record<string, unknown>;
	return typeof x.id === "string" && isStandaloneDeckId(x.id) && typeof x.title === "string" && typeof x.createdAt === "string" && !!x.cards && typeof x.cards === "object";
}

function read(): DeckFile {
	let raw: string;
	try {
		raw = fs.readFileSync(FILE(), "utf-8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, decks: [] };
		throw e;
	}
	try {
		const json = JSON.parse(raw) as { version?: unknown; decks?: unknown };
		if (json.version === 1 && Array.isArray(json.decks) && json.decks.every(validDeck)) return { version: 1, decks: json.decks as StandaloneDeck[] };
	} catch {
		/* moved aside below */
	}
	const aside = FILE().replace(/\.json$/, `.unreadable-${Date.now()}.json`);
	fs.renameSync(FILE(), aside);
	console.warn(`[decks] unreadable decks.json moved aside to ${path.basename(aside)}`);
	return { version: 1, decks: [] };
}

function write(file: DeckFile): void {
	fs.mkdirSync(PATHS.data, { recursive: true });
	// Plain atomic replace (as problems.json): an in-place fallback could
	// leave a torn file that the next read would move aside.
	writeFileAtomicSync(FILE(), JSON.stringify(file, null, "\t"));
}

export function listStandaloneDecks(): StandaloneDeck[] {
	return read().decks;
}

export function getStandaloneDeck(id: string): StandaloneDeck | null {
	return read().decks.find((d) => d.id === id) ?? null;
}

/** A new deck, or the existing one with the same title (case-insensitive). */
export function createStandaloneDeck(title: string, now = new Date()): { deck: StandaloneDeck; created: boolean } {
	const name = title.trim().slice(0, MAX_DECK_TITLE);
	if (!name) throw new Error("a deck needs a name");
	const file = read();
	const same = file.decks.find((d) => d.title.trim().toLowerCase() === name.toLowerCase());
	if (same) return { deck: same, created: false };
	const deck: StandaloneDeck = {
		id: `${STANDALONE_DECK_PREFIX}${now.getTime().toString(36)}_${crypto.randomUUID().slice(0, 8)}`,
		title: name,
		createdAt: now.toISOString(),
		updatedAt: now.toISOString(),
		cards: {},
	};
	file.decks.push(deck);
	write(file);
	return { deck, created: true };
}

/** One synchronous read/change/write of a deck's cards. */
export function updateStandaloneDeckCards(id: string, change: (cards: CourseCards) => void): CourseCards {
	const file = read();
	const deck = file.decks.find((d) => d.id === id);
	if (!deck) throw new Error(`Deck not found: ${id}`);
	change(deck.cards);
	deck.updatedAt = new Date().toISOString();
	write(file);
	return deck.cards;
}
