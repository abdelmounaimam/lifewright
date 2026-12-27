// A home against what the person asked. It never gives a score: it says what fits, what does not, and
// what nobody said.

import type { Check, Facts, Fit, Search } from "../contract";
import { rentWithCharges } from "./cost";
import { holds } from "./words";

/** 500 square feet are 46.45 square metres and a little more: a surface is compared as it is read. */
const ROUNDED_M2 = 0.05;

export function fitOf(
	facts: Omit<Facts, "description" | "pasted">,
	s: Search,
): Fit {
	const checks: Check[] = [];
	const check = (
		key: string,
		label: string,
		/** null: not said */
		ok: boolean | null,
		soft = false,
	) =>
		checks.push({
			key,
			label,
			state: ok === null ? "unknown" : ok ? "ok" : "off",
			soft,
		});

	if (s.rentMax !== null) {
		const all = rentWithCharges(facts);
		check(
			"rent",
			"Rent with charges",
			all !== null
				? all <= s.rentMax
				: // the rent alone is already too much: charges only add to it
					facts.rent !== null && facts.rent > s.rentMax
					? false
					: null,
			s.giveUpFirst === "rent",
		);
	}
	if (s.surfaceMin !== null)
		check(
			"surface",
			"Surface",
			facts.surface === null
				? null
				: facts.surface + ROUNDED_M2 >= s.surfaceMin,
			s.giveUpFirst === "surface",
		);
	if (s.furnished !== "any")
		check(
			"furnished",
			s.furnished === "yes" ? "Furnished" : "Not furnished",
			facts.furnished === null
				? null
				: facts.furnished === (s.furnished === "yes"),
		);
	if (s.places.length) {
		const where = [facts.place, facts.address].filter(Boolean).join(" ");
		check(
			"place",
			"Place",
			where ? s.places.some((p) => holds(where, p)) : null,
			s.giveUpFirst === "distance",
		);
	}
	for (const must of s.mustHave) {
		const said = (list: string[] | null) =>
			(list ?? []).some((x) => holds(x, must) || holds(must, x));
		check(
			`must:${must}`,
			must,
			// "no lift" next to "lift": the words against it win, the person asks again
			said(facts.hasNot) ? false : said(facts.has) ? true : null,
		);
	}

	const off = checks.filter((c) => c.state === "off");
	return {
		checks,
		level: !checks.length
			? null
			: off.length
				? off.every((c) => c.soft)
					? "close"
					: "misses"
				: checks.some((c) => c.state === "unknown")
					? "so_far"
					: "fits",
	};
}
