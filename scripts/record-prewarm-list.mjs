/**
 * record-prewarm-list.mjs — write .next/standalone/prewarm-files.txt (fork, 2026-12-12,
 * launch speed; docs/fork-plans/launch-speed-plan.md, fix F).
 *
 * The desktop app reads the listed files many at a time as soon as it starts
 * (electron/prewarm.cjs), so the server finds them warm instead of opening each one cold.
 * This boots the staged standalone server the way the app does (Electron's Node, a
 * throwaway data folder and home), loads the home page and the API routes the home page
 * and sidebar ask for first, and records every file the server reads in its own folder
 * (scripts/prewarm-recorder.cjs). The package.json files Node reads on the way, and the
 * scripts, styles and fonts the home page's HTML refers to, are added (scripts/lib/prewarm-list.mjs).
 *
 * Run after build-server.mjs (it copies .next/static in) and before electron-builder.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { pageAssets, withPackageJsons } from "./lib/prewarm-list.mjs";
import { probeEnv } from "./smoke-demo-runtime.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const STANDALONE = path.join(ROOT, ".next", "standalone");
const OUT = path.join(STANDALONE, "prewarm-files.txt");
const RECORDER = path.join(import.meta.dirname, "prewarm-recorder.cjs");
const BOOT_TIMEOUT_MS = 120_000;
// What the home page and the sidebar ask for while they first load.
const HOME_REQUESTS = ["/api/chats", "/api/graph", "/api/graph/render-settings", "/api/graph/status", "/api/graph/costs", "/api/settings", "/api/models", "/api/plugins", "/api/themes", "/api/cards", "/api/problems"];
// Server-sent events: no bytes until its first ping, so stop waiting once the route has loaded.
const STREAM_REQUESTS = ["/api/events"];
// A broken recorder would ship an empty list and the app would launch slowly again.
const MIN_SERVER_FILES = 200;

let home = null;
const cleanUp = () => {
	if (home) fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	home = null;
};
const fail = (message) => {
	cleanUp();
	console.error(`[prewarm-list] ${message}`);
	process.exit(1);
};

if (!fs.existsSync(path.join(STANDALONE, "server.js"))) fail(".next/standalone/server.js missing: run next build and build-server.mjs first.");
if (!fs.existsSync(path.join(STANDALONE, ".next", "static"))) fail(".next/standalone/.next/static missing: run build-server.mjs first.");

const freePort = () =>
	new Promise((resolve, reject) => {
		const server = net.createServer();
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
		server.on("error", reject);
	});

home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-prewarm-"));
const record = path.join(home, "reads.txt");
fs.writeFileSync(path.join(home, "auth.json"), "{}\n", "utf-8");
const port = await freePort();
const url = `http://127.0.0.1:${port}`;
const secret = randomBytes(32).toString("hex");
const runtime = createRequire(import.meta.url)("electron");
const child = spawn(runtime, ["--require", RECORDER, path.join(STANDALONE, "server.js")], {
	cwd: STANDALONE,
	env: {
		...probeEnv(process.env, home),
		ELECTRON_RUN_AS_NODE: "1",
		NODE_ENV: "production",
		PORT: String(port),
		HOSTNAME: "127.0.0.1",
		LH_DESKTOP_SERVER: "1",
		LH_DESKTOP_API_SECRET: secret,
		LH_PREWARM_RECORD: record,
		LH_PREWARM_ROOT: STANDALONE,
	},
	stdio: ["ignore", "pipe", "pipe"],
});
const log = [];
child.stdout.on("data", (chunk) => log.push(chunk.toString()));
child.stderr.on("data", (chunk) => log.push(chunk.toString()));
let exited = false;
child.on("exit", () => {
	exited = true;
});
const stop = () =>
	new Promise((resolve) => {
		if (exited) return resolve();
		child.once("exit", resolve);
		child.kill();
		setTimeout(resolve, 5000).unref();
	});

let html = "";
try {
	const deadline = Date.now() + BOOT_TIMEOUT_MS;
	for (;;) {
		if (exited) throw new Error("the server exited during boot");
		try {
			const response = await fetch(`${url}/`);
			if (response.ok) {
				html = await response.text();
				break;
			}
		} catch {
			/* not listening yet */
		}
		if (Date.now() > deadline) throw new Error(`no 200 from GET / within ${BOOT_TIMEOUT_MS / 1000} s`);
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	const headers = { "x-learnharness-desktop": secret };
	for (const route of HOME_REQUESTS) {
		try {
			await (await fetch(`${url}${route}`, { headers })).arrayBuffer();
		} catch {
			/* the route's code was still loaded, which is what is being recorded */
		}
	}
	for (const route of STREAM_REQUESTS) {
		try {
			await fetch(`${url}${route}`, { headers, signal: AbortSignal.timeout(3000) });
		} catch {
			/* timed out waiting for the first event, as expected */
		}
	}
	// The recorder writes 200 ms after its last new file.
	await new Promise((resolve) => setTimeout(resolve, 1000));
} catch (error) {
	await stop();
	console.error(log.join("").slice(-4000));
	fail(error.message);
}
await stop();

const recorded = (fs.existsSync(record) ? fs.readFileSync(record, "utf8").split("\n") : [])
	.filter((entry) => entry && fs.statSync(path.join(STANDALONE, entry), { throwIfNoEntry: false })?.isFile());
cleanUp();
if (recorded.length < MIN_SERVER_FILES) fail(`only ${recorded.length} server files recorded (expected at least ${MIN_SERVER_FILES}): is the recorder still loaded?`);
const serverFiles = withPackageJsons(recorded, STANDALONE);
const list = [...new Set([...serverFiles, ...pageAssets(html, STANDALONE)])];
fs.writeFileSync(OUT, `${list.join("\n")}\n`);
const bytes = list.reduce((sum, entry) => sum + fs.statSync(path.join(STANDALONE, entry)).size, 0);
console.log(`[prewarm-list] ${list.length} files (${recorded.length} read by the server, ${serverFiles.length - recorded.length} package.json, ${list.length - serverFiles.length} page assets), ${(bytes / 1e6).toFixed(1)} MB → ${path.relative(ROOT, OUT)}`);
