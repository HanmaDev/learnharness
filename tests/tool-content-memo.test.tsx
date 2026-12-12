// Fix E (docs/fork-plans/launch-speed-plan.md): a keystroke in an answer form
// must not redo the Markdown/math repair of question text that didn't change.
import { rerenders, resetRenders } from "./react-render-probe.ts";
import React, { act, useState } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { createRoot } from "react-dom/client";
import { ToolContentResponse } from "../components/ai-elements/message.tsx";
import { recoverDocumentLayout } from "../src/core/content-reader.ts";
import { healOverescapedCommands, repairMathForDisplay, restoreMathEscapes } from "../src/core/index.ts";

// The fiber type of a memo component is its inner function.
const inner = (ToolContentResponse as unknown as { type?: unknown }).type ?? ToolContentResponse;
const questions = [
	String.raw`Koliko je $\frac{1}{2}+\frac{1}{3}$?`,
	String.raw`Reši jednačinu $x^2-5x+6=0$.`,
	"Neka je $ABC$ trougao i $M$ sredina stranice $BC$. Izrazi $AM$ preko stranica.",
];

/** Not memoized: re-renders whenever the form does (the probe's control). */
function Counter({ answer }: { answer: string }) {
	return <p>{answer}</p>;
}

test("typing in an answer form re-renders no unchanged question text", async () => {
	const { window, document } = parseHTML("<html><body></body></html>");
	Object.assign(globalThis, { window, document, Element: window.Element, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
	let type: (value: string) => void = () => {};
	let rename: (value: string) => void = () => {};
	function Form() {
		const [answer, setAnswer] = useState("");
		const [first, setFirst] = useState(questions[0]!);
		type = setAnswer;
		rename = setFirst;
		return (
			<div>
				{[first, ...questions.slice(1)].map((q, i) => <ToolContentResponse key={i} className="lh-prose block">{q}</ToolContentResponse>)}
				<Counter answer={answer} />
			</div>
		);
	}
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	try {
		await act(async () => root.render(<Form />));
		assert.ok(host.textContent?.includes("trougao"), "the questions rendered");
		resetRenders();
		for (const value of ["1", "1/", "1/2"]) await act(async () => type(value));
		assert.equal(rerenders(Counter), 3, "the probe sees the form's children re-render on each key");
		assert.equal(rerenders(inner), 0, "no question text re-rendered");
		await act(async () => rename(questions[0] + " (izmenjeno)"));
		assert.equal(rerenders(inner), 1, "a changed question still re-renders");
		assert.ok(host.textContent?.includes("izmenjeno"));
	} finally {
		await act(async () => root.unmount());
	}
});

test("cached repairs equal a fresh repair, also after old entries are dropped", () => {
	const fresh = (text: string) => healOverescapedCommands(restoreMathEscapes(recoverDocumentLayout(text)));
	const texts = Array.from({ length: 700 }, (_, i) => `Zadatak ${i}: $\\\\frac{${i}}{2}$ i $x^${i % 7}$`);
	for (const text of texts) assert.equal(repairMathForDisplay(text), fresh(text));
	// The first ones were dropped from the cache by now; the last ones are hits.
	for (const text of [...texts.slice(0, 5), ...texts.slice(-5)]) assert.equal(repairMathForDisplay(text), fresh(text));
	const doubled = "$\\\\nabla f$";
	assert.equal(repairMathForDisplay(doubled), repairMathForDisplay(doubled));
	assert.equal(repairMathForDisplay(doubled), "$\\nabla f$");
});
