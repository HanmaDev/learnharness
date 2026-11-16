/**
 * Fork fix (2026-11-17): a learner message with pasted pictures is a block
 * list, not a string. Compaction's summary transcript used to run the quote
 * parser on it ("matchAll is not a function"), so once such a chat needed
 * compacting every send failed with a 500.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { serializeForSummary } from "../src/core/compaction.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

describe("compaction summary transcript", () => {
	it("serializes a learner message with pictures: its text plus a picture note", () => {
		const messages = [
			{ role: "user", id: "u1", timestamp: 1, content: "Šta je JOIN?" },
			{
				role: "user",
				id: "u2",
				timestamp: 2,
				content: [
					{ type: "text", text: "Evo mog rešenja:" },
					{ type: "image", data: "AAAA", mimeType: "image/png" },
					{ type: "image", data: "BBBB", mimeType: "image/png" },
				],
			},
		] as unknown as LhMessage[];
		const text = serializeForSummary(messages);
		assert.match(text, /\[LEARNER\] Šta je JOIN\?/);
		assert.match(text, /\[LEARNER\] Evo mog rešenja:\n\[2 pictures attached\]/);
		assert.doesNotMatch(text, /AAAA|BBBB/, "image data never reaches the summary");
	});
});
