/**
 * Fork perf fix (2026-12-02): structural sharing for the projected view.
 *
 * projectView rebuilds every view message on each session change (a streamed
 * chunk, a sync, a status flip), so the transcript could never tell which
 * messages actually changed and re-rendered all of them — ~0.25 s per change
 * in a 2,000-message practice session. Here each new view message that is
 * deeply equal to the previous snapshot's message with the same id reuses
 * the previous OBJECT, so row-level caches can key on identity.
 *
 * Pure; view data is JSON-like (strings, numbers, booleans, null, arrays,
 * plain objects, typed arrays). Shared strings make the walk cheap.
 */
import type { LhViewMessage } from "./view.ts";

/** Deep equality for JSON-like view data. */
export function sameViewData(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a)) {
		if (!Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (!sameViewData(a[i], b[i])) return false;
		return true;
	}
	if (Array.isArray(b)) return false;
	if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
		if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.byteLength !== b.byteLength || a.constructor !== b.constructor) return false;
		const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
		const y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
		for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
		return true;
	}
	if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
	const ka = Object.keys(a);
	const kb = Object.keys(b);
	if (ka.length !== kb.length) return false;
	for (const k of ka) {
		if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
		if (!sameViewData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
	}
	return true;
}

/** The next view, reusing every previous message object whose content is
 *  unchanged (matched by id; by position when a legacy message has no id). */
export function shareViewMessages(prev: readonly LhViewMessage[], next: LhViewMessage[]): LhViewMessage[] {
	if (prev.length === 0) return next;
	const byId = new Map<string, LhViewMessage>();
	const duplicate = new Set<string>();
	for (const m of prev) {
		if (!m.id) continue;
		if (byId.has(m.id)) duplicate.add(m.id);
		byId.set(m.id, m);
	}
	return next.map((m, i) => {
		const old = m.id && !duplicate.has(m.id) ? byId.get(m.id) : !m.id ? prev[i] : undefined;
		return old && old !== m && sameViewData(old, m) ? old : m;
	});
}
