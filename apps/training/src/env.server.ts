// The app's own environment variables, next to the ones every app has. The one file that reads the
// environment. All of them are about the conversation in the coach tab: without ANTHROPIC_API_KEY the
// tab sends to their own assistant instead.

import { defineEnv, numberOr, text } from "@lifewright/app/env";

export const appEnv = defineEnv({
	/** the key of the person whose copy this is, paid by use */
	ANTHROPIC_API_KEY: text(),
	/** the model that answers, and the small one that titles conversations and writes the thoughts */
	AGENT_MODEL: text(),
	AGENT_EFFORT: text(),
	TITLE_MODEL: text(),
	/** dollars: what one answer may cost, and everyone's answers of one day */
	MAX_TURN_USD: numberOr(0.8),
	DAILY_USD_CAP: numberOr(5),
	/** messages one person may send in an hour */
	MESSAGES_PER_HOUR: numberOr(40),
	/** "1": answers written in the code, no key and no cost (work on the screens) */
	FAKE_LLM: text(),
	/** a pause between the pieces of a written answer, to cut a stream in the middle in a test */
	FAKE_LLM_DELAY_MS: numberOr(0),
});

/** The conversation in the app works: a key, or the written answers. */
export const chatIsOn = () =>
	appEnv.get("FAKE_LLM") === "1" || Boolean(appEnv.get("ANTHROPIC_API_KEY"));
