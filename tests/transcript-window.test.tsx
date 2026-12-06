/**
 * Fork perf (2026-12-06, learner decision "only what's near the screen"): the
 * transcript window's bookkeeping (what is drawn, what keeps a row drawn, Find's
 * row matching) without a browser; the observers are exercised in the app.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TranscriptRow, TranscriptWindow, estimateRowHeight, foldFindText, rowFindText } from "../components/transcript-window.tsx";

const g = globalThis as unknown as { requestAnimationFrame?: (cb: () => void) => unknown; cancelAnimationFrame?: (id: unknown) => void };
g.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
g.cancelAnimationFrame ??= (id) => clearTimeout(id as ReturnType<typeof setTimeout>);

describe("TranscriptWindow bookkeeping", () => {
	it("starts with the given rows drawn; the rest wait for an estimate", () => {
		const win = new TranscriptWindow("c", ["r3", "r4"]);
		assert.equal(win.isDrawn("r4"), true);
		assert.equal(win.isDrawn("r1"), false);
		assert.equal(win.snapshot("r4"), -1);
		assert.equal(win.serverSnapshot("r4"), -1);
		assert.ok(win.snapshot("r1") < -1, "unknown height: the row's estimate");
	});

	it("a pin draws a row until its last reason is lifted, notifying its row", () => {
		const win = new TranscriptWindow("c", []);
		let calls = 0;
		const off = win.subscribe("r1", () => calls++);
		win.pin("r1", "touched");
		win.pin("r1", "find");
		assert.equal(win.isDrawn("r1"), true);
		assert.equal(calls, 1);
		win.unpin("r1", "find");
		assert.equal(win.isDrawn("r1"), true, "still touched");
		win.unpin("r1", "touched");
		assert.equal(win.isDrawn("r1"), false);
		assert.equal(calls, 2);
		off();
	});

	it("a row that drew nothing is remembered as 0 high", () => {
		const win = new TranscriptWindow("c", []);
		win.drewNothing("r1");
		assert.equal(win.snapshot("r1"), 0);
	});

	it("Find draws exactly its rows, a few per frame, and a newer query releases the old ones", async () => {
		const win = new TranscriptWindow("c", []);
		const ids = Array.from({ length: 60 }, (_, i) => `r${i}`);
		const first = win.findRows(ids);
		assert.equal(win.isDrawn("r0"), false, "nothing is drawn synchronously");
		await first;
		assert.ok(ids.every((id) => win.isDrawn(id)));
		await win.findRows(["r5"]);
		assert.equal(win.isDrawn("r5"), true);
		assert.equal(win.isDrawn("r6"), false);
		await win.findRows([]);
		assert.equal(win.isDrawn("r5"), false);
	});

	it("a row that appears near the end (a new reply, an id swapped when the turn settles) is drawn at once; vanished ids are forgotten", () => {
		const ids = Array.from({ length: 50 }, (_, i) => `r${i}`);
		const win = new TranscriptWindow("c", ids.slice(-40));
		win.setOrder(ids);
		win.drewNothing("r48");
		const settled = [...ids.slice(0, 48), "srv48", "srv49", "r_new"];
		win.setOrder(settled);
		assert.equal(win.isDrawn("srv48"), true);
		assert.equal(win.isDrawn("r_new"), true);
		assert.equal(win.isDrawn("r48"), false, "the old id is gone");
		assert.ok(win.snapshot("r48") < -1, "and so is its remembered height");
		const older = ["old_new", ...settled];
		win.setOrder(older);
		assert.equal(win.isDrawn("old_new"), false, "a row appearing far from the end waits to come near");
	});

	it("keeps saved heights for the 20 most recent chats only", () => {
		const store = new Map<string, string>();
		const g2 = globalThis as unknown as { window?: unknown };
		const saved = g2.window;
		g2.window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } };
		try {
			for (let i = 0; i < 25; i++) {
				const win = new TranscriptWindow(`chat${i}`, []);
				win.setOrder(["a"]);
				win.drewNothing("a");
				(win as unknown as { save(): void }).save();
			}
			const keys = [...store.keys()].filter((k) => k.startsWith("lh.rowHeights.v1.chat"));
			assert.equal(keys.length, 20);
			assert.ok(!store.has("lh.rowHeights.v1.chat0"));
			assert.ok(store.has("lh.rowHeights.v1.chat24"));
			assert.deepEqual(JSON.parse(store.get("lh.rowHeights.v1:index")!).slice(0, 2), ["chat24", "chat23"]);
		} finally { g2.window = saved; }
	});

	it("a superseded Find resolves at once and leaves the newer set", async () => {
		const win = new TranscriptWindow("c", []);
		const ids = Array.from({ length: 100 }, (_, i) => `r${i}`);
		const old = win.findRows(ids);
		const next = win.findRows(["r1", "r99"]);
		await old;
		await next;
		assert.deepEqual(ids.filter((id) => win.isDrawn(id)), ["r1", "r99"]);
	});
});

describe("TranscriptRow markup", () => {
	it("draws the newest rows on the server and leaves an estimated block for the rest", () => {
		const win = new TranscriptWindow("c", ["new"]);
		const drawn = renderToStaticMarkup(<TranscriptRow win={win} id="new" estimate={120} pinned={false}><p>hello</p></TranscriptRow>);
		assert.match(drawn, /data-transcript-row="new"/);
		assert.match(drawn, /<p>hello<\/p>/);
		const old = renderToStaticMarkup(<TranscriptRow win={win} id="old" estimate={120} pinned={false}><p>hello</p></TranscriptRow>);
		assert.doesNotMatch(old, /hello/);
		assert.match(old, /data-row-placeholder="" style="height:120px"/);
		const live = renderToStaticMarkup(<TranscriptRow win={win} id="old" estimate={120} pinned={true}><p>live</p></TranscriptRow>);
		assert.match(live, /<p>live<\/p>/, "live rows are always drawn");
	});
});

describe("Find's row matching (from the row's data)", () => {
	it("folds case, Markdown, links and TeX so rendered text still matches", () => {
		assert.equal(foldFindText("**Školsko** 2009, $x^2$ i \\frac{a}{b}"), "školsko2009,x2iab");
		const row = rowFindText([{ type: "text", text: "Neka je **ABC** trougao; vidi [teoremu](https://x.org/t) sada, $\\alpha \\le \\pi$ i $a + b$" }]);
		for (const shown of ["neka je ABC", "teoremu sada", "α≤π", "a+b"]) assert.ok(row.includes(foldFindText(shown)), shown);
		assert.equal(foldFindText("\\constructor\\tostring"), "", "unknown commands drop, never prototype keys");
	});

	it("reads the text data parts keep under `data` (thinking cards, plans, steers)", () => {
		assert.ok(rowFindText([{ type: "data-practice-thinking", data: { text: "Moja ideja je Pitagora" } }]).includes(foldFindText("ideja je pitagora")));
	});

	it("reads prose and tool inputs/outputs, never ids or image bytes", () => {
		const text = rowFindText([
			{ type: "text", id: "part-secret", text: "Prvi deo" },
			{ type: "tool-problem", toolCallId: "call_hidden", input: { statement: "Dokazati nejednakost" }, output: { note: "Rešeno" } },
			{ type: "image", data: "QUJDREVG", url: "data:image/png;base64,QUJD" },
		]);
		assert.match(text, /prvideo/);
		assert.match(text, /dokazatinejednakost/);
		assert.match(text, /rešeno/);
		assert.doesNotMatch(text, /secret|hidden|qujd/);
	});

	it("estimates stay within bounds", () => {
		assert.equal(estimateRowHeight([], "assistant"), 24);
		assert.equal(estimateRowHeight([{ type: "text", text: "x".repeat(1_000_000) }], "assistant"), 4000);
		assert.ok(estimateRowHeight([{ type: "tool-problem" }], "assistant") > estimateRowHeight([{ type: "tool-read" }], "assistant"));
	});
});
