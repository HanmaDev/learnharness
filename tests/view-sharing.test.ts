/**
 * Fork perf fix (2026-12-02): unchanged view messages keep their identity
 * across projections, so the transcript re-renders only changed rows.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sameViewData, shareViewMessages } from "../src/core/view-sharing.ts";
import type { LhViewMessage } from "../src/core/view.ts";

const msg = (id: string, text: string, extra: Record<string, unknown> = {}): LhViewMessage => ({
	id,
	role: "assistant",
	parts: [{ type: "text", text }, { type: "tool-problem", state: "output-available", toolCallId: `c_${id}`, input: { statement: text, parts: [{ label: "a" }] }, output: { ok: true, n: 1 }, ...extra }],
});

describe("view structural sharing", () => {
	it("deep-compares JSON-like data, typed arrays included", () => {
		assert.equal(sameViewData({ a: [1, { b: "x" }], c: null }, { a: [1, { b: "x" }], c: null }), true);
		assert.equal(sameViewData({ a: [1, { b: "x" }] }, { a: [1, { b: "y" }] }), false);
		assert.equal(sameViewData({ a: 1 }, { a: 1, b: undefined }), false, "a key more is a change");
		assert.equal(sameViewData([1, 2], { 0: 1, 1: 2 }), false);
		assert.equal(sameViewData(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
		assert.equal(sameViewData(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
		assert.equal(sameViewData(NaN, NaN), true);
	});

	it("reuses unchanged messages by id and keeps changed ones new", () => {
		const prev = [msg("a", "one"), msg("b", "two"), msg("c", "three")];
		const next = [msg("a", "one"), msg("b", "two!"), msg("c", "three"), msg("d", "four")];
		const out = shareViewMessages(prev, next);
		assert.equal(out[0], prev[0], "unchanged → same object");
		assert.equal(out[1], next[1], "changed text → new object");
		assert.equal(out[2], prev[2]);
		assert.equal(out[3], next[3], "a new message stays new");
		assert.notEqual(out, next, "a fresh array (list-level memos still see the change)");
	});

	it("a nested change (a tool output) is a change", () => {
		const prev = [msg("a", "one")];
		const out = shareViewMessages(prev, [msg("a", "one", { output: { ok: true, n: 2 } })]);
		assert.notEqual(out[0], prev[0]);
	});

	it("legacy messages without ids match by position; duplicate ids never share", () => {
		const prev = [msg("", "x"), msg("dup", "1"), msg("dup", "1")];
		const out = shareViewMessages(prev, [msg("", "x"), msg("dup", "1"), msg("dup", "1")]);
		assert.equal(out[0], prev[0]);
		assert.notEqual(out[1], prev[1]);
		assert.notEqual(out[2], prev[2]);
		assert.deepEqual(shareViewMessages([], [msg("a", "x")]).map((m) => m.id), ["a"]);
	});
});
