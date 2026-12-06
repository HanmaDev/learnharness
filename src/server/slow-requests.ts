/**
 * Fork (moved from the lh-popravke plugin): every request that takes a second or more is
 * written to the server log as "spor zahtev: <ms> ms <METHOD> <path>" (Electron copies the
 * server's output into main.log), so a slow screen can be traced to the request behind it.
 * Event streams stay open by design and are skipped; the query string is never logged.
 */
import http from "node:http";

type Emit = (this: unknown, event: unknown, ...args: unknown[]) => boolean;
type Patched = { emit: Emit; [ORIGINAL]?: Emit };

const ORIGINAL = Symbol.for("lh.slowRequests.originalEmit");
const SETTINGS = Symbol.for("lh.slowRequests.settings");
type Settings = { thresholdMs: number; log: (line: string) => void };
const store = globalThis as { [SETTINGS]?: Settings };

/** Installs the watch once per process (later calls only change the settings) and returns
 *  a function that removes it. */
export function watchSlowRequests(options: Partial<Settings> = {}): () => void {
	store[SETTINGS] = { thresholdMs: options.thresholdMs ?? 1000, log: options.log ?? ((line) => console.log(line)) };
	const proto = http.Server.prototype as unknown as Patched;
	if (!proto[ORIGINAL]) {
		const original = proto.emit;
		proto[ORIGINAL] = original;
		proto.emit = function emit(event, ...args) {
			if (event === "request") timeRequest(args[0] as http.IncomingMessage, args[1] as http.ServerResponse);
			return original.call(this, event, ...args);
		};
	}
	return () => {
		const original = proto[ORIGINAL];
		if (original) {
			proto.emit = original;
			delete proto[ORIGINAL];
		}
	};
}

function timeRequest(req: http.IncomingMessage | undefined, res: http.ServerResponse | undefined): void {
	if (!req || !res || typeof res.once !== "function") return;
	const start = performance.now();
	res.once("finish", () => {
		try {
			const settings = store[SETTINGS];
			if (!settings) return;
			const ms = Math.round(performance.now() - start);
			const type = String(res.getHeader("content-type") ?? "");
			if (ms >= settings.thresholdMs && !type.includes("event-stream")) {
				settings.log(`spor zahtev: ${ms} ms ${req.method} ${String(req.url).split("?")[0]}`);
			}
		} catch { /* never break a response */ }
	});
}
