/**
 * Test helper (fork, 2026-12-12): counts which components really re-render.
 * It stands in for React DevTools' global hook, so it must be imported
 * before react-dom loads (first import of the test file). A fiber counts as
 * re-rendered when its props object changed in a commit: a memo component
 * that bails out keeps its previous props object.
 */
type Fiber = { type: unknown; tag: number; memoizedProps: unknown; alternate: Fiber | null; child: Fiber | null; sibling: Fiber | null };

// Function, class, forwardRef, memo and simple-memo components.
const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
const renders = new Map<unknown, number>();
let rendererId = 0;

(globalThis as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
	supportsFiber: true,
	isDisabled: false,
	renderers: new Map(),
	inject: () => ++rendererId,
	checkDCE() {},
	setStrictMode() {},
	onScheduleFiberRoot() {},
	onCommitFiberUnmount() {},
	onPostCommitFiberRoot() {},
	onCommitFiberRoot(_id: number, root: { current: Fiber }) {
		const stack: Fiber[] = [root.current];
		while (stack.length) {
			const fiber = stack.pop()!;
			if (fiber.alternate && COMPONENT_TAGS.has(fiber.tag) && fiber.memoizedProps !== fiber.alternate.memoizedProps) {
				renders.set(fiber.type, (renders.get(fiber.type) ?? 0) + 1);
			}
			if (fiber.child) stack.push(fiber.child);
			if (fiber.sibling) stack.push(fiber.sibling);
		}
	},
};

/** Re-renders of `component` (the inner function of a memo) since the last reset. */
export function rerenders(component: unknown): number {
	return renders.get(component) ?? 0;
}

export function resetRenders(): void {
	renders.clear();
}
