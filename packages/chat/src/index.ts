// A conversation inside an app, on the person's own Anthropic key. The app brings its rules, its tools and its tables;
// this package holds what every such conversation needs. Its screen half is in @lifewright/ui (composer, message).
//
//   const model = createModel({ key: () => env.get("ANTHROPIC_API_KEY"), fake: ... });
//   const limits = createLimits({ name: "The stylist", ... });
//   for await (const step of answerLoop({ client: model.client(), tools, messages, ... })) ...

export type { default as Anthropic } from "@anthropic-ai/sdk";
export {
	answerLoop,
	type LoopEvent,
	type LoopTool,
	type ToolAnswer,
	withoutThinking,
} from "./answer.ts";
export {
	fakeAnthropic,
	type FakeMessage,
	type FakeRequest,
	type FakeStep,
	fakeText,
	type FakeTurn,
	fakeBlocks,
	fakeTurn,
} from "./fake.ts";
export { createLimits, type Meter } from "./limits.ts";
export { callFailure, createModel, type Pay } from "./model.ts";
export { costOf, type Used } from "./prices.ts";
export { createRuns, type Run } from "./runs.ts";
export { streamLines } from "./stream.ts";
