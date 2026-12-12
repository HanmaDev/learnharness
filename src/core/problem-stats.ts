/**
 * Fork (2026-12-12): `problem_log_stats` — progress counts from the problem
 * log (Zadaci), by area and by archive sub-topic: problems, attempts,
 * first-attempt outcomes, "solved alone at the first try" and where the
 * learner fails („pao na: ideja / izvođenje / zapis“, from attempt notes).
 * docs/fork-plans/problem-log-stats-plan.md. Pure: no runtime deps.
 */
import { BRANCHES, OUTCOMES, type Outcome, type ProblemAttempt, type ProblemEntry } from "./problems.ts";
import { toSerbianLatin } from "./serbian-latin.ts";

export const FAIL_KINDS = ["idea", "derivation", "writeup"] as const;
export type FailKind = (typeof FAIL_KINDS)[number];

/** Groups with fewer problems show „premalo podataka (n)“, not a share. */
export const STATS_MIN_PROBLEMS = 5;
export const NO_AREA = "bez oblasti";
export const NO_SUBTOPIC = "bez podoblasti";

const fold = (s: string) =>
	toSerbianLatin(s)
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/đ/g, "dj");

// „izvođenje“ in any form, with or without the đ — not „izvod“ (derivative).
const failKind = (word: string): FailKind | null =>
	word.startsWith("idej") ? "idea" : /^izvod(j|en)/.test(word) ? "derivation" : word.startsWith("zapis") ? "writeup" : null;

/**
 * Where an attempt failed, from its note: „pao na: ideja“, „pao na
 * izvođenju“, „pao na: ideja i zapis“ … The words right after „pao na“ are
 * read up to the first one that is neither a kind nor a connector, so
 * „pao na: izvođenje, zaboravio zapis“ is izvođenje only.
 */
export function failedOn(note: string | undefined): FailKind[] {
	if (!note) return [];
	const s = fold(note).replace(/^[^\p{L}]+/u, "");
	const head = /^pao\s+na(?![\p{L}])\s*:?/u.exec(s);
	if (!head) return [];
	// Punctuation before the first word is skipped („pao na — ideja“, „**Pao na:** ideja“).
	let rest = s.slice(head[0].length).replace(/^[^\p{L}]+/u, "");
	const kinds = new Set<FailKind>();
	for (;;) {
		const t = /^[\s,/+&]*(\p{L}+)/u.exec(rest);
		if (!t) break;
		const kind = failKind(t[1]!);
		if (kind) kinds.add(kind);
		else if (t[1] !== "i") break;
		rest = rest.slice(t[0].length);
	}
	return FAIL_KINDS.filter((k) => kinds.has(k));
}

/** What the archive knows about a problem (by its trackerId). */
export interface ArchiveAreas {
	/** The main area (oblasti[0]). */
	area: string | null;
	/** Sub-topics, without main-area names. */
	subtopics: string[];
}

export interface StatsGroup {
	label: string;
	/** Distinct problems (entries with at least one attempt). */
	problems: number;
	attempts: number;
	/** First-attempt outcomes. */
	first: Record<Outcome, number>;
	/** „pao na …“ over every attempt's note. */
	failedOn: Record<FailKind, number>;
}

export interface ProblemStats {
	areas: StatsGroup[];
	total: StatsGroup;
	subtopics: StatsGroup[];
	/** Planned entries never attempted (not counted). */
	unattempted: number;
	/** No archive on this computer: sub-topics are unknown. */
	archiveMissing: boolean;
}

export interface ProblemStatsOptions {
	/** YYYY-MM-DD: only problems whose first attempt is on or after this local day. */
	since?: string;
}

const localDay = (iso: string) => {
	const d = new Date(Date.parse(iso));
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const firstAttempt = (e: ProblemEntry): ProblemAttempt | null => e.attempts.reduce<ProblemAttempt | null>((m, a) => (!m || a.at < m.at ? a : m), null);

const emptyGroup = (label: string): StatsGroup => ({
	label,
	problems: 0,
	attempts: 0,
	first: { clean: 0, slow: 0, hint: 0, read: 0, unsolved: 0 },
	failedOn: { idea: 0, derivation: 0, writeup: 0 },
});

const CANON = new Map<string, string>(BRANCHES.map((b) => [b.toLowerCase(), b]));
const canonArea = (a: string) => CANON.get(a.toLowerCase()) ?? a;

/**
 * Count the entries by area (the entry's branch; else the archive's main
 * area; else „bez oblasti“) and by archive sub-topic (a problem counts in
 * each of its sub-topics; none known → „bez podoblasti“). `archive` is null
 * when the archive isn't on this computer.
 */
export function problemStats(entries: readonly ProblemEntry[], opts: ProblemStatsOptions, archive: ((trackerId: string) => ArchiveAreas | null) | null): ProblemStats {
	const areas = new Map<string, StatsGroup>();
	const subtopics = new Map<string, StatsGroup>();
	const total = emptyGroup("Ukupno");
	let unattempted = 0;
	const add = (map: Map<string, StatsGroup>, label: string, e: ProblemEntry, first: Outcome, fails: FailKind[]) => {
		const g = map.get(label) ?? emptyGroup(label);
		map.set(label, g);
		count(g, e, first, fails);
	};
	const count = (g: StatsGroup, e: ProblemEntry, first: Outcome, fails: FailKind[]) => {
		g.problems++;
		g.attempts += e.attempts.length;
		g.first[first]++;
		for (const k of fails) g.failedOn[k]++;
	};
	for (const e of entries) {
		const first = firstAttempt(e);
		if (!first) {
			unattempted++;
			continue;
		}
		if (opts.since && localDay(first.at) < opts.since) continue;
		const known = e.trackerId && archive ? archive(e.trackerId) : null;
		const branch = e.branch?.trim();
		const area = branch ? canonArea(branch) : known?.area ? canonArea(known.area) : NO_AREA;
		const fails = e.attempts.flatMap((a) => failedOn(a.note));
		count(total, e, first.outcome, fails);
		add(areas, area, e, first.outcome, fails);
		const subs = [...new Set(known?.subtopics ?? [])];
		for (const s of subs.length ? subs : [NO_SUBTOPIC]) add(subtopics, s, e, first.outcome, fails);
	}
	const branchOrder = (l: string) => {
		const i = (BRANCHES as readonly string[]).indexOf(l);
		return i >= 0 ? i : l === NO_AREA ? BRANCHES.length + 1 : BRANCHES.length;
	};
	return {
		areas: [...areas.values()].sort((a, b) => branchOrder(a.label) - branchOrder(b.label) || a.label.localeCompare(b.label)),
		total,
		subtopics: [...subtopics.values()].sort(
			(a, b) => Number(a.label === NO_SUBTOPIC) - Number(b.label === NO_SUBTOPIC) || b.problems - a.problems || a.label.localeCompare(b.label),
		),
		unattempted,
		archiveMissing: archive === null,
	};
}

/** Serbian count words: 1 zadatak, 2 zadatka, 5 zadataka. */
const plural = (n: number, one: string, few: string, many: string) => {
	const d = n % 10;
	const h = n % 100;
	return `${n} ${d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many}`;
};

/** The plan's note on planned, never-attempted problems (learner, 2026-12-12:
 *  at the end of the header line), with the count words of the number. */
const plannedNote = (n: number) => {
	const d = n % 10;
	const h = n % 100;
	if (d === 1 && h !== 11) return `(${n} planiran, još nerađen zadatak nije uračunat.)`;
	if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return `(${n} planirana, još nerađena zadatka nisu uračunata.)`;
	return `(${n} planiranih, još nerađenih nije uračunato.)`;
};

/** „98/105 (93%)“, or „premalo podataka (4)“ under STATS_MIN_PROBLEMS. */
export function aloneShare(g: StatsGroup): string {
	if (g.problems < STATS_MIN_PROBLEMS) return `premalo podataka (${g.problems})`;
	const alone = g.first.clean + g.first.slow;
	return `${alone}/${g.problems} (${Math.round((100 * alone) / g.problems)}%)`;
}

const COLUMNS =
	"| Zadataka | Pokušaja | Prvi pokušaj (čisto / sporo / hint / pročitao / nerešeno) | Sam na prvom | Pao na, svi pokušaji (ideja / izvođenje / zapis) |";

const row = (label: string, g: StatsGroup) =>
	`| ${label} | ${g.problems} | ${g.attempts} | ${OUTCOMES.map((o) => g.first[o]).join(" / ")} | ${aloneShare(g)} | ${FAIL_KINDS.map((k) => g.failedOn[k]).join(" / ")} |`;

export interface ProblemStatsHeader {
	scope: "all" | "course";
	/** The category's label, when filtered by one. */
	category?: string;
	since?: string;
}

/** The result as Markdown with Serbian Latin labels, ready to show. */
export function problemStatsMarkdown(s: ProblemStats, h: ProblemStatsHeader): string {
	const filters = [
		h.scope === "course" ? "samo ova sesija" : "ceo dnevnik",
		h.category ? `kategorija: ${h.category}` : "sve kategorije",
		h.since ? `prvi pokušaj od ${h.since}` : "od početka",
	].join(" · ");
	const header = `Pregled zadataka — ${filters}: ${plural(s.total.problems, "zadatak", "zadatka", "zadataka")}, ${plural(s.total.attempts, "pokušaj", "pokušaja", "pokušaja")}.`;
	const lines = [s.unattempted ? `${header} ${plannedNote(s.unattempted)}` : header];
	lines.push(
		"",
		"### Po oblastima",
		`| Oblast ${COLUMNS}`,
		"|---|---|---|---|---|---|",
		...s.areas.map((g) => row(g.label, g)),
		row("**Ukupno**", s.total),
		"",
		"### Po podoblastima",
		`| Podoblast ${COLUMNS}`,
		"|---|---|---|---|---|---|",
		...s.subtopics.map((g) => row(g.label, g)),
		"",
		"Zadatak sa više podoblasti broji se u svakoj od njih.",
	);
	if (s.archiveMissing) lines.push("Arhiva zadataka nije dostupna na ovom računaru, pa su podoblasti nepoznate.");
	return lines.join("\n");
}
