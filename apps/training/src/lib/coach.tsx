// The coach, for every screen under the shell: whom the person follows, when the app holds what they said,
// and whether the conversation inside the app is on.

import { createContext, useContext } from "react";

export type CoachView = {
	/** the server has a key to answer with: the Coach tab talks here, else it sends to their assistant */
	chat: boolean;
	/** null when the app holds nothing of anyone: no advice is then said to come from someone */
	held: {
		/** as a sentence names them: "Ada Fields", "Ada Fields and Ben Moss", "your coaches" */
		name: string;
		names: string[];
		/** how many videos, articles or chapters */
		texts: number;
		/** what they speak of the most, in words */
		topics: string[];
	} | null;
};

/** Their words around a citation (src/server/coach.functions.ts). */
export type Passage = {
	/** for a video cited without a time: the moment that backs the answer's sentence */
	at: string | null;
	/** one of the blocks is what the answer rests on */
	matched: boolean;
	/** it was said at the very moment cited */
	exact: boolean;
	/** the language of the subject: the page may be in another one */
	language: string;
	summary: string | null;
	blocks: { place: string; text: string; focus: boolean }[];
};

/** Before the answer, or without a connection on a first visit: nobody is quoted. */
export const NO_COACH: CoachView = { chat: false, held: null };

const CoachContext = createContext<CoachView>(NO_COACH);
export const CoachProvider = CoachContext.Provider;

/**
 *   const { held, name, chat } = useCoach();
 *
 * `name` reads in any sentence: "your coach" when the app holds nobody's words.
 */
export function useCoach() {
	const view = useContext(CoachContext);
	return { ...view, name: view.held?.name ?? "your coach" };
}

/** "Ada Fields’", "Ben Moss’s" */
export const possessive = (name: string) =>
	`${name}${/s$/i.test(name) ? "’" : "’s"}`;
