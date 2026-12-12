/** Fork (2026-12-12): problem_log_stats — counts by area and archive sub-topic. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aloneShare, failedOn, problemStats, problemStatsMarkdown, type ArchiveAreas } from "../src/core/problem-stats.ts";
import type { Outcome, ProblemEntry } from "../src/core/problems.ts";

const at = (d: number, h = 12) => new Date(2026, 11, d, h).toISOString();
let n = 0;
const entry = (attempts: Array<[Outcome, number, string?]>, extra: Partial<ProblemEntry> = {}): ProblemEntry => ({
	id: `p${++n}`,
	category: "takmicenja",
	source: "DMS arhiva",
	reference: `z${n}`,
	attempts: attempts.map(([outcome, day, note], i) => ({ id: `a${n}_${i}`, at: at(day), outcome, ...(note ? { note } : {}) })),
	createdAt: at(1),
	...extra,
});

const ARCHIVE: Record<string, ArchiveAreas> = {
	t1: { area: "Algebra", subtopics: ["Polinomi", "Trigonometrija"] },
	t2: { area: "Teorija brojeva", subtopics: [] },
	t3: { area: "Geometrija", subtopics: ["Trigonometrija"] },
};
const archive = (id: string) => ARCHIVE[id] ?? null;

const entries = (): ProblemEntry[] => [
	// Attempts out of order: the first one is the earliest by time (a hint).
	entry([["clean", 5], ["hint", 1, "pao na: ideja"]], { branch: "Algebra", trackerId: "t1" }),
	entry([["clean", 2]], { branch: "Algebra", trackerId: "t1" }),
	entry([["slow", 2]], { branch: "Algebra", trackerId: "t1" }),
	entry([["read", 3, "Pao na: izvođenje — zaboravio slučaj p=5"]], { branch: "Algebra", trackerId: "t3" }),
	entry([["clean", 3]], { branch: "Algebra" }),
	entry([["clean", 4]], { branch: "Algebra", trackerId: "t9" }),
	entry([["clean", 4]], { branch: "geometrija" }),
	entry([["unsolved", 4, "pao na ideji i zapisu"]], { trackerId: "t2" }),
	entry([["clean", 4]], { branch: "Analiza i trigonometrija" }),
	entry([["hint", 4]]),
	entry([]),
];

describe("problem_log_stats: „pao na“ notes", () => {
	it("reads the kinds right after „pao na“, in any form", () => {
		assert.deepEqual(failedOn("pao na: ideja"), ["idea"]);
		assert.deepEqual(failedOn("Pao na: izvođenje — zaboravio slučaj"), ["derivation"]);
		assert.deepEqual(failedOn("PAO NA: IZVODJENJE"), ["derivation"]);
		assert.deepEqual(failedOn("pao na izvodenju"), ["derivation"]);
		assert.deepEqual(failedOn("pao na zapisu"), ["writeup"]);
		assert.deepEqual(failedOn("pao na ideji i zapisu"), ["idea", "writeup"]);
		assert.deepEqual(failedOn("pao na: zapis/ideja"), ["idea", "writeup"]);
		assert.deepEqual(failedOn("пао на: идеја"), ["idea"], "Cyrillic");
		assert.deepEqual(failedOn("**pao na: zapis** (nije obrazložio)"), ["writeup"]);
		assert.deepEqual(failedOn("pao na: izvođenje, zaboravio zapis"), ["derivation"], "stops at the first other word");
		assert.deepEqual(failedOn("pao na: ideja: smena t=1/x"), ["idea"]);
		assert.deepEqual(failedOn("pao na — ideja"), ["idea"], "punctuation before the first word is skipped");
		assert.deepEqual(failedOn("pao na - zapis"), ["writeup"]);
		assert.deepEqual(failedOn("**Pao na:** izvođenje"), ["derivation"]);
		assert.deepEqual(failedOn("pao na: „ideja“"), ["idea"]);
		assert.deepEqual(failedOn("pao na (zapis)"), ["writeup"]);
		assert.deepEqual(failedOn("pao na: ideja. zapis je bio u redu"), ["idea"], "punctuation after a kind still ends it");
	});

	it("ignores notes that don't start with it", () => {
		assert.deepEqual(failedOn(undefined), []);
		assert.deepEqual(failedOn(""), []);
		assert.deepEqual(failedOn("ideja nije bila jasna; pao na: zapis"), []);
		assert.deepEqual(failedOn("pao na: računu"), []);
		assert.deepEqual(failedOn("paona ideja"), []);
		assert.deepEqual(failedOn("x→-x obrne razlomak"), []);
		assert.deepEqual(failedOn("pao na izvodu funkcije"), [], "„izvod“ is the derivative, not izvođenje");
		assert.deepEqual(failedOn("pao na: izvodi"), []);
	});
});

describe("problem_log_stats: counting", () => {
	it("groups by branch (archive area as fallback) and by sub-topic, from first attempts", () => {
		const s = problemStats(entries(), {}, archive);
		assert.equal(s.unattempted, 1, "the planned entry is not counted");
		assert.deepEqual(
			s.areas.map((g) => [g.label, g.problems]),
			[["Algebra", 6], ["Geometrija", 1], ["Teorija brojeva", 1], ["Analiza i trigonometrija", 1], ["bez oblasti", 1]],
			"app order, then other branches, then bez oblasti; branch case ignored; no branch → the archive's area",
		);
		const alg = s.areas[0]!;
		assert.equal(alg.attempts, 7);
		assert.deepEqual(alg.first, { clean: 3, slow: 1, hint: 1, read: 1, unsolved: 0 }, "the earliest attempt is the first");
		assert.deepEqual(alg.failedOn, { idea: 1, derivation: 1, writeup: 0 });
		assert.equal(aloneShare(alg), "4/6 (67%)");
		assert.equal(s.total.problems, 10);
		assert.equal(s.total.attempts, 11);
		assert.deepEqual(s.total.failedOn, { idea: 2, derivation: 1, writeup: 1 });

		assert.deepEqual(
			s.subtopics.map((g) => [g.label, g.problems]),
			[["Trigonometrija", 4], ["Polinomi", 3], ["bez podoblasti", 6]],
			"a problem counts in each sub-topic; unknown id / none → bez podoblasti, last",
		);
		assert.equal(aloneShare(s.subtopics[0]!), "premalo podataka (4)");
		assert.equal(s.archiveMissing, false);
	});

	it("since keeps problems FIRST attempted on or after the day, with all their attempts", () => {
		const s = problemStats(entries(), { since: "2026-12-02" }, archive);
		assert.equal(s.total.problems, 9, "the problem first tried on the 1st is out, though retried on the 5th");
		assert.equal(problemStats(entries(), { since: "2026-12-04" }, archive).total.problems, 5);
	});

	it("since compares the first attempt's LOCAL day", () => {
		const atLocal = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();
		const early = { ...entry([]), attempts: [{ id: "x1", at: atLocal(2, 0, 30), outcome: "clean" as const }] };
		const late = { ...entry([]), attempts: [{ id: "x2", at: atLocal(1, 23, 30), outcome: "clean" as const }] };
		assert.equal(problemStats([early, late], { since: "2026-12-02" }, archive).total.problems, 1, "00:30 on the 2nd is in, 23:30 on the 1st is out");
		assert.equal(problemStats([early], { since: "2026-12-03" }, archive).total.problems, 0);
	});

	it("without the archive: no sub-topics, no archive areas", () => {
		const s = problemStats(entries(), {}, null);
		assert.equal(s.archiveMissing, true);
		assert.deepEqual(s.subtopics.map((g) => g.label), ["bez podoblasti"]);
		assert.equal(s.areas.find((g) => g.label === "bez oblasti")?.problems, 2);
	});
});

describe("problem_log_stats: Markdown", () => {
	it("renders Serbian tables, ready to show", () => {
		const md = problemStatsMarkdown(problemStats(entries(), {}, archive), { scope: "all" });
		assert.match(md, /^Pregled zadataka — ceo dnevnik · sve kategorije · od početka: 10 zadataka, 11 pokušaja\. \(1 planiran, još nerađen zadatak nije uračunat\.\)$/m);
		assert.match(md, /^### Po oblastima$/m);
		assert.match(md, /^\| Oblast \| Zadataka \| Pokušaja \| Prvi pokušaj \(čisto \/ sporo \/ hint \/ pročitao \/ nerešeno\) \| Sam na prvom \| Pao na, svi pokušaji \(ideja \/ izvođenje \/ zapis\) \|$/m);
		assert.match(md, /^\| Algebra \| 6 \| 7 \| 3 \/ 1 \/ 1 \/ 1 \/ 0 \| 4\/6 \(67%\) \| 1 \/ 1 \/ 0 \|$/m);
		assert.match(md, /^\| Geometrija \| 1 \| 1 \| 1 \/ 0 \/ 0 \/ 0 \/ 0 \| premalo podataka \(1\) \| 0 \/ 0 \/ 0 \|$/m);
		assert.match(md, /^\| \*\*Ukupno\*\* \| 10 \| 11 \| .* \| 6\/10 \(60%\) \| 2 \/ 1 \/ 1 \|$/m);
		assert.match(md, /^### Po podoblastima$/m);
		assert.match(md, /^\| Trigonometrija \| 4 \| 5 \| .* \| premalo podataka \(4\) \|/m);
		assert.match(md, /^\| bez podoblasti \| 6 \|/m);
		assert.match(md, /Zadatak sa više podoblasti broji se u svakoj od njih\./);
		assert.doesNotMatch(md, /Arhiva zadataka nije dostupna/);
		const order = ["| Algebra", "| Geometrija", "| Teorija brojeva", "| Analiza i trigonometrija", "| bez oblasti", "| **Ukupno**", "| Trigonometrija", "| Polinomi", "| bez podoblasti"].map((l) => md.indexOf(l));
		assert.deepEqual([...order].sort((a, b) => a - b), order);
	});

	it("names the filters, Serbian count words, and a missing archive", () => {
		const one = [entry([["clean", 4]], { branch: "Algebra" })];
		const md = problemStatsMarkdown(problemStats(one, { since: "2026-12-01" }, null), { scope: "course", category: "Matematika — takmičenja", since: "2026-12-01" });
		assert.match(md, /^Pregled zadataka — samo ova sesija · kategorija: Matematika — takmičenja · prvi pokušaj od 2026-12-01: 1 zadatak, 1 pokušaj\.$/m);
		assert.doesNotMatch(md, /planiran/);
		assert.match(md, /Arhiva zadataka nije dostupna na ovom računaru, pa su podoblasti nepoznate\./);
		const words = (k: number) => problemStatsMarkdown(problemStats(Array.from({ length: k }, () => entry([["clean", 4]])), {}, null), { scope: "all" }).split("\n")[0];
		assert.match(words(2)!, /: 2 zadatka, 2 pokušaja\./);
		assert.match(words(11)!, /: 11 zadataka, 11 pokušaja\./);
		assert.match(words(21)!, /: 21 zadatak, 21 pokušaj\./);
		assert.match(words(22)!, /: 22 zadatka, 22 pokušaja\./);
		const planned = (k: number) => problemStatsMarkdown(problemStats([entry([["clean", 4]]), ...Array.from({ length: k }, () => entry([]))], {}, null), { scope: "all" }).split("\n")[0];
		assert.match(planned(3)!, /1 pokušaj\. \(3 planirana, još nerađena zadatka nisu uračunata\.\)$/);
		assert.match(planned(8)!, /1 pokušaj\. \(8 planiranih, još nerađenih nije uračunato\.\)$/, "the plan's own wording");
		assert.match(planned(11)!, /\(11 planiranih, još nerađenih nije uračunato\.\)$/);
		assert.match(planned(21)!, /\(21 planiran, još nerađen zadatak nije uračunat\.\)$/);
	});
});
