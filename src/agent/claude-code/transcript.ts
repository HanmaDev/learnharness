import type { ImageContent, Message, TextContent, Tool } from "@earendil-works/pi-ai";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import { BRIDGE_SERVER_NAME } from "./tool-bridge.ts";

/** Fork (2026-12-06, was the lh-popravke plugin): the history shows each tool
 *  by the name Claude Code exposes it under. Replaying the bare name taught
 *  the model to call `log_problem`, which Claude Code refused ("No such tool
 *  available"), and the tutor then told the learner its tools were broken. */
const BRIDGE_TOOL_PREFIX = `mcp__${BRIDGE_SERVER_NAME}__`;
const bridgeToolName = (name: string) => (name.startsWith("mcp__") ? name : `${BRIDGE_TOOL_PREFIX}${name}`);
export const TOOL_NAME_NOTE = "## Tool names\n\nYour LearnHarness tools are connected on every turn. Call each one by its exact name from your tool list "
	+ `(they start with ${BRIDGE_TOOL_PREFIX}). If a call fails with "No such tool available", call it again right away with that exact name; `
	+ "never tell the learner your tools are unavailable. If earlier messages in this conversation said the tools were unavailable or broken, "
	+ "that was this naming mistake: the tools work, so use them now, including to record what those messages said could not be recorded.";

export type ClaudeContentBlock =
	| { type: "text"; text: string }
	| { type: "image"; source: { type: "base64"; media_type: string; data: string } };

export type ClaudeInput = {
	systemPrompt: string;
	tools: Tool[];
	userContent: ClaudeContentBlock[];
};

type ReplayPart = string | ImageContent;

function toImageBlock(image: ImageContent): ClaudeContentBlock {
	return { type: "image", source: { type: "base64", media_type: image.mimeType, data: image.data } };
}

function getLabelledParts(label: string, content: string | (TextContent | ImageContent)[]): ReplayPart[] {
	if (typeof content === "string") return [`${label}\n${content}`];

	const text = content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
	const images = content.filter((block) => block.type === "image");

	return [text ? `${label}\n${text}` : label, ...images];
}

function getReplayParts(message: Message): ReplayPart[] {
	switch (message.role) {
		case "system":
			return [];

		case "user":
			return getLabelledParts("[user]", message.content);

		case "assistant":
			return message.content.flatMap((block) => {
				if (block.type === "text") return [`[assistant]\n${block.text}`];
				if (block.type === "toolCall") return [`[tool call ${bridgeToolName(block.name)}] ${JSON.stringify(block.arguments)}`];
				return [];
			});

		case "toolResult": {
			const tool = bridgeToolName(message.toolName);
			const label = message.isError ? `[tool result ${tool} error]` : `[tool result ${tool}]`;
			return getLabelledParts(label, message.content);
		}
	}
}

function toContentBlocks(parts: ReplayPart[]): ClaudeContentBlock[] {
	const blocks: ClaudeContentBlock[] = [];
	let pendingText: string[] = [];

	const flushText = () => {
		if (pendingText.length > 0) blocks.push({ type: "text", text: pendingText.join("\n\n") });
		pendingText = [];
	};

	for (const part of parts) {
		if (typeof part === "string") {
			pendingText.push(part);
		} else {
			flushText();
			blocks.push(toImageBlock(part));
		}
	}

	flushText();

	return blocks;
}

function toUnlabelledBlocks(content: string | (TextContent | ImageContent)[]): ClaudeContentBlock[] {
	if (typeof content === "string") return [{ type: "text", text: content }];

	return content.map((block) => (block.type === "text" ? { type: "text", text: block.text } : toImageBlock(block)));
}

function toUserContent(conversation: Message[]): ClaudeContentBlock[] {
	const [first] = conversation;
	if (conversation.length === 1 && first?.role === "user") return toUnlabelledBlocks(first.content);

	return toContentBlocks(conversation.flatMap(getReplayParts));
}

export function toClaudeInput(messages: Message[]): ClaudeInput {
	const conversation = messages.filter((message) => message.role !== "system");

	const systemPrompt = getCurrentSystemPrompt(messages);
	const tools = getCurrentTools(messages);
	return {
		// Fork: with tools present, a constant note on their exact names.
		systemPrompt: tools.length > 0 ? (systemPrompt ? `${systemPrompt}\n\n${TOOL_NAME_NOTE}` : TOOL_NAME_NOTE) : systemPrompt,
		tools,
		userContent: toUserContent(conversation),
	};
}

export function toStreamJsonLine(content: ClaudeContentBlock[]): string {
	return JSON.stringify({ type: "user", message: { role: "user", content } });
}
