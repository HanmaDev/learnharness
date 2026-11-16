/**
 * Fork fix (2026-11-17): snapshots copied out of the OneDrive data folder
 * kept OneDrive's read-only folder attribute; Windows refused to delete them,
 * so pruning failed on quit ("backup (quit) FAILED: EPERM") and old
 * snapshots piled up. New copies are made writable, and pruning clears the
 * flag on old ones; one stuck folder never blocks the rest.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import { after, describe, it } from "node:test";

const { backupNow, listSnapshots } = createRequire(import.meta.url)("../electron/data-backup.cjs") as {
	backupNow: (o: { dataDir: string; authFile: string; root: string; now?: number; keep?: number }) => string | null;
	listSnapshots: (root: string) => Array<{ name: string; dir: string }>;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-backup-ro-"));
after(() => {
	try {
		execFileSync("attrib", ["-R", path.join(tmp, "*"), "/S", "/D"], { stdio: "ignore" });
	} catch {
		/* best effort */
	}
	fs.rmSync(tmp, { recursive: true, force: true });
});

const readOnly = (p: string) => execFileSync("attrib", [p], { encoding: "utf8" }).slice(0, 12).includes("R");
const setReadOnly = (p: string) => execFileSync("attrib", ["+R", p], { stdio: "ignore" });

describe("backups of a read-only (OneDrive) data folder", { skip: process.platform !== "win32" && "Windows attributes" }, () => {
	it("makes the copy writable and prunes read-only old snapshots", () => {
		const dataDir = path.join(tmp, "data");
		fs.mkdirSync(path.join(dataDir, "chats"), { recursive: true });
		fs.writeFileSync(path.join(dataDir, "chats", "chat_a.json"), "{}");
		setReadOnly(path.join(dataDir, "chats")); // as OneDrive marks its folders
		const root = path.join(tmp, "backups");
		const authFile = path.join(tmp, "auth.json");
		// Three old snapshots whose folders are read-only, like the stuck ones.
		for (let i = 0; i < 3; i++) {
			const old = path.join(root, `2026-11-12_15-2${i}-00-000`);
			fs.mkdirSync(path.join(old, "chats"), { recursive: true });
			fs.writeFileSync(path.join(old, "chats", "chat_a.json"), "{}");
			fs.writeFileSync(path.join(old, ".fingerprint"), `old-${i}`);
			setReadOnly(path.join(old, "chats"));
		}
		const made = backupNow({ dataDir, authFile, root, now: Date.parse("2026-11-17T00:00:00Z"), keep: 2 });
		assert.ok(made, "a snapshot was taken");
		assert.equal(readOnly(path.join(made!, "chats")), false, "the new copy is deletable");
		const left = listSnapshots(root).map((s) => s.name);
		assert.equal(left.length, 2, `pruned down to keep=2, got ${left.join(", ")}`);
		assert.ok(left.includes(path.basename(made!)));
	});
});
