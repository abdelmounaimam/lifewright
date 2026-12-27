// What a screen can do, a tool can do. Every method of the service that writes names its tool, or says
// why it stays in the app. parity.test.ts plays each tool and checks it.

import type { HousingService } from "../service.server";

export const METHODS = {
	today: "read",
	homes: "read",
	home: "read",
	contacts: "read",
	visits: "read",
	search: "read",
	file: "read",
	addHome: { tool: "add_homes" },
	paste: {
		appOnly:
			"keeps links and messages for the assistant to read later: a tool call reads them now and uses add_homes",
	},
	updateHome: { tool: "update_home" },
	putFactsBack: { tool: "update_home" },
	decide: { tool: "decide_home" },
	join: { tool: "join_homes" },
	separate: { tool: "join_homes" },
	removeHome: { tool: "update_home" },
	restoreHome: { tool: "update_home" },
	setWay: { tool: "set_way" },
	addContact: { tool: "write_contact" },
	updateContact: { tool: "write_contact" },
	removeContact: { tool: "write_contact" },
	restoreContact: { tool: "write_contact" },
	addStep: { tool: "note_step" },
	removeStep: { tool: "note_step" },
	restoreStep: { tool: "note_step" },
	addVisit: { tool: "add_visit" },
	updateVisit: { tool: "update_visit" },
	removeVisit: { tool: "update_visit" },
	restoreVisit: { tool: "update_visit" },
	askVisit: { tool: "ask_later" },
	askMessage: { tool: "ask_later" },
	withdraw: { tool: "ask_later" },
	saveSearch: { tool: "update_search" },
	addPaper: { tool: "set_paper" },
	updatePaper: { tool: "set_paper" },
	removePaper: { tool: "set_paper" },
	restorePaper: { tool: "set_paper" },
	take: {
		appOnly:
			"the door of the computer: only a run of the worker gives what a client found",
	},
} as const satisfies Record<
	keyof HousingService,
	"read" | { tool: string } | { appOnly: string }
>;

/** Every screen, and the tools that give what it shows. */
export const READS = {
	"Today (/)": ["get_today"],
	"Homes (/homes)": ["list_homes", "get_home", "compare_homes"],
	"Contacts (/contacts)": ["list_contacts"],
	"Visits (/visits)": ["list_visits", "compare_homes"],
	"Settings (/settings)": ["get_search"],
} as const;
