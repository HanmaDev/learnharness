"use strict";

/**
 * Fork (2026-12-12, launch speed): read the server's files once, many at a time, when
 * the app starts (docs/fork-plans/launch-speed-plan.md, fix F).
 *
 * A folder left unused for about an hour starts "cold" on Windows: the first open of each
 * file costs several milliseconds (most likely the antivirus checking it). On its way to
 * the first page the server opens ~1,400 files one after another, which made a normal
 * launch take ~13 s instead of ~1.5 s. Reading the same files 32 at a time first takes
 * about a second and leaves them warm.
 *
 * The list is prewarm-files.txt in the server folder, one path per line relative to it,
 * written at build time by scripts/record-prewarm-list.mjs. main.cjs runs this file as a
 * separate Node-mode process (ELECTRON_RUN_AS_NODE, UV_THREADPOOL_SIZE=32) and never
 * waits for it. Nothing depends on it: a missing list or file only means a slower launch.
 */
const fs = require("node:fs");
const path = require("node:path");

const LIST_FILE = "prewarm-files.txt";

/** The listed files as absolute paths; entries that leave the server folder are dropped. */
function listedFiles(root) {
	let text;
	try {
		text = fs.readFileSync(path.join(root, LIST_FILE), "utf8");
	} catch {
		return [];
	}
	const files = [];
	for (const line of text.split(/\r?\n/)) {
		const entry = line.trim();
		if (!entry || path.isAbsolute(entry)) continue;
		const file = path.resolve(root, entry);
		const inside = path.relative(root, file);
		if (!inside || inside === ".." || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) continue;
		files.push(file);
	}
	return files;
}

/** Read every listed file, `concurrency` at a time, and discard the bytes. Never throws. */
async function prewarm(root, { concurrency = 32 } = {}) {
	const files = listedFiles(root);
	let next = 0;
	let read = 0;
	let bytes = 0;
	const worker = async () => {
		while (next < files.length) {
			const file = files[next++];
			try {
				const data = await fs.promises.readFile(file);
				read++;
				bytes += data.length;
			} catch {
				/* gone or unreadable: the server will report it if it matters */
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
	return { listed: files.length, read, bytes };
}

module.exports = { prewarm, listedFiles, LIST_FILE };

if (require.main === module) {
	const started = Date.now();
	prewarm(process.argv[2] ?? "").then(({ listed, read, bytes }) => {
		process.stdout.write(`prewarm: ${read}/${listed} files, ${(bytes / 1e6).toFixed(1)} MB, ${Date.now() - started} ms\n`);
	});
}
