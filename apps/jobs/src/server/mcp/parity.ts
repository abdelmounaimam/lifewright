// The app and the assistant do the same things. The type below forces every method of the service to be
// here, with the tool that calls it or the reason why it stays in the app; mcp.test.ts runs every tool
// and listens to what it calls.

import type { JobsService } from "#/jobs/contract";

type Parity = { tool: string } | { appOnly: string };

export const PARITY: Record<keyof JobsService, Parity> = {
	today: { tool: "where_am_i" },
	offers: { tool: "read_offers" },
	offer: { tool: "read_offer" },
	applications: { tool: "read_applications" },
	application: { tool: "read_application" },
	leftOut: { tool: "read_offers" },
	before: {
		appOnly:
			"The form says it while a name is typed; the tools read it in read_offer and read_application, and are refused until the person was asked.",
	},
	insights: { tool: "read_insights" },
	texts: { tool: "read_texts" },
	facts: { tool: "read_facts" },
	companies: { tool: "read_settings" },
	search: { tool: "read_settings" },
	follow: { tool: "follow_company" },
	putBack: { tool: "follow_company" },
	unfollow: { tool: "follow_company" },
	refollow: { tool: "follow_company" },
	addOffer: { tool: "add_offer" },
	decide: { tool: "decide_offer" },
	undecide: { tool: "decide_offer" },
	removeOffer: { tool: "remove" },
	restoreOffer: { tool: "remove" },
	addApplication: { tool: "save_application" },
	changeApplication: { tool: "save_application" },
	removeApplication: { tool: "remove" },
	restoreApplication: { tool: "remove" },
	askToPrepare: {
		appOnly: "It asks the assistant: an assistant that is here has been asked.",
	},
	withdrawAsk: {
		appOnly: "It takes back what they asked of the assistant from their phone.",
	},
	addStep: { tool: "add_step" },
	removeStep: { tool: "remove" },
	restoreStep: { tool: "remove" },
	setWaiting: { tool: "set_waiting" },
	saveText: { tool: "prepare_text" },
	setWords: { tool: "save_their_words" },
	agree: {
		appOnly:
			"Their yes to the exact words is theirs: in a conversation they say it there, and nobody records it for them.",
	},
	disagree: { appOnly: "It takes back a yes that only they can give." },
	removeText: { tool: "remove" },
	restoreText: { tool: "remove" },
	markText: { tool: "mark_text" },
	removeMark: { tool: "remove" },
	restoreMark: { tool: "remove" },
	saveFact: { tool: "save_fact" },
	linkFact: { tool: "link_fact" },
	removeFact: { tool: "remove" },
	restoreFact: { tool: "remove" },
	setSearch: { tool: "change_settings" },
};

/** Each screen, and the tools that give the same. */
export const SCREENS: Record<string, string[]> = {
	"/": ["where_am_i", "read_offers", "read_offer", "computer_work"],
	"/applications": ["read_applications", "read_application"],
	"/insights": ["read_insights"],
	"/texts": ["read_texts", "read_lessons", "read_facts"],
	"/settings": ["read_settings"],
};
