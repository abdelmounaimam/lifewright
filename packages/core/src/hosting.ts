// Where the apps of a person are on the internet: profile/hosting.json, written by `lw deploy`. Names and
// addresses, never a secret: it is saved with the profile, so another computer of the person finds the
// same apps.

import { z } from "zod";

export const hostingSchema = z.strictObject({
	version: z.literal(1),
	provider: z.literal("railway"),
	project: z.string().min(1),
	environment: z.string().min(1),
	/** the service that holds the one database, a schema per app. null: not made yet */
	database: z.string().min(1).nullable().default(null),
	/** where the machines are; null: where the host decides */
	region: z.string().min(1).nullable().default(null),
	apps: z
		.record(
			z.string(),
			z.strictObject({
				service: z.string().min(1),
				/** null: not made yet */
				url: z.url().nullable().default(null),
				/** the data is there, and nowhere else. false: on its way, this computer still has the truth */
				live: z.boolean().default(false),
				/** the computer that holds the data until then; null: there was none */
				from: z.string().nullable().default(null),
				/** the code that runs, and the settings it was started with, as `lw` names them */
				code: z.string().nullable().default(null),
				settings: z.string().nullable().default(null),
			}),
		)
		.default({}),
});

export type Hosting = z.output<typeof hostingSchema>;

/** Railway's name for the place nearest to someone, from their time zone. null: no good guess. */
export function regionNear(timeZone: string): string | null {
	const [area, city = ""] = timeZone.split("/");
	if (["Europe", "Africa", "Arctic", "Atlantic", "Indian"].includes(area))
		return "europe-west4-drams3a";
	if (area === "Asia")
		return /^(?:Amman|Baghdad|Baku|Beirut|Damascus|Dubai|Famagusta|Gaza|Hebron|Jerusalem|Kuwait|Muscat|Nicosia|Qatar|Bahrain|Riyadh|Tbilisi|Tehran|Yerevan|Aden)$/.test(
			city,
		)
			? "europe-west4-drams3a"
			: "asia-southeast1-eqsg3a";
	if (["Australia", "Pacific", "Antarctica"].includes(area))
		return city === "Honolulu" ? null : "asia-southeast1-eqsg3a";
	if (area !== "America") return null;
	return /^(?:Los_Angeles|Vancouver|Tijuana|Anchorage|Juneau|Sitka|Nome|Whitehorse|Dawson|Phoenix|Denver|Boise|Edmonton|Hermosillo)$/.test(
		city,
	)
		? null
		: "us-east4-eqdc4a";
}
