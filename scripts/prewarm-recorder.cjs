"use strict";

/**
 * Build time only: loaded into the standalone server with `--require` by
 * scripts/record-prewarm-list.mjs. Notes every file the server opens or reads inside
 * LH_PREWARM_ROOT (its own folder), in first-use order, one relative path per line,
 * into LH_PREWARM_RECORD. Never shipped: electron/prewarm.cjs reads the resulting list.
 */
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const out = process.env.LH_PREWARM_RECORD;
const root = process.env.LH_PREWARM_ROOT;

if (out && root) {
	const seen = new Set();
	const order = [];
	let pending = null;
	const flush = () => {
		if (pending) clearTimeout(pending);
		pending = null;
		fs.writeFileSync(out, order.length ? `${order.join("\n")}\n` : "");
	};
	const note = (target) => {
		let file = null;
		try {
			if (target instanceof URL) file = fileURLToPath(target);
			else if (Buffer.isBuffer(target)) file = target.toString();
			else if (typeof target === "string") file = target.startsWith("file:") ? fileURLToPath(target) : target;
		} catch {
			return;
		}
		if (!file) return;
		const inside = path.relative(root, path.resolve(file));
		if (!inside || inside === ".." || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) return;
		const entry = inside.split(path.sep).join("/");
		if (seen.has(entry)) return;
		seen.add(entry);
		order.push(entry);
		// The server never exits on its own: write soon after each burst of new files.
		if (!pending) {
			pending = setTimeout(flush, 200);
			pending.unref();
		}
	};
	const watch = (owner, name) => {
		const original = owner[name];
		if (typeof original !== "function") return;
		owner[name] = function (target, ...rest) {
			note(target);
			return original.call(this, target, ...rest);
		};
	};
	for (const name of ["readFileSync", "openSync", "readFile", "open", "createReadStream"]) watch(fs, name);
	for (const name of ["readFile", "open"]) watch(fs.promises, name);
	process.on("exit", () => {
		if (pending) flush();
	});
}
