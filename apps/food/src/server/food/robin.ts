// The invented person the tests ask as, and what the log knows of them. Not imported by the app.

import type { Me } from "./me";

/** British English, kcal and kg, an hour ahead of UTC. */
export const ROBIN = {
	owner: "robin",
	name: "Robin",
	locale: "en-GB",
	timeZone: "Europe/Berlin",
	currency: "GBP",
	units: { weight: "kg", height: "cm", energy: "kcal", distance: "km" },
	weekStartsOn: 1,
	today: "2026-11-21",
	answers: {},
	subject: {
		name: "Robin",
		pronouns: "they",
		language: "en",
		locale: "en-GB",
		timeZone: "Europe/Berlin",
		country: "GB",
		currency: "GBP",
		units: { weight: "kg", height: "cm", energy: "kcal", distance: "km" },
		weekStartsOn: 1,
		principles: [],
	},
} as unknown as Me;

/** Robin with a daily target, losing weight slowly. */
export const ROBIN_ANSWERS = {
	goal: "lose",
	energyTarget: 2100,
	proteinTarget: 120,
} as const;

/** Robin reading their foods in French, with everything else as it is. */
export const ROBIN_FR = {
	...ROBIN,
	answers: ROBIN_ANSWERS,
	subject: { ...ROBIN.subject, language: "fr" },
} as Me;
