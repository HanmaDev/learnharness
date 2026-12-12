/** Launch prewarm (fork, 2026-12-12): the app-side reader, the build-time recorder and list, and the launch wiring. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { pageAssets, withPackageJsons } from "../scripts/lib/prewarm-list.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../", import.meta.url));
const mainFile = path.join(root, "electron/main.cjs");
const mainSource = readFileSync(mainFile, "utf8");
const mainRequire = createRequire(mainFile);
const { prewarm, listedFiles, LIST_FILE } = require("../electron/prewarm.cjs") as {
	prewarm(root: string, options?: { concurrency?: number }): Promise<{ listed: number; read: number; bytes: number }>;
	listedFiles(root: string): string[];
	LIST_FILE: string;
};

function serverFolder() {
	const base = mkdtempSync(path.join(tmpdir(), "lh-prewarm-test-"));
	const server = path.join(base, "standalone");
	mkdirSync(path.join(server, "node_modules", "pkg", "lib"), { recursive: true });
	writeFileSync(path.join(server, "server.js"), "12345");
	writeFileSync(path.join(server, "node_modules", "pkg", "index.js"), "abc");
	writeFileSync(path.join(base, "outside.txt"), "secret");
	return { base, server };
}

function prewarmChild() {
	return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), killed: 0, kill() { this.killed++; } });
}

describe("electron/prewarm.cjs", () => {
	it("reads every listed file inside the server folder and skips missing ones", async () => {
		const { base, server } = serverFolder();
		try {
			writeFileSync(path.join(server, LIST_FILE), "server.js\r\nnode_modules/pkg/index.js\n\nnode_modules/gone.js\n");
			assert.deepEqual(await prewarm(server, { concurrency: 2 }), { listed: 3, read: 2, bytes: 8 });
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});

	it("drops entries that leave the server folder", () => {
		const { base, server } = serverFolder();
		try {
			const escapes = ["../outside.txt", path.join(base, "outside.txt"), "node_modules/../../outside.txt", ".."];
			if (process.platform === "win32") escapes.push("\\outside.txt", "Z:outside.txt", "\\\\host\\share\\outside.txt");
			writeFileSync(path.join(server, LIST_FILE), [...escapes, "server.js"].join("\n"));
			assert.deepEqual(listedFiles(server), [path.join(server, "server.js")]);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});

	it("does nothing without a list", async () => {
		const { base, server } = serverFolder();
		try {
			assert.deepEqual(await prewarm(server), { listed: 0, read: 0, bytes: 0 });
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});

	it("prints one summary line when run as a script", () => {
		const { base, server } = serverFolder();
		try {
			writeFileSync(path.join(server, LIST_FILE), "server.js\n");
			const run = spawnSync(process.execPath, [path.join(root, "electron/prewarm.cjs"), server], { encoding: "utf8" });
			assert.equal(run.status, 0);
			assert.match(run.stdout, /^prewarm: 1\/1 files, 0\.0 MB, \d+ ms\n$/);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
});

describe("build-time list", () => {
	it("the recorder notes files read or opened inside the root, once each, in first-use order", () => {
		const { base, server } = serverFolder();
		const record = path.join(base, "reads.txt");
		try {
			const script = [
				"const fs = require('node:fs');",
				"const { pathToFileURL } = require('node:url');",
				`const server = ${JSON.stringify(server)};`,
				"fs.readFileSync(server + '/node_modules/pkg/index.js');",
				`fs.readFileSync(${JSON.stringify(path.join(base, "outside.txt"))});`,
				"fs.closeSync(fs.openSync(pathToFileURL(server + '/server.js')));",
				"fs.readFileSync(server + '/node_modules/pkg/index.js');",
				"fs.promises.readFile(server + '/server.js');",
			].join("\n");
			const run = spawnSync(process.execPath, ["--require", path.join(root, "scripts/prewarm-recorder.cjs"), "-e", script], {
				encoding: "utf8",
				env: { ...process.env, LH_PREWARM_RECORD: record, LH_PREWARM_ROOT: server },
			});
			assert.equal(run.status, 0, run.stderr);
			assert.equal(readFileSync(record, "utf8"), "node_modules/pkg/index.js\nserver.js\n");
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});

	it("adds the package.json files Node reads on the way to each file, before the file", () => {
		const { base, server } = serverFolder();
		try {
			writeFileSync(path.join(server, "package.json"), "{}");
			writeFileSync(path.join(server, "node_modules", "pkg", "package.json"), "{}");
			writeFileSync(path.join(server, "node_modules", "pkg", "lib", "a.js"), "");
			assert.deepEqual(withPackageJsons(["node_modules/pkg/lib/a.js", "server.js", "node_modules/pkg/index.js"], server), [
				"package.json", "node_modules/pkg/package.json", "node_modules/pkg/lib/a.js", "server.js", "node_modules/pkg/index.js",
			]);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});

	it("finds the page's scripts, styles and the fonts its styles use, and nothing outside .next/static", () => {
		const { base, server } = serverFolder();
		try {
			const assets = path.join(server, ".next", "static");
			mkdirSync(path.join(assets, "chunks"), { recursive: true });
			mkdirSync(path.join(assets, "media"), { recursive: true });
			writeFileSync(path.join(assets, "chunks", "[root]__a.js"), "");
			writeFileSync(path.join(assets, "chunks", "b.css"), "a{src:url(../media/f.woff2)}b{background:url(\"data:image/png;base64,x\")}c{src:url(/_next/static/media/g.woff)}d{src:url(../../../server.js)}");
			writeFileSync(path.join(assets, "media", "f.woff2"), "");
			writeFileSync(path.join(assets, "media", "g.woff"), "");
			const html = `<script src="/_next/static/chunks/%5Broot%5D__a.js?dpl=1"></script><link href="/_next/static/chunks/b.css"/><script>self.__next_f.push([1,"\\"/_next/static/chunks/missing.js\\""])</script>`;
			assert.deepEqual(pageAssets(html, server).sort(), [
				".next/static/chunks/[root]__a.js", ".next/static/chunks/b.css", ".next/static/media/f.woff2", ".next/static/media/g.woff",
			]);
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
});

function mainContext(child: ReturnType<typeof prewarmChild>, launches: { binary: string; args: string[]; options: Record<string, unknown> }[], extra: { lock?: boolean } = {}) {
	const handlers = new Map<string, () => void>();
	const context = {
		require: (id: string) => id === "electron" ? {
			app: {
				setName() {}, quit() {}, getPath: () => "/fixture/user-data",
				requestSingleInstanceLock: () => extra.lock ?? false,
				on(event: string, handler: () => void) { handlers.set(event, handler); },
				whenReady: () => new Promise(() => {}),
			},
		} : id === "node:child_process" ? {
			spawn(binary: string, args: string[], options: Record<string, unknown>) {
				launches.push(JSON.parse(JSON.stringify({ binary, args, options })));
				return child;
			},
		} : mainRequire(id),
		process: { platform: "win32", argv: [], env: { FIXTURE: "kept" }, on() {}, execPath: "/fixture/LearnHarness", resourcesPath: "/fixture/resources" },
		__dirname: path.dirname(mainFile),
		setImmediate,
	};
	runInNewContext(mainSource, context, { filename: mainFile });
	return { context, handlers };
}

describe("launch wiring", () => {
	it("starts the prewarm as a Node-mode child with a large thread pool, aimed at the server folder", () => {
		const launches: { binary: string; args: string[]; options: Record<string, unknown> }[] = [];
		const { context } = mainContext(prewarmChild(), launches);
		runInNewContext("startPrewarm()", context);
		assert.equal(launches.length, 1);
		const launch = launches[0]!;
		const env = launch.options.env as Record<string, string>;
		assert.equal(launch.binary, "/fixture/LearnHarness");
		assert.deepEqual(launch.args, [path.join(path.dirname(mainFile), "prewarm.cjs"), path.join("/fixture/resources", "server", "standalone")]);
		assert.equal(env.ELECTRON_RUN_AS_NODE, "1");
		assert.equal(env.UV_THREADPOOL_SIZE, "32");
		assert.equal(env.FIXTURE, "kept");
		assert.deepEqual(launch.options.stdio, ["ignore", "pipe", "pipe"]);
		assert.equal(launch.options.windowsHide, true);
	});

	it("main() starts it right after main.cjs has loaded, before the app is ready, and quitting stops it", async () => {
		const child = prewarmChild();
		const launches: { binary: string; args: string[]; options: Record<string, unknown> }[] = [];
		const { handlers } = mainContext(child, launches, { lock: true });
		assert.equal(launches.length, 0, "not while main.cjs is still loading");
		await new Promise((resolve) => setImmediate(resolve));
		assert.deepEqual(launches.map((launch) => launch.args[0]), [path.join(path.dirname(mainFile), "prewarm.cjs")]);
		handlers.get("before-quit")!();
		assert.equal(child.killed, 1);
	});

	it("ships the prewarm script in the app and records the list in every desktop build", () => {
		const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
		assert.match(pkg.scripts["desktop:dist"], /scripts\/smoke-server\.mjs && node scripts\/record-prewarm-list\.mjs && /);
		assert.match(readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8"), /run: node scripts\/smoke-server\.mjs --electron\r?\n(\s*#.*\r?\n)*\s*- run: node scripts\/record-prewarm-list\.mjs\r?\n/);
		assert.match(readFileSync(path.join(root, "docs/desktop-release.md"), "utf8"), /`node scripts\/record-prewarm-list\.mjs`/);
		const yaml = require("js-yaml");
		const config = yaml.load(readFileSync(path.join(root, "electron-builder.yml"), "utf8"));
		assert.ok(config.files.includes("electron/**/*"));
		assert.ok(config.extraResources.some((entry: { from?: string; filter?: string[] }) => entry.from === ".next" && entry.filter?.includes("standalone/**/*")));
	});
});
