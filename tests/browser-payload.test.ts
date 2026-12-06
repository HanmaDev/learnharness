/**
 * Fork perf (2026-12-06): `read` result images are model input only; the browser
 * gets their place (type, mimeType, `omitted`) without the bytes. Learner images,
 * other tools' images and everything else pass through untouched, as the same objects.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { browserEvent, browserMessage, browserMessages } from "../src/core/browser-payload.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

const page = { type: "image", data: "QUJD".repeat(1000), mimeType: "image/jpeg" };
const toolResult = (id: string, content: unknown[], toolName = "read") => ({ id, role: "toolResult", toolCallId: `call_${id}`, toolName, content, isError: false, timestamp: 1 }) as unknown as LhMessage;
const user = { id: "u1", role: "user", content: [{ type: "text", text: "my photo" }, { ...page }], timestamp: 0 } as unknown as LhMessage;

describe("browser payload (tool-result image bytes left out)", () => {
	it("blanks a tool result's image bytes and keeps its place", () => {
		const m = toolResult("r1", [{ type: "text", text: "Read page 3" }, page]);
		const light = browserMessage(m) as unknown as { content: Record<string, unknown>[] };
		assert.notEqual(light, m);
		assert.deepEqual(light.content[0], { type: "text", text: "Read page 3" });
		assert.deepEqual(light.content[1], { type: "image", data: "", mimeType: "image/jpeg", omitted: true });
		assert.equal((m as unknown as { content: { data: string }[] }).content[1]!.data, page.data, "the stored message is not mutated");
	});

	it("leaves learner images, other tools' images and image-free results as the same objects", () => {
		const plain = toolResult("r2", [{ type: "text", text: "ok" }]);
		const pluginImage = toolResult("r5", [page], "plot_function");
		assert.equal(browserMessage(user), user);
		assert.equal(browserMessage(plain), plain);
		assert.equal(browserMessage(pluginImage), pluginImage);
		assert.equal(browserEvent({ type: "tool_execution_end", toolName: "plot_function", result: { content: [page] } }).result.content[0]!.data, page.data);
		const list = [user, plain];
		assert.equal(browserMessages(list), list);
	});

	it("maps a list only where needed", () => {
		const withImage = toolResult("r3", [page]);
		const out = browserMessages([user, withImage]);
		assert.equal(out[0], user);
		assert.notEqual(out[1], withImage);
	});

	it("lightens live events: message, messages, toolResults and execution results", () => {
		const withImage = toolResult("r4", [page]);
		const blank = (x: unknown) => ((x as { content: { data: string }[] }).content[0]!.data);
		const ev = browserEvent({ type: "message_end", message: withImage }) as { message: unknown };
		assert.equal(blank(ev.message), "");
		const agentEnd = browserEvent({ type: "agent_end", messages: [user, withImage] }) as { messages: unknown[] };
		assert.equal(agentEnd.messages[0], user);
		assert.equal(blank(agentEnd.messages[1]), "");
		const turnEnd = browserEvent({ type: "turn_end", toolResults: [withImage] }) as { toolResults: unknown[] };
		assert.equal(blank(turnEnd.toolResults[0]), "");
		const exec = browserEvent({ type: "tool_execution_end", toolName: "read", result: { content: [page], details: {} } }) as { result: { content: { data: string }[]; details: unknown } };
		assert.equal(exec.result.content[0]!.data, "");
		assert.deepEqual(exec.result.details, {});
		const update = browserEvent({ type: "tool_execution_update", toolName: "read", partialResult: { content: [page] } }) as { partialResult: { content: { data: string }[] } };
		assert.equal(update.partialResult.content[0]!.data, "");
	});

	it("returns events without image bytes unchanged", () => {
		const ev = { type: "message_update", message: user, assistantMessageEvent: { type: "text_delta" } };
		assert.equal(browserEvent(ev), ev);
		assert.equal(browserEvent(null), null);
	});
});
