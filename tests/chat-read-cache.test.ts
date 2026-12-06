// Fork: the chat read cache (moved from the lh-popravke plugin into src/store/chats.ts).
import assert from "node:assert/strict";
import test, { after } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-chat-read-cache-"));
process.env.LH_DATA_DIR = scratch;
const { chatStore } = await import("../src/store/chats.ts");
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

type ReadCache = {
	records: Map<string, { key: string; size: number; record: { title: string } }>;
	summaries: Map<string, { key: string; summary: { title: string } }>;
};
const cache = (globalThis as unknown as Record<symbol, ReadCache>)[Symbol.for("lh.chats.readCache")]!;
const fileOf = (id: string) => path.join(scratch, "chats", `${id}.json`);

test("a cached read returns a fresh copy each time and is served without parsing again", () => {
	const { id } = chatStore.createChat("Cache fixture");
	const first = chatStore.getChat(id)!;
	first.title = "changed by a caller";
	first.messages.push({ id: "m1", role: "user", content: "x", timestamp: 1 } as never);
	const second = chatStore.getChat(id)!;
	assert.equal(second.title, "Cache fixture", "a caller's change never reaches the cache");
	assert.equal(second.messages.length, 0);
	assert.notEqual(first, second);

	// Prove the hit path: a value placed in the cache is what the next read returns.
	cache.records.get(fileOf(id))!.record.title = "served from the cache";
	assert.equal(chatStore.getChat(id)!.title, "served from the cache");
});

test("a change on disk by anyone else is read again", () => {
	const { id } = chatStore.createChat("Before");
	assert.equal(chatStore.getChat(id)!.title, "Before");
	const file = fileOf(id);
	const onDisk = JSON.parse(fs.readFileSync(file, "utf8"));
	fs.writeFileSync(file, JSON.stringify({ ...onDisk, title: "Edited on the other computer" }, null, "\t"));
	assert.equal(chatStore.getChat(id)!.title, "Edited on the other computer");
});

test("store writes and deletes are seen at once, in the record and the session list", () => {
	const { id } = chatStore.createChat("Listed");
	assert.equal(chatStore.listChats().find((s) => s.id === id)!.title, "Listed");
	assert.ok(cache.summaries.has(fileOf(id)), "the list entry is cached");
	chatStore.renameChat(id, "Renamed");
	assert.equal(chatStore.getChat(id)!.title, "Renamed");
	const listed = chatStore.listChats().find((s) => s.id === id)!;
	assert.equal(listed.title, "Renamed");
	listed.title = "changed by a caller";
	assert.equal(chatStore.listChats().find((s) => s.id === id)!.title, "Renamed", "list entries are copies too");

	assert.equal(chatStore.deleteChat(id), true);
	assert.equal(chatStore.getChat(id), null);
	assert.equal(chatStore.listChats().find((s) => s.id === id), undefined);
	assert.equal(cache.records.has(fileOf(id)), false);
	assert.equal(cache.summaries.has(fileOf(id)), false);
});

test("missing, invalid and unreadable chats still read as absent", () => {
	assert.equal(chatStore.getChat("chat_missing"), null);
	assert.equal(chatStore.getChat("../escape"), null);
	fs.writeFileSync(path.join(scratch, "chats", "chat_broken.json"), "{ not json");
	assert.equal(chatStore.getChat("chat_broken"), null);
	assert.equal(chatStore.listChats().some((s) => s.id === "chat_broken"), false);
});
