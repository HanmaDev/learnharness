/**
 * Fork (2026-11-09): what a session's teacher can do to the learner's own
 * records when the learner asks — the problem log (list, reschedule,
 * delete, plan an unattempted problem) and the course's card deck (add
 * cards). docs/fork-plans/teacher-tools-plan.md.
 */
import { OUTCOME_LABELS, lastAttempt, problemStats, problemStatsMarkdown, resolveDate, toSerbianLatin, type ProblemEntry } from "../core";
import type { MakeCardInput, ProblemEditInput, ProblemListInput, ProblemStatsInput } from "../agent/tools/aids.ts";
import { makeCardsIn } from "./card-agent.ts";
import { applyProblemAction, planProblem, problemLog } from "./problems.ts";
import { trackerAreas, trackerAvailable } from "./tracker.ts";
import { stores } from "./stores.ts";

const MAX_LINES = 80;
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

const inCourse = (e: ProblemEntry, chatId: string) => e.chatId === chatId || e.attempts.some((a) => a.chatId === chatId);

function entryLine(e: ProblemEntry): string {
	const last = lastAttempt(e);
	const next = resolveDate(e);
	return [
		`- id ${e.id}`,
		`${e.reference} (${e.source})`,
		`category ${e.category}`,
		last ? `last: ${OUTCOME_LABELS[last.outcome]} on ${last.at.slice(0, 10)}` : "not attempted yet",
		`attempts: ${e.attempts.length}`,
		`next: ${next ?? "none"}${e.resolveOn !== undefined ? " (set by hand)" : ""}`,
	].join(" | ");
}

export function problemListText(chatId: string, f: ProblemListInput): string {
	const q = f.query?.trim().toLowerCase();
	const list = problemLog().entries.filter((e) => {
		if ((f.scope ?? "course") === "course" && !inCourse(e, chatId)) return false;
		if (f.category && e.category !== f.category) return false;
		if (f.scheduledOnly && !resolveDate(e)) return false;
		if (q && !`${e.reference} ${e.source} ${e.note ?? ""}`.toLowerCase().includes(q)) return false;
		return true;
	});
	if (!list.length) return (f.scope ?? "course") === "course" ? "No entries in this course match. Try scope \"all\"." : "No entries match.";
	const sorted = [...list].sort((a, b) => (resolveDate(a) ?? "9999").localeCompare(resolveDate(b) ?? "9999"));
	const lines = sorted.slice(0, MAX_LINES).map(entryLine);
	return `${list.length} entr${list.length === 1 ? "y" : "ies"}:\n${lines.join("\n")}${list.length > MAX_LINES ? `\n… ${list.length - MAX_LINES} more — narrow the filter.` : ""}`;
}

/** problem_log_stats (fork, 2026-12-12): counts by area and archive
 *  sub-topic, as Markdown tables — docs/fork-plans/problem-log-stats-plan.md. */
export function problemStatsText(chatId: string, input: ProblemStatsInput): string {
	const log = problemLog();
	const scope = input.scope ?? "all";
	if (input.since !== undefined && !isDate(input.since)) return "since must be a date as YYYY-MM-DD.";
	const category = input.category ? log.categories.find((c) => c.id === input.category) : undefined;
	if (input.category && !category) return `Unknown category "${input.category}". Categories: ${log.categories.map((c) => `${c.id} (${c.label})`).join(", ")}.`;
	const entries = log.entries.filter((e) => (scope === "all" || inCourse(e, chatId)) && (!category || e.category === category.id));
	const stats = problemStats(entries, input.since ? { since: input.since } : {}, trackerAvailable() ? trackerAreas : null);
	if (!stats.total.problems) return scope === "course" ? 'No attempted problems in this session match. Try scope "all".' : "No attempted problems match.";
	return problemStatsMarkdown(stats, { scope, ...(category ? { category: category.label } : {}), ...(input.since ? { since: input.since } : {}) });
}

export function problemEditFor(chatId: string, input: ProblemEditInput): string {
	if (input.action === "plan") {
		if (!input.source?.trim() || !input.reference?.trim()) return "plan needs source and reference.";
		if (!isDate(input.date)) return "plan needs date as YYYY-MM-DD.";
		const r = planProblem({
			source: input.source.trim(),
			reference: input.reference.trim(),
			on: input.date,
			chatId,
			...(input.category ? { category: input.category } : {}),
			...(input.branch ? { branch: input.branch } : {}),
			...(input.trackerId ? { trackerId: input.trackerId } : {}),
			...(input.note?.trim() ? { note: input.note.trim() } : {}),
		});
		if (typeof r === "string") return r;
		return `${r.created ? "Planned" : "Rescheduled the existing entry"} "${r.entry.reference}" (${r.entry.source}, category ${r.entry.category}) for ${input.date}.`;
	}
	if (!input.id) return `${input.action} needs the entry id (from problem_log_list).`;
	const entry = problemLog().entries.find((e) => e.id === input.id);
	if (!entry) return `No entry with id ${input.id}. Call problem_log_list for the current ids.`;
	const label = `"${entry.reference}" (${entry.source})`;
	let error: string | null;
	switch (input.action) {
		case "schedule":
			if (!isDate(input.date)) return "schedule needs date as YYYY-MM-DD.";
			error = applyProblemAction({ op: "schedule", id: entry.id, on: input.date });
			return error ?? `${label} will come back on ${input.date}.`;
		case "unschedule":
			error = applyProblemAction({ op: "schedule", id: entry.id, on: null });
			return error ?? `${label} is no longer scheduled for re-solving.`;
		case "auto":
			error = applyProblemAction({ op: "schedule", id: entry.id, on: "auto" });
			if (error) return error;
			return `${label} follows its last outcome again: next ${resolveDate(problemLog().entries.find((e) => e.id === entry.id) ?? entry) ?? "none"}.`;
		case "delete":
			error = applyProblemAction({ op: "delete", id: entry.id });
			return error ?? `Deleted ${label} and its ${entry.attempts.length} attempt${entry.attempts.length === 1 ? "" : "s"}.`;
	}
}

/** "id: title" per plan step, for make_cards' description. */
export function planStepsText(chatId: string): string {
	const chat = stores.chatStore.getChat(chatId);
	return (chat?.tree?.nodes ?? []).map((n) => `${n.id}: ${toSerbianLatin(n.title)}`).join("\n");
}

/** make_cards (fork, 2026-11-16: any deck, or a new named deck — see
 *  server/card-agent.ts). */
export function makeCardsFor(chatId: string, cards: MakeCardInput[], target: { deck?: string; newDeck?: string } = {}): string {
	return makeCardsIn(chatId, { ...target, cards });
}
