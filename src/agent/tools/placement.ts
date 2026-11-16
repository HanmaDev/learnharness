import type { AgentTool } from "@earendil-works/pi-agent-core";
import { invalidInputResult, questionResult } from "../tool-execute.ts";
import { placementResultSchema, placementTestProblems, placementTestSchema } from "../../core/placement.ts";
import { sqlExerciseProblems } from "./sql-validate.ts";

/**
 * Placement (fork, 2026-11-08): the full written test and its result screen —
 * question tools (the turn pauses until the learner answers; the answer comes
 * back as this call's result). See core/placement.ts.
 */
export const placementTestTool: AgentTool<typeof placementTestSchema> = {
	name: "placement_test",
	label: "placement_test",
	description:
		"Give the learner a FULL written placement test: every topic of the syllabus, 1-4 questions each (quiz / short / math / code, " +
		"or the lesson exercise formats blanks / order / find-mistake / match / sql / html), shown as one page they work through at their own pace. " +
		"Pauses until they submit; their answers come back as this call's result (quiz, math and the exercise formats already graded, " +
		"with partial credit; short, code and html answers for you to grade). Then call placement_result.",
	parameters: placementTestSchema,
	executionMode: "sequential",
	execute: async (_id, input) => {
		const problems = placementTestProblems(input);
		// SQL questions: the database must build and the reference must return rows
		// before the learner sees them (a broken key would grade against an error).
		if (problems.length === 0) {
			for (const t of input.topics) {
				for (const q of t.questions) {
					if (q.kind !== "sql") continue;
					for (const p of await sqlExerciseProblems(q.setupSql ?? "", q.referenceSql ?? "")) problems.push(`question "${q.id}": ${p}`);
				}
			}
		}
		if (problems.length > 0) return invalidInputResult("placement_test", problems);
		return questionResult();
	},
};

export const placementResultTool: AgentTool<typeof placementResultSchema> = {
	name: "placement_result",
	label: "placement_result",
	description:
		"Show the learner the placement test result: per topic a score (your grading included) and your proposal — znam (skip), " +
		"ponoviti (short review) or ucim (teach fully). They can change any proposal and confirm; the confirmed decisions come back " +
		"as this call's result. Build the plan from those decisions.",
	parameters: placementResultSchema,
	executionMode: "sequential",
	execute: async () => questionResult(),
};
