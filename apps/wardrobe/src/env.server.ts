// The app's own environment variables, next to the ones every app has. The one file that reads the environment.
// Without a key for pictures an outfit is laid flat; without ANTHROPIC_API_KEY the stylist's tab sends to their own assistant.

import { defineEnv, numberOr, text } from "@lifewright/app/env";

export const appEnv = defineEnv({
	// ---- pictures ----
	/** the person's own key, paid by use */
	GEMINI_API_KEY: text(),
	/** "openai": pictures are made with OPENAI_API_KEY instead. The models of each are in src/pictures/prices.ts */
	AI_PROVIDER: text(),
	OPENAI_API_KEY: text(),
	/** another model than the one of prices.ts. It is counted at the prices written there: change them with it */
	IMAGE_MODEL: text(),
	VISION_MODEL: text(),
	/** pictures made at the same time */
	PICTURES_AT_ONCE: numberOr(2),
	/** "1": pictures drawn by the app, no key and no cost (work on the screens, tests) */
	IMAGE_MOCK: text(),
	IMAGE_MOCK_DELAY_MS: numberOr(2500),
	/** 0 to 1: how many of the drawn pictures fail */
	IMAGE_MOCK_FAIL_RATE: numberOr(0),
	/** "1": the page of a link may be on this computer. For tests, never on the internet */
	LINKS_FROM_THIS_COMPUTER: text(),

	// ---- the stylist ----
	ANTHROPIC_API_KEY: text(),
	/** the model that answers, and the small one that titles a conversation */
	AGENT_MODEL: text(),
	TITLE_MODEL: text(),
	/** dollars: what one answer may cost, and everyone's answers of one day */
	MAX_TURN_USD: numberOr(0.5),
	DAILY_USD_CAP: numberOr(3),
	/** messages one person may send in an hour */
	MESSAGES_PER_HOUR: numberOr(40),
	/** "1": the stylist may search the web, a few times in an answer. About one cent a search, on the same key */
	STYLIST_WEB_SEARCH: text(),
	/** "1": answers written in the code, no key and no cost */
	FAKE_LLM: text(),
	FAKE_LLM_DELAY_MS: numberOr(0),
});

export const mockPictures = () => appEnv.get("IMAGE_MOCK") === "1";
export const pictureProvider = (): "google" | "openai" =>
	appEnv.get("AI_PROVIDER") === "openai" ? "openai" : "google";
export const pictureKey = () =>
	pictureProvider() === "openai"
		? appEnv.get("OPENAI_API_KEY")
		: appEnv.get("GEMINI_API_KEY");
/** A picture can be made: a key, or the ones the app draws. */
export const picturesAreOn = () => mockPictures() || Boolean(pictureKey());
/** The conversation works: a key, or the written answers. */
export const stylistIsOn = () =>
	appEnv.get("FAKE_LLM") === "1" || Boolean(appEnv.get("ANTHROPIC_API_KEY"));
