"use client";

/**
 * Fork perf (2026-12-06, learner decision "only what's near the screen"): transcript
 * windowing for long sessions. Every message row keeps its place as a wrapper; only
 * rows near the screen draw their content, the rest are empty blocks of the row's
 * last measured height (or an estimate). Rows are drawn as they come within a screen
 * of the viewport and dropped once they are more than three screens away.
 *
 * Rows stay drawn while something needs them: the streaming/live rows (the caller's
 * `pinned`), rows the learner touched (clicked or focused inside), rows holding the
 * current text selection, Find matches while Find is open, and a jump target.
 *
 * Drawn rows have their real height (globals.css turns the older rows'
 * `content-visibility` off inside windowed rows); measured heights are remembered per
 * session in localStorage, so the scrollbar is right from the next open on. A row
 * that draws nothing is remembered as 0 and stays drawn (drawing nothing is free).
 */
import { memo, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

type PinReason = "touched" | "selection" | "find" | "jump";
type BatchReason = "find" | "selection";

const NEAR_MARGIN = "100% 0px"; // draw within one screen above/below
const FAR_MARGIN = "300% 0px"; // drop beyond three screens
const STORAGE_PREFIX = "lh.rowHeights.v1.";
/** Chats whose row heights are kept (most recently saved first); older ones are removed. */
const STORAGE_INDEX = "lh.rowHeights.v1:index";
const MAX_STORED_CHATS = 20;
const MAX_STORED_ROWS = 4000;
const DRAWN = -1;
const UNKNOWN = -2;
/** A row that appears this close to the end (a new reply, or a row whose id changed
 *  when the turn settled) is drawn from its first paint. */
const NEW_TAIL_ROWS = 8;
/** Rows drawn per frame: Find keeps typing responsive; a selection (select all
 *  before a copy) wants the whole transcript on the page soon. */
const DRAW_PER_FRAME: Readonly<Record<BatchReason, number>> = { find: 24, selection: 200 };
const RELEASE_PER_FRAME = 120;


export class TranscriptWindow {
	private readonly drawn: Set<string>;
	private readonly initial: ReadonlySet<string>;
	private readonly pins = new Map<string, Set<PinReason>>();
	private readonly listeners = new Map<string, Set<() => void>>();
	private readonly elements = new Map<string, HTMLElement>();
	private readonly ids = new WeakMap<Element, string>();
	private readonly near = new Set<string>();
	private readonly far = new Set<string>();
	private readonly heights = new Map<string, number>();
	private order: readonly string[] = [];
	private nearObserver?: IntersectionObserver;
	private farObserver?: IntersectionObserver;
	private resizeObserver?: ResizeObserver;
	private readonly jobs = new Map<BatchReason, { frame: number; resolve: () => void }>();
	private root: HTMLElement | null = null;
	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private loaded = false;

	constructor(private readonly chatId: string, initiallyDrawn: Iterable<string>) {
		this.initial = new Set(initiallyDrawn);
		this.drawn = new Set(this.initial);
	}

	/** The rows in transcript order. Called while rendering, before the rows read
	 *  their snapshots (idempotent): a row that appears near the end is drawn from its
	 *  first paint, and ids that left the transcript are forgotten. */
	setOrder(ids: readonly string[]): void {
		if (ids === this.order) return;
		if (this.order.length) {
			const known = new Set(this.order);
			for (let i = Math.max(0, ids.length - NEW_TAIL_ROWS); i < ids.length; i++) if (!known.has(ids[i]!)) this.drawn.add(ids[i]!);
			const now = new Set(ids);
			for (const id of known) if (!now.has(id)) this.forget(id);
		}
		this.order = ids;
	}

	private forget(id: string): void {
		this.drawn.delete(id);
		this.near.delete(id);
		this.far.delete(id);
		this.pins.delete(id);
		if (this.heights.delete(id)) this.scheduleSave();
	}

	/** DRAWN, or the placeholder height (UNKNOWN: the caller's estimate). */
	snapshot(id: string): number {
		return this.drawn.has(id) || this.pins.has(id) ? DRAWN : (this.heights.get(id) ?? UNKNOWN);
	}
	serverSnapshot(id: string): number { return this.initial.has(id) ? DRAWN : UNKNOWN; }

	subscribe(id: string, fn: () => void): () => void {
		let set = this.listeners.get(id);
		if (!set) this.listeners.set(id, (set = new Set()));
		set.add(fn);
		return () => { set!.delete(fn); if (!set!.size) this.listeners.delete(id); };
	}

	private notify(id: string): void { for (const fn of this.listeners.get(id) ?? []) fn(); }

	private setDrawn(id: string, drawn: boolean): void {
		if (drawn === this.drawn.has(id)) return;
		// The ResizeObserver keeps drawn rows' heights current, so undrawing measures
		// nothing (a measurement here would force a layout per row while scrolling).
		if (drawn) this.drawn.add(id);
		else this.drawn.delete(id);
		this.notify(id);
	}

	pin(id: string, reason: PinReason): void {
		let set = this.pins.get(id);
		if (set?.has(reason)) return;
		const wasPinned = !!set;
		if (!set) this.pins.set(id, (set = new Set()));
		set.add(reason);
		if (!wasPinned && !this.drawn.has(id)) this.notify(id);
	}

	unpin(id: string, reason: PinReason): void {
		const set = this.pins.get(id);
		if (!set?.delete(reason)) return;
		if (set.size) return;
		this.pins.delete(id);
		// Unpinned and far away (or never observed near): drop it.
		if (this.drawn.has(id) && this.root && !this.far.has(id)) this.setDrawn(id, false);
		else if (!this.drawn.has(id)) this.notify(id);
	}

	unpinAll(reason: PinReason): void {
		for (const [id, set] of [...this.pins]) if (set.has(reason)) this.unpin(id, reason);
	}

	isDrawn(id: string): boolean { return this.drawn.has(id) || this.pins.has(id); }

	register(id: string, el: HTMLElement): void {
		this.elements.set(id, el);
		this.ids.set(el, id);
		this.nearObserver?.observe(el);
		this.farObserver?.observe(el);
		this.resizeObserver?.observe(el);
	}

	unregister(id: string, el: HTMLElement): void {
		if (this.elements.get(id) === el) this.elements.delete(id);
		this.nearObserver?.unobserve(el);
		this.farObserver?.unobserve(el);
		this.resizeObserver?.unobserve(el);
	}

	/** A drawn row rendered nothing: remember 0 (it is hidden, so no observer reports it). */
	drewNothing(id: string): void { this.recordHeight(id, 0); }

	/** Start windowing inside the transcript's scroll element (client only). */
	attach(root: HTMLElement | null): () => void {
		this.detach();
		this.root = root;
		if (!root || typeof IntersectionObserver === "undefined") return () => {};
		this.load();
		const idOf = (entry: { target: Element }) => this.ids.get(entry.target);
		this.nearObserver = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				const id = idOf(entry);
				if (id === undefined) continue;
				if (entry.isIntersecting) { this.near.add(id); this.setDrawn(id, true); } else this.near.delete(id);
			}
		}, { root, rootMargin: NEAR_MARGIN });
		this.farObserver = new IntersectionObserver((entries) => {
			for (const entry of entries) {
				const id = idOf(entry);
				if (id === undefined) continue;
				if (entry.isIntersecting) { this.far.add(id); continue; }
				this.far.delete(id);
				// A row that draws nothing is hidden, so it is never "near": keep it drawn,
				// or it would flip between an empty block and nothing forever.
				const el = this.elements.get(id);
				if (!this.pins.has(id) && !(el && this.drawn.has(id) && !el.firstChild)) this.setDrawn(id, false);
			}
		}, { root, rootMargin: FAR_MARGIN });
		this.resizeObserver = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver((entries) => {
			for (const entry of entries) {
				const id = this.ids.get(entry.target);
				if (id !== undefined && this.isDrawn(id) && !isPlaceholder(entry.target)) this.recordHeight(id, entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
			}
		});
		for (const [id, el] of this.elements) this.register(id, el);
		const onSelection = () => this.pinSelection();
		document.addEventListener("selectionchange", onSelection);
		const onHide = () => this.save();
		window.addEventListener("pagehide", onHide);
		return () => {
			document.removeEventListener("selectionchange", onSelection);
			window.removeEventListener("pagehide", onHide);
			this.save();
			this.detach();
		};
	}

	private detach(): void {
		for (const observer of [this.nearObserver, this.farObserver, this.resizeObserver]) observer?.disconnect();
		this.nearObserver = this.farObserver = undefined;
		this.resizeObserver = undefined;
		for (const reason of [...this.jobs.keys()]) this.cancelJob(reason);
		this.root = null;
	}

	private recordHeight(id: string, height: number): void {
		const h = Math.round(height);
		if (!(h >= 0) || this.heights.get(id) === h) return;
		this.heights.set(id, h);
		this.scheduleSave();
	}

	private scheduleSave(): void {
		if (this.saveTimer === null && typeof window !== "undefined") this.saveTimer = setTimeout(() => { this.saveTimer = null; this.save(); }, 2000);
	}

	private load(): void {
		if (this.loaded) return;
		this.loaded = true;
		try {
			const stored = JSON.parse(window.localStorage.getItem(STORAGE_PREFIX + this.chatId) ?? "null") as Record<string, number> | null;
			if (!stored) return;
			for (const [id, h] of Object.entries(stored)) if (typeof h === "number" && !this.heights.has(id)) {
				this.heights.set(id, h);
				if (!this.isDrawn(id)) this.notify(id);
			}
		} catch { /* no stored heights: estimates */ }
	}

	private save(): void {
		if (this.saveTimer !== null) { clearTimeout(this.saveTimer); this.saveTimer = null; }
		if (typeof window === "undefined" || !this.heights.size) return;
		try {
			const present = new Set(this.order);
			const entries = [...this.heights].filter(([id]) => !present.size || present.has(id)).slice(-MAX_STORED_ROWS);
			const storage = window.localStorage;
			storage.setItem(STORAGE_PREFIX + this.chatId, JSON.stringify(Object.fromEntries(entries)));
			// Keep the most recently used chats only (deleted chats age out).
			let chats: unknown = JSON.parse(storage.getItem(STORAGE_INDEX) ?? "[]");
			if (!Array.isArray(chats)) chats = [];
			const list = [this.chatId, ...(chats as unknown[]).filter((id): id is string => typeof id === "string" && id !== this.chatId)];
			for (const old of list.slice(MAX_STORED_CHATS)) storage.removeItem(STORAGE_PREFIX + old);
			storage.setItem(STORAGE_INDEX, JSON.stringify(list.slice(0, MAX_STORED_CHATS)));
		} catch { /* storage full or off: estimates next time */ }
	}

	/** Keep every row the selection covers drawn while it exists (copy gets them all). */
	private pinSelection(): void {
		const selection = document.getSelection();
		const rowOf = (node: Node | null | undefined) => {
			const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest("[data-transcript-row]");
			return el ? this.ids.get(el) : undefined;
		};
		let ids: readonly string[] = [];
		if (selection && !selection.isCollapsed && selection.rangeCount) {
			const a = rowOf(selection.anchorNode), b = rowOf(selection.focusNode);
			const i = a === undefined ? -1 : this.order.indexOf(a), j = b === undefined ? -1 : this.order.indexOf(b);
			if (i >= 0 && j >= 0) ids = this.order.slice(Math.min(i, j), Math.max(i, j) + 1);
			else {
				// An end outside the rows (select all, a drag from the margin): the rows it covers.
				const range = selection.getRangeAt(0);
				let first = -1, last = -1;
				this.order.forEach((id, k) => {
					const el = this.elements.get(id);
					if (el && range.intersectsNode(el)) { if (first < 0) first = k; last = k; }
				});
				if (first >= 0) ids = this.order.slice(first, last + 1);
			}
		}
		void this.pinExactly("selection", ids);
	}

	/** Keep exactly these rows (transcript order) drawn for Find while it is open. */
	findRows(ids: readonly string[]): Promise<void> { return this.pinExactly("find", ids); }

	/** Pin exactly these rows for `reason`, a few per frame, so typing stays
	 *  responsive. Resolves once they are on the page; a newer call for the same
	 *  reason supersedes (and resolves) an unfinished one. */
	private pinExactly(reason: BatchReason, ids: readonly string[]): Promise<void> {
		this.cancelJob(reason);
		const keep = new Set(ids);
		const toDraw = ids.filter((id) => !this.pins.get(id)?.has(reason));
		const toRelease = [...this.pins].filter(([id, set]) => set.has(reason) && !keep.has(id)).map(([id]) => id);
		if (!toDraw.length && !toRelease.length) return Promise.resolve();
		return new Promise((resolve) => {
			let d = 0, r = 0;
			const step = () => {
				if (d >= toDraw.length && r >= toRelease.length) {
					// Drawn in the previous frame's commit: the rows are on the page now.
					this.jobs.delete(reason);
					resolve();
					return;
				}
				for (let n = 0; n < DRAW_PER_FRAME[reason] && d < toDraw.length; d++) {
					if (!this.isDrawn(toDraw[d]!)) n++;
					this.pin(toDraw[d]!, reason);
				}
				for (let n = 0; n < RELEASE_PER_FRAME && r < toRelease.length; n++, r++) this.unpin(toRelease[r]!, reason);
				this.jobs.set(reason, { frame: requestAnimationFrame(step), resolve });
			};
			this.jobs.set(reason, { frame: requestAnimationFrame(step), resolve });
		});
	}

	private cancelJob(reason: BatchReason): void {
		const job = this.jobs.get(reason);
		if (!job) return;
		cancelAnimationFrame(job.frame);
		job.resolve();
		this.jobs.delete(reason);
	}

	/** Draw one row for a jump; the pin lifts after a few seconds (it is on screen by then). */
	reveal(id: string): void {
		this.pin(id, "jump");
		setTimeout(() => this.unpin(id, "jump"), 5000);
	}
}

/** One transcript row: its content when drawn, otherwise an empty block of its height. */
export const TranscriptRow = memo(function TranscriptRow({ win, id, estimate, pinned, children }: {
	win: TranscriptWindow;
	id: string;
	/** Placeholder height until the row has been measured once. */
	estimate: number;
	/** Live rows (streaming, waiting on input) are always drawn. */
	pinned: boolean;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDivElement | null>(null);
	const snap = useSyncExternalStore(
		(fn) => win.subscribe(id, fn),
		() => win.snapshot(id),
		() => win.serverSnapshot(id),
	);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		win.register(id, el);
		return () => win.unregister(id, el);
	}, [win, id]);
	const drawn = pinned || snap === DRAWN;
	const height = snap >= 0 ? snap : estimate;
	useLayoutEffect(() => {
		if (drawn && ref.current && !ref.current.firstChild) win.drewNothing(id);
	});
	return (
		<div
			ref={ref}
			data-transcript-row={id}
			// The rows were flex items of the gap-4 column; a wrapper keeps that spacing
			// inside (dividers + message) and hides itself when a row draws nothing. A
			// row known to draw nothing keeps a 0-high block (so it can still come near)
			// that cancels the column's gap.
			className="flex flex-col gap-4 empty:hidden"
			style={!drawn && height === 0 ? { marginTop: "calc(var(--spacing) * -4)" } : undefined}
			onPointerDownCapture={() => win.pin(id, "touched")}
			onFocusCapture={() => win.pin(id, "touched")}
		>
			{drawn ? children : <div aria-hidden="true" data-row-placeholder="" style={{ height }} />}
		</div>
	);
});

function isPlaceholder(el: Element): boolean {
	return el.firstElementChild?.hasAttribute("data-row-placeholder") === true;
}

/** TeX commands whose rendered glyph someone may type into Find. */
const TEX_GLYPHS: Readonly<Record<string, string>> = {
	alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ",
	lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
	le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", cdot: "⋅", times: "×", div: "÷", pm: "±", mp: "∓",
	infty: "∞", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩", setminus: "∖", emptyset: "∅", forall: "∀", exists: "∃",
	to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", implies: "⟹", iff: "⟺", circ: "∘", angle: "∠", triangle: "△",
	perp: "⊥", parallel: "∥", ldots: "…", dots: "…", cdots: "⋯", sim: "∼", cong: "≅", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫",
};

/** Find's folding, for matching rows from their data: lowercase, Markdown links
 *  read as their text, TeX commands as their glyph (others dropped), markup and
 *  ALL whitespace dropped (rendered math has no spaces). Over-inclusive on purpose:
 *  a row that only seems to match is drawn for nothing; a missed row would hide a
 *  match. */
export function foldFindText(text: string): string {
	return text.toLowerCase()
		.replace(/\[([^\]]*)\]\([^)\s]*\)/g, "$1")
		.replace(/\\([a-z]+)/g, (_, name: string) => (Object.hasOwn(TEX_GLYPHS, name) ? TEX_GLYPHS[name]! : ""))
		.replace(/[*_`#>[\](){}$^~|\\]/g, "")
		.replace(/\s+/g, "");
}

/** All the text a row's data holds (prose, TeX source, tool inputs and outputs), folded. */
export function rowFindText(parts: readonly unknown[]): string {
	const out: string[] = [];
	const visit = (value: unknown, depth: number): void => {
		if (typeof value === "string") { if (!value.startsWith("data:")) out.push(value); return; }
		if (!value || typeof value !== "object" || depth > 8) return;
		if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
		for (const [key, item] of Object.entries(value)) {
			// Ids are never shown; a string `data` is image bytes (data parts keep their text in an object).
			if (key === "id" || key === "toolCallId" || (key === "data" && typeof item === "string")) continue;
			visit(item, depth + 1);
		}
	};
	visit(parts, 0);
	return foldFindText(out.join("\n"));
}

/** A rough height for a row never measured on this computer (px). */
export function estimateRowHeight(parts: readonly { type: string; text?: string }[], role: string): number {
	let h = role === "user" ? 32 : 8;
	for (const part of parts) {
		if (part.type === "text") h += 24 + Math.ceil((part.text?.length ?? 0) / 85) * 26;
		else if (part.type === "reasoning") h += 36;
		else if (part.type === "step-start") h += 8;
		else if (part.type === "image") h += 220;
		else if (part.type.startsWith("tool-")) h += part.type === "tool-problem" || part.type === "tool-conclude" ? 260 : 48;
		else if (part.type.startsWith("data-")) h += 48;
	}
	return Math.max(24, Math.min(h, 4000));
}
