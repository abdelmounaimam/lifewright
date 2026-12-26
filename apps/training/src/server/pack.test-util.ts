// What an invented coach said, for the tests: Ada Fields, who has opinions about chairs and socks, and a
// guest. Nothing in it is advice of anyone.

import type { KnowledgePack } from "@lifewright/core/knowledge";

const VIDEO = "stairsVid01";

export const PACK: KnowledgePack = {
	version: 1,
	subject: {
		version: 1,
		name: "Ada Fields on lifting",
		why: "Chosen for the tests.",
		language: "en",
		topics: {
			exercises: "how to do each one",
			habits: "what surrounds a session",
		},
		voices: [{ name: "Ada Fields", who: "an invented coach" }],
		notCovered: ["swimming"],
	},
	texts: [
		{
			id: VIDEO,
			title: "Squats in odd socks",
			author: "Ada Fields",
			date: "2015-04",
			link: `https://www.youtube.com/watch?v=${VIDEO}`,
			kind: "video",
			obtained: "written for the tests",
			summary: "She squats in odd socks and changes her mind about chairs.",
		},
		{
			id: "a-letter",
			title: "A letter on rows",
			author: "Ada Fields",
			date: "2012",
			link: "",
			kind: "notes",
			obtained: "written for the tests",
			summary: "One letter about rows.",
		},
	],
	statements: [
		{
			id: "a-letter#1",
			topic: "exercises",
			says: "The front squat is best learned on a red carpet.",
			place: "§ 2",
			quote: "I learned the front squat on a red carpet, and so should you.",
			kind: "advice",
			question: "Where do I learn the front squat?",
			words: ["floor", "learn"],
			replacedBy: `${VIDEO}#1`,
		},
		{
			id: `${VIDEO}#1`,
			topic: "exercises",
			says: "The front squat is best learned beside a blue chair.",
			place: "2:05",
			quote: "Forget the carpet: put a blue chair next to your front squat.",
			kind: "advice",
			question: "Where do I learn the front squat?",
			words: ["chair", "learn"],
		},
		{
			id: `${VIDEO}#2`,
			topic: "exercises",
			says: "A front squat is louder in winter.",
			place: "7:40",
			quote: "In winter the front squat makes more noise.",
			kind: "opinion",
			voice: "Ben Moss",
			question: "Does the season change a squat?",
			words: ["noise"],
		},
	],
	synthesis: "Blue chairs, odd socks.",
};

/** As `pnpm lw know give` sends it. */
export const PACK_TEXT = JSON.stringify(PACK);
