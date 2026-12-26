// What a home costs: each month, and on the day of the keys. A sum only counts what was said, and says
// what was not.

import type { Cost, CostLine, Facts } from "../contract";

type Amounts = Pick<
	Facts,
	"rent" | "charges" | "rentAll" | "bills" | "fee" | "deposit"
>;

/** Amounts are typed with cents at most: adding them must not show 850.4000000001. */
const sum = (amounts: (number | null)[]) => {
	const said = amounts.filter((n) => n !== null);
	return said.length
		? Math.round(said.reduce((a, b) => a + b, 0) * 100) / 100
		: null;
};

/** Rent with charges: as it was said, else added up when both parts are known. */
export function rentWithCharges(
	f: Pick<Facts, "rent" | "charges" | "rentAll">,
) {
	if (f.rentAll !== null) return f.rentAll;
	return f.rent !== null && f.charges !== null
		? sum([f.rent, f.charges])
		: null;
}

export function costOf(f: Amounts): Cost {
	const rentAll = rentWithCharges(f);
	const bills: CostLine = {
		key: "bills",
		label: "Energy and other bills",
		amount: f.bills,
	};
	// said in one figure, the two parts are not asked for again
	const rentLines: CostLine[] =
		f.rentAll !== null
			? [{ key: "rent", label: "Rent with charges", amount: f.rentAll }]
			: [
					{ key: "rent", label: "Rent", amount: f.rent },
					{ key: "charges", label: "Charges", amount: f.charges },
				];
	const monthlyLines = [...rentLines, bills];
	const moveInLines: CostLine[] = [
		{
			key: "rent",
			label: "First month",
			amount: rentAll ?? sum([f.rent, f.charges]),
		},
		{ key: "deposit", label: "Deposit", amount: f.deposit },
		{ key: "fee", label: "Agency fee", amount: f.fee },
	];
	const notSaid = [...monthlyLines, ...moveInLines.slice(1)]
		.filter((l) => l.amount === null)
		.map((l) => l.label);
	return {
		rentAll,
		monthly: sum(monthlyLines.map((l) => l.amount)),
		monthlyLines,
		moveIn: sum(moveInLines.map((l) => l.amount)),
		moveInLines,
		notSaid,
	};
}
