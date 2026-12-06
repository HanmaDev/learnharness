/**
 * Fork perf (2026-12-06): what the browser receives of a session's messages.
 *
 * Images in the results of the built-in `read` tool (pages the tutor read) are
 * model input only: the transcript never draws them. They were most of a long
 * session's payload (6.6 MB of 10 MB in a 3,000-message practice session) and went
 * to the browser on every load, GET and live event. Here their bytes are left out;
 * the block keeps its place, type and mimeType, marked `omitted`. The chat file and
 * the model keep the full images. Learner images and every other tool's results
 * (a plugin's tool renderer may draw its own images) are untouched.
 */
import type { LhMessage } from "./native-messages.ts";

/** Tools whose result images the browser never draws. */
const UNDRAWN_IMAGE_TOOLS: ReadonlySet<unknown> = new Set(["read"]);

type Block = { type?: unknown; data?: unknown };
const heavyImage = (block: unknown): boolean =>
	!!block && typeof block === "object" && (block as Block).type === "image" && typeof (block as Block).data === "string" && ((block as Block).data as string).length > 0;

function lightContent(content: unknown): unknown {
	if (!Array.isArray(content) || !content.some(heavyImage)) return content;
	return content.map((block) => (heavyImage(block) ? { ...(block as object), data: "", omitted: true } : block));
}

/** The message as the browser gets it (the same object when nothing is left out). */
export function browserMessage<T>(message: T): T {
	const m = message as { role?: unknown; toolName?: unknown; content?: unknown };
	if (!m || m.role !== "toolResult" || !UNDRAWN_IMAGE_TOOLS.has(m.toolName)) return message;
	const content = lightContent(m.content);
	return content === m.content ? message : ({ ...m, content } as T);
}

/** browserMessage over a list; the same array when nothing changed. */
export function browserMessages<T extends LhMessage>(messages: readonly T[]): T[] {
	let changed = false;
	const out = messages.map((m) => {
		const light = browserMessage(m);
		if (light !== m) changed = true;
		return light;
	});
	return changed ? out : (messages as T[]);
}

/** A live agent event as the browser gets it: its message(s), tool results and a
 *  `read` execution's result content lose those image bytes. */
export function browserEvent<T>(event: T): T {
	if (!event || typeof event !== "object") return event;
	const e = event as Record<string, unknown>;
	let out: Record<string, unknown> | null = null;
	const set = (key: string, value: unknown) => {
		if (value === e[key]) return;
		out ??= { ...e };
		out[key] = value;
	};
	if (e.message) set("message", browserMessage(e.message));
	if (Array.isArray(e.messages)) set("messages", browserMessages(e.messages as LhMessage[]));
	if (Array.isArray(e.toolResults)) set("toolResults", browserMessages(e.toolResults as LhMessage[]));
	if (UNDRAWN_IMAGE_TOOLS.has(e.toolName)) for (const key of ["result", "partialResult"]) {
		const result = e[key] as { content?: unknown } | undefined;
		if (result && typeof result === "object") {
			const content = lightContent(result.content);
			if (content !== result.content) set(key, { ...result, content });
		}
	}
	return (out ?? event) as T;
}
