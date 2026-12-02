"use client";
/**
 * Fork perf fix (2026-12-02): the session's plugin top-bar actions, kept
 * live without re-rendering the session.
 *
 * Plugin actions may enable or disable on the learner's current input (their
 * `disabled` predicate reads the action context's lazy `view`), so every
 * draft change in an answer dock used to bump state in Chat — re-rendering
 * the whole transcript on every keystroke (≈ 0.7 s per letter in a 2,000-
 * message practice session). Now the docks' "view changed" signal reaches
 * only this component, which rebuilds the context from the latest Chat render.
 */
import { useSyncExternalStore, type ComponentProps, type RefObject } from "react";
import { PluginTopBarActions } from "@/components/plugin-chrome";

/** A tiny change counter the answer docks bump; subscribers re-render. */
export interface ViewSignal {
	get(): number;
	subscribe(listener: () => void): () => void;
	bump(): void;
}

export function createViewSignal(): ViewSignal {
	let revision = 0;
	const listeners = new Set<() => void>();
	return {
		get: () => revision,
		subscribe(listener) {
			listeners.add(listener);
			return () => { listeners.delete(listener); };
		},
		bump() {
			revision++;
			for (const listener of [...listeners]) listener();
		},
	};
}

type TopBarContext = ComponentProps<typeof PluginTopBarActions>["context"];

export function LiveTopBarActions({ signal, build, captureContext }: {
	signal: ViewSignal;
	/** The latest Chat render's context builder (reads the input lazily). */
	build: RefObject<(() => TopBarContext | undefined) | null>;
	captureContext?: ComponentProps<typeof PluginTopBarActions>["captureContext"];
}) {
	useSyncExternalStore(signal.subscribe, signal.get, signal.get);
	const context = build.current?.();
	return context ? <PluginTopBarActions context={context} captureContext={captureContext} /> : null;
}
