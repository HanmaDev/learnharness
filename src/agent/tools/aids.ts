import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type, type Static } from "typebox";
import { serverExecute } from "../tool-execute.ts";
import { createWolframTool, type WolframQuery } from "./wolfram.ts";
import { createYoutubeTool, type YoutubeFetch } from "./youtube.ts";
import { createWebTools } from "./web.ts";
import { systemAccessTools } from "./system-access.ts";
import type { SearchProvider } from "../../core/search.ts";

/** Fork (2026-11-08): optional helpers every conversation agent can carry —
 *  Wolfram (only when the learner set an App ID) and YouTube transcripts. */
export interface AgentAids {
	wolfram?: WolframQuery;
	youtube?: YoutubeFetch;
	/** The course's open mistakes as a short list (teacher only). */
	openMistakes?: () => string;
	/** Fork: the problem log — record an attempt; returns a one-line confirmation. */
	logProblem?: (input: LogProblemInput) => string;
	/** The current category ids/labels, for the tool description. */
	problemCategories?: string;
	/** Fork: look a problem up in the problem archive (Takmicenja-matematika-B: text, solution, tags). */
	trackerLookup?: (query: string) => { text: string; images?: Array<{ data: string; mimeType: string }> };
	/** Fork (2026-11-09): read the learner's Zadaci entries (ids for edits). */
	problemList?: (filter: ProblemListInput) => string;
	/** Fork (2026-11-09): change Zadaci on the learner's instruction. */
	problemEdit?: (input: ProblemEditInput) => string;
	/** Fork (2026-12-12): Zadaci counted by area and sub-topic (read-only). */
	problemStats?: (input: ProblemStatsInput) => string;
	/** Fork (2026-11-09): add cards to this session's Kartice deck. */
	makeCards?: (cards: MakeCardInput[], target: { deck?: string; newDeck?: string }) => string;
	/** This course's plan steps ("id: title" lines), for make_cards. */
	planSteps?: string;
	/** Fork (2026-11-16): the deck make_cards fills — a course (cards on plan
	 *  steps) or a practice session (cards on short topic labels). */
	cardDeck?: "course" | "practice";
	/** Fork (2026-11-16): list any deck's cards (ids for card_edit). */
	cardList?: (input: CardListInput) => string;
	/** Fork (2026-11-16): delete / restore / suspend / known / edit text, in any deck. */
	cardEdit?: (input: CardEditInput) => string;
	/** Fork (2026-11-12): Settings → Web search ON — web_search + web_fetch,
	 *  the live engine resolved per search (null = honestly unavailable). */
	webSearch?: () => SearchProvider | null;
	/** Fork (2026-11-12): Settings → Access = Bypass — write_file, edit_file,
	 *  run_command. */
	systemAccess?: boolean;
}

export interface ProblemListInput {
	scope?: "course" | "all";
	category?: string;
	scheduledOnly?: boolean;
	query?: string;
}

export interface ProblemStatsInput {
	scope?: "course" | "all";
	since?: string;
	category?: string;
}

export interface ProblemEditInput {
	action: "schedule" | "unschedule" | "auto" | "delete" | "plan";
	id?: string;
	date?: string;
	source?: string;
	reference?: string;
	category?: string;
	branch?: string;
	trackerId?: string;
	note?: string;
}

export interface MakeCardInput {
	nodeId: string;
	front: string;
	back: string;
}

export interface CardListInput {
	deck?: string;
	query?: string;
	step?: string;
	includeDeleted?: boolean;
	offset?: number;
}

export type CardEditAction = "delete" | "restore" | "suspend" | "unsuspend" | "known" | "unknown" | "edit" | "revert";

export interface CardEditInput {
	deck?: string;
	changes: Array<{ id: string; action: CardEditAction; front?: string; back?: string }>;
}

export interface LogProblemInput {
	source: string;
	reference: string;
	outcome: "clean" | "slow" | "hint" | "read" | "unsolved";
	minutes?: number;
	branch?: string;
	category?: string;
	note?: string;
	trackerId?: string;
}

export function aidTools(aids: AgentAids | undefined): Record<string, AgentTool<any>> {
	return {
		...(aids?.wolfram ? { wolfram: createWolframTool(aids.wolfram) } : {}),
		...(aids?.youtube ? { youtube: createYoutubeTool(aids.youtube) } : {}),
		...(aids?.openMistakes ? { open_mistakes: createOpenMistakesTool(aids.openMistakes) } : {}),
		...(aids?.logProblem ? { log_problem: createLogProblemTool(aids.logProblem, aids.problemCategories ?? "") } : {}),
		...(aids?.trackerLookup ? { tracker_problem: createTrackerTool(aids.trackerLookup) } : {}),
		...(aids?.problemList ? { problem_log_list: createProblemListTool(aids.problemList) } : {}),
		...(aids?.problemStats ? { problem_log_stats: createProblemStatsTool(aids.problemStats) } : {}),
		...(aids?.problemEdit ? { problem_log_edit: createProblemEditTool(aids.problemEdit, aids.problemCategories ?? "") } : {}),
		...(aids?.makeCards ? { make_cards: createMakeCardsTool(aids.makeCards, aids.planSteps ?? "", aids.cardDeck ?? "course") } : {}),
		...(aids?.cardList ? { card_list: createCardListTool(aids.cardList) } : {}),
		...(aids?.cardEdit ? { card_edit: createCardEditTool(aids.cardEdit) } : {}),
		...(aids?.webSearch ? createWebTools(aids.webSearch) : {}),
		...(aids?.systemAccess ? systemAccessTools() : {}),
	};
}

const logProblemInput = Type.Object({
	source: Type.String({ minLength: 1, maxLength: 120, description: 'The book or archive: "Thomas\' Calculus", "Zbirka 4. razred", "EGMO", "MONT", "Schaum\'s College Physics", "URS Predić", "DMS arhiva".' }),
	reference: Type.String({ minLength: 1, maxLength: 200, description: 'Where exactly: "3.4 / 17", "EGMO 4.12", "Okružno 2019/2020 · 4. razred · kategorija A · zadatak 3". Keep the same form for re-attempts.' }),
	outcome: Type.Union([Type.Literal("clean"), Type.Literal("slow"), Type.Literal("hint"), Type.Literal("read"), Type.Literal("unsolved")], {
		description: "clean = solved alone, cleanly; slow = alone but slow/shaky; hint = needed a hint; read = read the solution; unsolved = gave up.",
	}),
	minutes: Type.Optional(Type.Number({ minimum: 0, maximum: 1440, description: "Time spent, if the learner said." })),
	branch: Type.Optional(Type.String({ description: "Algebra, Analiza, Geometrija, Kombinatorika, Teorija brojeva, Verovatnoća, Fizika, Ostalo." })),
	category: Type.Optional(Type.String({ description: "A category id (see the description); omit to use the course's default." })),
	note: Type.Optional(Type.String({ maxLength: 500, description: "One line: the key idea or what went wrong." })),
	trackerId: Type.Optional(Type.String({ description: "The archive problem id (trackerId), for archive problems (from tracker_problem)." })),
});

function createLogProblemTool(log: (i: LogProblemInput) => string, categories: string): AgentTool<typeof logProblemInput> {
	return {
		name: "log_problem",
		label: "log_problem",
		description:
			"Record one attempt at a problem in the learner's problem log (Zadaci): whenever the learner reports a problem they worked " +
			"(\"rešio sam 3.4/17 sam za 25 min\", \"pročitao sam rešenje za EGMO 4.12\") or after you graded their written solution. " +
			"Be honest about the outcome — it decides when the problem comes back for re-solving. " +
			(categories ? `Categories: ${categories}.` : ""),
		parameters: logProblemInput,
		execute: serverExecute("log_problem", logProblemInput, async (input) => log(input)),
	};
}

const trackerInput = Type.Object({
	query: Type.String({ minLength: 1, maxLength: 200, description: 'The problem: its archive id (trackerId), or a title like "Okružno 2019/2020 4. razred zadatak 3".' }),
});

function createTrackerTool(lookup: (q: string) => { text: string; images?: Array<{ data: string; mimeType: string }> }): AgentTool<typeof trackerInput> {
	return {
		name: "tracker_problem",
		label: "tracker_problem",
		description:
			"Look up a competition problem in the learner's problem archive (Zadaci → Arhiva: DMS math competitions, category B, grades 1–4, " +
			"opštinsko/okružno/državno, 2002–2026) and read its statement as text, with area, difficulty 1–5, key idea and solution. " +
			"Use it when the learner names an archive problem, so you work on exactly that statement. The key idea and solution are for " +
			"you (grading, hints): don't reveal them before the learner has attempted the problem or asks.",
		parameters: trackerInput,
		execute: serverExecute("tracker_problem", trackerInput, async ({ query }) => lookup(query)),
	};
}

const noInput = Type.Object({});

function createOpenMistakesTool(read: () => string): AgentTool<typeof noInput> {
	return {
		name: "open_mistakes",
		label: "open_mistakes",
		description:
			"The learner's open mistakes in this course (from the mistake log): step, error type, what went wrong, the rule. " +
			"Call it at the start of a session and before reviews; weave the most relevant ones back into your questions. Read-only.",
		parameters: noInput,
		execute: serverExecute("open_mistakes", noInput, async () => read()),
	};
}

const problemListInput = Type.Object({
	scope: Type.Optional(Type.Union([Type.Literal("course"), Type.Literal("all")], { description: "course = problems worked or planned in this course (default); all = the whole log." })),
	category: Type.Optional(Type.String({ description: "Only this category id." })),
	scheduledOnly: Type.Optional(Type.Boolean({ description: "Only entries with a re-solve date." })),
	query: Type.Optional(Type.String({ maxLength: 100, description: "Search in reference, source and note." })),
});

function createProblemListTool(list: (f: ProblemListInput) => string): AgentTool<typeof problemListInput> {
	return {
		name: "problem_log_list",
		label: "problem_log_list",
		description:
			"List the learner's problem log (Zadaci): each entry's id, reference, source, category, last outcome, number of attempts and next re-solve date. " +
			"Read it before changing entries with problem_log_edit, so you edit exactly the ones the learner means.",
		parameters: problemListInput,
		execute: serverExecute("problem_log_list", problemListInput, async (f) => list(f)),
	};
}

const problemStatsInput = Type.Object({
	scope: Type.Optional(Type.Union([Type.Literal("all"), Type.Literal("course")], { description: "all = the whole log (default); course = problems worked or planned in this session." })),
	since: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "YYYY-MM-DD: only problems first attempted on or after this day." })),
	category: Type.Optional(Type.String({ description: "Only this category id." })),
});

function createProblemStatsTool(stats: (i: ProblemStatsInput) => string): AgentTool<typeof problemStatsInput> {
	return {
		name: "problem_log_stats",
		label: "problem_log_stats",
		description:
			"Progress counts from the learner's problem log (Zadaci), read-only: two Markdown tables with Serbian labels, by area (branch) and by sub-topic " +
			"(from the problem archive, through trackerId). Per group: problems, attempts, first-attempt outcomes (čisto / sporo / hint / pročitao / nerešeno), " +
			"solved alone at the first try (clean or slow; \"premalo podataka (n)\" under 5 problems) and where attempts failed, from notes starting " +
			"\"pao na: ideja / izvođenje / zapis\" (every attempt). Use it for an overview of how the learner is doing; problem_log_list is for single entries.",
		parameters: problemStatsInput,
		execute: serverExecute("problem_log_stats", problemStatsInput, async (i) => stats(i)),
	};
}

const problemEditInput = Type.Object({
	action: Type.Union([Type.Literal("schedule"), Type.Literal("unschedule"), Type.Literal("auto"), Type.Literal("delete"), Type.Literal("plan")], {
		description:
			"schedule = set the re-solve date (id + date); unschedule = no re-solving (id); auto = date follows the last outcome again (id); " +
			"delete = remove the entry and all its attempts (id); plan = put a problem the learner has NOT attempted yet on a day (source + reference + date).",
	}),
	id: Type.Optional(Type.String({ description: "The entry id from problem_log_list (schedule / unschedule / auto / delete)." })),
	date: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "YYYY-MM-DD (schedule, plan)." })),
	source: Type.Optional(Type.String({ maxLength: 120, description: "plan: the book or archive, same form as log_problem uses." })),
	reference: Type.Optional(Type.String({ maxLength: 200, description: 'plan: where exactly, e.g. "117b".' })),
	category: Type.Optional(Type.String({ description: "plan: a category id; omit for the course default." })),
	branch: Type.Optional(Type.String({ description: "plan: the area (Algebra, Analiza, …)." })),
	trackerId: Type.Optional(Type.String({ description: "plan: the archive problem id (trackerId), for archive problems." })),
	note: Type.Optional(Type.String({ maxLength: 500, description: "plan: one line — what the problem practises." })),
});

function createProblemEditTool(edit: (i: ProblemEditInput) => string, categories: string): AgentTool<typeof problemEditInput> {
	return {
		name: "problem_log_edit",
		label: "problem_log_edit",
		description:
			"Change the learner's problem log (Zadaci) when the learner asks you to: reschedule, stop or restore re-solving, delete an entry, or plan a not-yet-attempted problem for a day " +
			"(it then shows in Za ponovno rešavanje on that day). One change per call; call it once per entry. Never delete on your own initiative. " +
			"Afterwards tell the learner exactly what changed. " +
			(categories ? `Categories: ${categories}.` : ""),
		parameters: problemEditInput,
		execute: serverExecute("problem_log_edit", problemEditInput, async (input) => edit(input)),
	};
}

const makeCardsInput = Type.Object({
	deck: Type.Optional(
		Type.String({ description: "Another deck's id — a session or a named deck (card_list names them); omit for this session's deck." }),
	),
	newDeck: Type.Optional(
		Type.String({
			maxLength: 80,
			description:
				'The name of a NEW named deck to create and fill, e.g. "Integrali" — only when no existing deck fits (an existing deck with the same name is reused). Not together with deck.',
		}),
	),
	cards: Type.Array(
		Type.Object({
			nodeId: Type.String({
				description:
					"A course's deck: the plan step this card belongs to (an id from that course's plan steps — this course's are in this tool's description, another course's in card_list). " +
					'A practice session\'s or a named deck: a short topic label (1-60 characters), e.g. "Smena promenljive"; reuse the same label for cards on the same topic.',
			}),
			front: Type.String({ minLength: 1, maxLength: 600, description: 'The question or situation, e.g. "Kako proveriš da li funkcija ima inverznu?". Markdown and LaTeX.' }),
			back: Type.String({ minLength: 1, maxLength: 1500, description: "The answer or the trick, short and complete. Markdown and LaTeX." }),
		}),
		{ minItems: 1, maxItems: 20 },
	),
});

function createMakeCardsTool(make: (cards: MakeCardInput[], target: { deck?: string; newDeck?: string }) => string, steps: string, deck: "course" | "practice"): AgentTool<typeof makeCardsInput> {
	const own =
		deck === "practice"
			? "This practice session's own deck takes cards on short topic labels (no plan steps here)."
			: steps
				? `This course's plan steps:\n${steps}`
				: "This course has no plan steps yet, so its own deck can't take cards: use another deck or a new named deck.";
	return {
		name: "make_cards",
		label: "make_cards",
		description:
			"Add flashcards to a Kartice deck (spaced repetition; the learner reviews them in Kartice) — ONLY when the learner asks for cards; never on your own initiative, and don't offer them. " +
			"By default they go to this session's deck; pass deck to use any other deck (card_list names them), or newDeck to create a named deck when no existing one fits. " +
			"Each card: one idea, a precise front, a short complete back. They go straight into the deck as new cards; list them for the learner afterwards, saying which deck. " +
			own,
		parameters: makeCardsInput,
		execute: serverExecute("make_cards", makeCardsInput, async ({ cards, deck: target, newDeck }) =>
			make(cards, { ...(target ? { deck: target } : {}), ...(newDeck ? { newDeck } : {}) }),
		),
	};
}

const cardListInput = Type.Object({
	deck: Type.Optional(Type.String({ description: "Another deck's id — a session or a named deck (from the deck list this tool prints); omit for this session's deck." })),
	query: Type.Optional(Type.String({ maxLength: 100, description: "Only cards whose front, back or step/topic contains this text." })),
	step: Type.Optional(Type.String({ description: "Only cards on this plan step id (or practice topic label)." })),
	includeDeleted: Type.Optional(Type.Boolean({ description: "Also list deleted cards (to restore one)." })),
	offset: Type.Optional(Type.Integer({ minimum: 0, description: "Skip this many matching cards (the list is paged, 40 at a time)." })),
});

function createCardListTool(list: (i: Static<typeof cardListInput>) => string): AgentTool<typeof cardListInput> {
	return {
		name: "card_list",
		label: "card_list",
		description:
			"List the cards in a Kartice deck — this session's, or any other (teaching courses, practice sessions, named decks; the result names the other decks and their ids, and the deck's plan steps or topic labels). " +
			"Each card: id, kind (free-recall / multiple-choice / exercise), plan step or topic, status (new, learning, review, suspended, known; DELETED with includeDeleted), " +
			"reviews and lapses, and its front and back. Read it before card_edit, so you change exactly the cards the learner means.",
		parameters: cardListInput,
		execute: serverExecute("card_list", cardListInput, async (i) => list(i)),
	};
}

const cardEditInput = Type.Object({
	deck: Type.Optional(Type.String({ description: "Another deck's id — a session or a named deck (as card_list names it); omit for this session's deck. One deck per call." })),
	changes: Type.Array(
		Type.Object({
			id: Type.String({ description: "The card id from card_list." }),
			action: Type.Union(
				[
					Type.Literal("delete"), Type.Literal("restore"), Type.Literal("suspend"), Type.Literal("unsuspend"),
					Type.Literal("known"), Type.Literal("unknown"), Type.Literal("edit"), Type.Literal("revert"),
				],
				{
					description:
						"delete = remove from the deck, like Kartice's Obriši (its history is kept; restore brings it back); restore = undo a delete; " +
						"suspend / unsuspend = pause it (never due) / resume it; known / unknown = mark as already known (out of the queue) / put it back; " +
						"edit = change its text (front and/or back), review history kept; revert = put the original text back after an edit.",
				},
			),
			front: Type.Optional(Type.String({ maxLength: 1000, description: "edit: the new question (front). Markdown and LaTeX." })),
			back: Type.Optional(
				Type.String({
					maxLength: 3000,
					description:
						"edit: the new back — the model answer of a free-recall card, or the explanation of a multiple-choice card (its options stay). Exercise cards have no editable back. Markdown and LaTeX.",
				}),
			),
		}),
		{ minItems: 1, maxItems: 50 },
	),
});

function createCardEditTool(edit: (i: Static<typeof cardEditInput>) => string): AgentTool<typeof cardEditInput> {
	return {
		name: "card_edit",
		label: "card_edit",
		description:
			"Change cards in a Kartice deck when the learner asks you to: delete, restore, suspend / unsuspend, mark known / unknown, edit the text, or revert an edit. " +
			"Works on this session's deck or any other deck by id (from card_list). Up to 50 changes per call; each one is reported. " +
			"Never change or delete cards on your own initiative; when the learner's request is vague (\"delete the bad ones\"), list the cards you mean and ask first. " +
			"Afterwards tell the learner exactly what changed.",
		parameters: cardEditInput,
		execute: serverExecute("card_edit", cardEditInput, async (i) => edit(i)),
	};
}
