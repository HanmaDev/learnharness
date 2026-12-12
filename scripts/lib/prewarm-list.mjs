/**
 * Helpers for scripts/record-prewarm-list.mjs (launch prewarm, fork 2026-12-12). Paths in
 * and out are relative to the standalone server folder, with forward slashes.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const isFile = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const toEntry = (root, file) => path.relative(root, file).split(path.sep).join("/");
const inside = (root, file) => {
	const relative = path.relative(root, file);
	return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/**
 * Node reads package.json files through an internal path the recorder can't see (module
 * type and package lookups), so add every package.json in the folders from the server
 * root down to each recorded file, just before the first file that needs it.
 */
export function withPackageJsons(entries, root) {
	const out = [];
	const seen = new Set();
	const push = (entry) => {
		if (seen.has(entry)) return;
		seen.add(entry);
		out.push(entry);
	};
	const checked = new Map();
	for (const entry of entries) {
		const folders = entry.split("/").slice(0, -1);
		for (let depth = 0; depth <= folders.length; depth++) {
			const candidate = [...folders.slice(0, depth), "package.json"].join("/");
			if (!checked.has(candidate)) checked.set(candidate, isFile(path.join(root, ...candidate.split("/"))));
			if (checked.get(candidate)) push(candidate);
		}
		push(entry);
	}
	return out;
}

/** Files under .next/static that the page's HTML refers to, plus what its stylesheets refer to (fonts). */
export function pageAssets(html, root) {
	const staticRoot = path.join(root, ".next", "static");
	const found = new Set();
	const add = (file) => {
		if (inside(staticRoot, file) && isFile(file)) found.add(file);
	};
	for (const [, reference] of html.matchAll(/\/_next\/static\/([^"'\s)\\?#]+)/g)) {
		try {
			add(path.join(staticRoot, ...decodeURIComponent(reference).split("/")));
		} catch {
			/* not a file reference */
		}
	}
	for (const css of [...found].filter((file) => file.endsWith(".css"))) {
		for (const [, reference] of fs.readFileSync(css, "utf8").matchAll(/url\(\s*["']?([^"')?#]+)/g)) {
			if (/^(data:|https?:|\/\/)/.test(reference)) continue;
			add(reference.startsWith("/_next/static/") ? path.join(staticRoot, ...reference.slice("/_next/static/".length).split("/")) : path.resolve(path.dirname(css), reference));
		}
	}
	return [...found].map((file) => toEntry(root, file));
}
