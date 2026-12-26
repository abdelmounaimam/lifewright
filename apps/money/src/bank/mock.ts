// The demo bank: a main account, a "Savings" pocket and a "Big project" pocket, about 15 months of history
// up to today, all invented. Nobody's money: the app says "Demo data" while it is on.
//
// Two lives. alexLife() is one invented person with a story (a job that ends, two months without pay, a
// new job, a loan from a friend, a bonus, a raise): the tests and the previews. steadyLife() is what a
// person sees before they connect their bank: the same shops, on their own answers (what they earn, their
// home, their loan), at the size of what is left each month.
//
// The simulation always starts at MOCK_ANCHOR (or earlier if asked for an older "now"), each day has its
// own seeded RNG, and nothing depends on "now" except where the history stops: ids and amounts of past
// days never move between syncs, like a real bank. Card lines of the last 2 days are pending.

import { createHash } from "node:crypto";

import { currencyDigits } from "#/lib/money";

import { cleanMerchant } from "./merchant";
import type { BankProvider } from "./provider";
import {
	type Balance,
	type BankAccount,
	BankError,
	type BankTransaction,
	type Consent,
	type DateRange,
	isIsoDay,
	toIsoDay,
} from "./types";

export const MOCK_ACCOUNT_IDS = {
	main: "demo_main",
	savings: "demo_savings",
	project: "demo_project",
} as const;

export const DEMO_BANK = "Demo Bank";

type AccountKey = keyof typeof MOCK_ACCOUNT_IDS;

const POCKET_LABEL: Record<Exclude<AccountKey, "main">, string> = {
	savings: "Savings",
	project: "Big project",
};

const accountsOf = ({ currency, country }: DemoLife): BankAccount[] => [
	{
		id: MOCK_ACCOUNT_IDS.main,
		provider: "mock",
		name: `Main · ${currency}`,
		iban: `${country}12 **** **** **** 0417`,
		currency,
		type: "current",
	},
	{
		id: MOCK_ACCOUNT_IDS.savings,
		provider: "mock",
		name: POCKET_LABEL.savings,
		iban: null,
		currency,
		type: "savings",
	},
	{
		id: MOCK_ACCOUNT_IDS.project,
		provider: "mock",
		name: POCKET_LABEL.project,
		iban: null,
		currency,
		type: "pocket",
	},
];

export const MOCK_ANCHOR = "2025-08-01";
export const MOCK_HISTORY_MONTHS = 15;
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- dates and randomness

const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) =>
	toIsoDay(new Date(dayMs(iso) + n * DAY_MS));
const weekday = (iso: string) => new Date(dayMs(iso)).getUTCDay(); // 0 Sunday
const ymOf = (iso: string) => iso.slice(0, 7);

/** The day the pay lands in calendar month `ym`, moved back from a weekend. */
function paydayOf(ym: string, rule: number | "last_business_day"): string {
	const [y, m] = ym.split("-").map(Number) as [number, number];
	const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
	const dom = rule === "last_business_day" ? last : Math.min(rule, last);
	let d = `${ym}-${String(dom).padStart(2, "0")}`;
	while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, -1);
	return d;
}

function monthIndex(ym: string): number {
	const [y, m] = ym.split("-").map(Number) as [number, number];
	return y * 12 + (m - 1);
}

const ymFrom = (idx: number) =>
	`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;

function firstOfMonthsAgo(iso: string, months: number): string {
	return `${ymFrom(monthIndex(ymOf(iso)) - months)}-01`;
}

function hash32(s: string): number {
	return createHash("sha256").update(s).digest().readUInt32LE(0);
}

/** mulberry32 */
function rngFrom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function uuidFrom(s: string): string {
	const h = createHash("sha256").update(s).digest("hex");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// ---------------------------------------------------------------- merchant catalogue
// Amounts in whole units, at Alex's size.

interface Shop {
	w: number;
	d: string[];
	mcc?: string;
	min: number;
	max: number;
}

const GROCERIES: Shop[] = [
	{
		w: 5,
		d: ["GREEN MARKET 12", "Green Market", "GREEN MARKET EXPRESS"],
		mcc: "5411",
		min: 5,
		max: 27,
	},
	{ w: 3, d: ["LIDL 0823", "Lidl"], mcc: "5411", min: 15, max: 47 },
	{ w: 2, d: ["ALDI STORES", "Aldi"], mcc: "5411", min: 14, max: 52 },
	{ w: 2, d: ["CARREFOUR MARKET"], mcc: "5411", min: 12, max: 38 },
	{ w: 1, d: ["SUNRISE GROCERS"], mcc: "5411", min: 6, max: 21 },
];

const EATING_OUT: Shop[] = [
	{ w: 5, d: ["UBER *EATS", "Uber Eats"], mcc: "5814", min: 11, max: 29 },
	{ w: 3, d: ["Deliveroo", "DELIVEROO"], mcc: "5812", min: 12, max: 27 },
	{ w: 2, d: ["MCDONALDS 1140"], mcc: "5814", min: 6.5, max: 12 },
	{ w: 2, d: ["BURGER KING"], mcc: "5814", min: 7.5, max: 13 },
	{ w: 1, d: ["PIZZA CORNER"], mcc: "5812", min: 11, max: 21 },
	{ w: 1, d: ["SUMUP *NOODLE BAR"], mcc: "5814", min: 8, max: 15 },
];

/** Daily small habit: coffee, bakery, a snack at the corner shop. */
const HABIT: Shop[] = [
	{ w: 3, d: ["CORNER BAKERY"], mcc: "5462", min: 1.6, max: 6.2 },
	{ w: 2, d: ["STARBUCKS 4417"], mcc: "5814", min: 3.9, max: 6.8 },
	{ w: 2, d: ["Green Market"], mcc: "5411", min: 2.1, max: 7.5 },
];

const TRANSPORT_EXTRA: Shop[] = [
	{ w: 3, d: ["UBER *TRIP", "Uber"], mcc: "4121", min: 7, max: 19 },
	{ w: 2, d: ["NORTH RAILWAY"], mcc: "4112", min: 14, max: 44 },
];

const SHOPPING: Shop[] = [
	{
		w: 4,
		d: ["AMZN Mktp*{ref}", "AMAZON PAYMENTS"],
		mcc: "5999",
		min: 7,
		max: 48,
	},
	{ w: 2, d: ["DECATHLON"], mcc: "5941", min: 7, max: 39 },
	{ w: 1, d: ["PRIMARK"], mcc: "5651", min: 8, max: 31 },
	{ w: 1, d: ["H&M"], mcc: "5651", min: 10, max: 36 },
	{ w: 1, d: ["VINTED"], mcc: "5699", min: 6, max: 24 },
];

const LEISURE: Shop[] = [
	{ w: 3, d: ["PALACE CINEMA"], mcc: "7832", min: 8.5, max: 12.5 },
	{ w: 3, d: ["THE CORNER BOOKSHOP"], mcc: "5942", min: 6.5, max: 19 },
	{ w: 1, d: ["STEAMGAMES.COM"], mcc: "5816", min: 4.49, max: 17.99 },
];

const HEALTH: Shop[] = [
	{ w: 1, d: ["PARK PHARMACY"], mcc: "5912", min: 3.2, max: 14.5 },
];

/** Lines no rule knows: they land in OTHER, a few a year. */
const OBSCURE: Shop[] = [
	{ w: 1, d: ["SUMUP *J HOLLIS"], min: 5, max: 17 },
	{ w: 1, d: ["PAYPAL *GUMROAD"], min: 8, max: 24 },
	{ w: 1, d: ["ZTL*THE CABIN"], min: 4, max: 11 },
];

// ---------------------------------------------------------------- lives

/** Something that happens on one day, in amounts at Alex's size. */
type Event =
	| {
			pay: number;
			to: string;
			mcc?: string;
			/** it goes through whatever is left */
			essential?: boolean;
	  }
	| { receive: number; from: string; mcc?: string }
	| { setAside: number };

/** One life the demo bank can tell. Every amount in the smallest unit of `currency`. */
export interface DemoLife {
	currency: string;
	country: string;
	/** what the amounts of the catalogue are multiplied by */
	size: number;
	payRule: number | "last_business_day";
	/** on the main account the day before the story starts */
	opening: number;
	/** the pay that lands in calendar month `ym`, null without a job */
	pay(ym: string): { cents: number; from: string; note?: string } | null;
	home(ym: string): { rent: number; energy: number; insurance: number };
	/** the loan: sent back the day after the pay of `ym` */
	loan: {
		name: string;
		repay(ym: string, day: string, repaid: Repaid): number;
	} | null;
	/** to the pockets the day after the pay of `ym`, `main` being on the main account by then */
	save(ym: string, main: number): { savings: number; project: number };
	/** how freely money goes on what can wait, 1 as usual */
	mood(ym: string): number;
	/** a month where eating out runs over */
	runsOver(ym: string): boolean;
	/** one price that goes up one day */
	streaming(ym: string): number;
	events(day: string): readonly Event[];
}

/** What went back to the lender since a day (included). */
type Repaid = (since: string) => number;

/** Alex, invented from start to end, in pounds:
 *   until 03/2026    a bookshop, £1,790 a month on the last working day
 *   04 and 05/2026   no pay; Sam lends £2,400 in two parts
 *   from 06/2026     a studio, £2,150; with a yearly bonus of £900 inside the pay of 11/2026
 *   from 01/2027     £2,480; a tax refund of £410 in 04/2027
 * Meal vouchers (£120 a month) live on a separate card and never show here. */
const ALEX_SAVES: Record<string, number> = {
	"2025-09": 10_000,
	"2025-10": 9_000,
	"2025-11": 15_000,
	"2026-01": 8_000,
	"2026-02": 12_000,
	"2026-06": 15_000,
	"2026-07": 31_000,
	"2026-08": 28_000,
	"2026-10": 36_000,
	"2026-11": 40_000,
	"2026-12": 42_000,
};

const ALEX_RUNS_OVER = new Set([
	"2025-12",
	"2026-07",
	"2026-10",
	"2026-12",
	"2027-05",
]);

const ALEX_EVENTS: Record<string, readonly Event[]> = {
	"2025-09-04": [{ receive: 18_000, from: "PAPER LANTERN: INVOICE" }],
	"2025-10-18": [{ pay: 4_800, to: "NORTH RAILWAY", mcc: "4112" }],

	"2025-12-19": [
		{ pay: 7_200, to: "NORTH RAILWAY", mcc: "4112", essential: true },
	],
	"2026-01-12": [{ pay: 3_990, to: "AMZN Mktp*7XK2LQ", mcc: "5999" }],
	"2026-01-22": [{ receive: 3_990, from: "Refund from Amazon", mcc: "5999" }],
	"2026-02-10": [
		{ pay: 4_500, to: "RIVERSIDE DENTAL", mcc: "8021", essential: true },
	],

	"2026-04-15": [{ receive: 150_000, from: "Sam: loan" }],

	"2026-05-18": [{ receive: 90_000, from: "Sam: loan" }],
	"2026-06-11": [{ receive: 920, from: "Refund from Uber Eats", mcc: "5814" }],
	"2026-07-18": [{ pay: 14_800, to: "EASYJET", mcc: "4511", essential: true }],
	"2026-09-05": [
		{ pay: 36_500, to: "SEASIDE HOTEL", mcc: "7011", essential: true },
	],
	// a new bed and a desk: the big one-off
	"2026-08-22": [{ pay: 41_250, to: "IKEA", mcc: "5712", essential: true }],
	"2026-08-23": [{ pay: 4_670, to: "HOME AND TOOLS", mcc: "5200" }],
	"2026-10-09": [{ setAside: 6_000 }],
	"2026-10-06": [
		{ pay: 3_800, to: "RIVERSIDE MEDICAL", mcc: "8011", essential: true },
	],
	"2026-11-05": [{ setAside: 3_000 }],
	"2026-11-06": [{ pay: 6_450, to: "ZARA", mcc: "5651", essential: true }],
	"2026-11-13": [
		{ pay: 3_250, to: "PARADE SHOES", mcc: "5661", essential: true },
	],
	"2026-11-25": [{ pay: 7_900, to: "AMZN Mktp*QT26K8", mcc: "5999" }],
	"2026-12-16": [
		{ pay: 2_150, to: "DECATHLON", mcc: "5941" },
		{ pay: 4_300, to: "DECATHLON", mcc: "5941" },
	],
	"2027-04-15": [{ receive: 41_000, from: "TAX OFFICE: TAX REFUND 2026" }],
};

export function alexLife(): DemoLife {
	return {
		currency: "GBP",
		country: "GB",
		size: 1,
		payRule: "last_business_day",
		opening: 48_000,
		pay: (ym) => {
			if (ym < "2026-04") return { cents: 179_000, from: "CORNER BOOKS LTD" };
			if (ym < "2026-06") return null;
			if (ym === "2026-11")
				return {
					cents: 305_000,
					from: "HARBOUR STUDIO LTD",
					note: "INCL YEARLY BONUS",
				};
			return {
				cents: ym < "2027-01" ? 215_000 : 248_000,
				from: "HARBOUR STUDIO LTD",
			};
		},
		home: () => ({ rent: 69_000, energy: 5_200, insurance: 1_300 }),
		loan: {
			name: "Sam",
			repay: (ym, _day, repaid) =>
				ym < "2026-09"
					? 0
					: Math.min(
							240_000 - repaid("2026-01-01"),
							ym < "2027-01" ? 7_500 : 30_000,
						),
		},
		save: (ym) => ({
			savings: ALEX_SAVES[ym] ?? (ym >= "2027-01" ? 51_500 : 0),
			project: ym >= "2026-12" ? 4_000 : 0,
		}),
		mood: (ym) => {
			if (ym < "2026-04") return 0.95;
			if (ym < "2026-07") return 0.75;
			return ym < "2026-12" ? 0.95 : 0.9;
		},
		runsOver: (ym) => ALEX_RUNS_OVER.has(ym),
		streaming: (ym) => (ym < "2027-02" ? 1_099 : 1_399),
		events: (day) => ALEX_EVENTS[day] ?? [],
	};
}

/** What comes back each year in a steady life, by month and day. */
const YEARLY: Record<string, readonly Event[]> = {
	"01-12": [{ pay: 3_990, to: "AMZN Mktp*7XK2LQ", mcc: "5999" }],
	"01-22": [{ receive: 3_990, from: "Refund from Amazon", mcc: "5999" }],
	"03-10": [{ pay: 4_500, to: "RIVERSIDE DENTAL", mcc: "8021" }],
	"05-16": [{ pay: 4_800, to: "NORTH RAILWAY", mcc: "4112" }],
	"07-18": [{ pay: 14_800, to: "EASYJET", mcc: "4511" }],
	"08-22": [{ pay: 21_900, to: "IKEA", mcc: "5712" }],
	"10-20": [{ pay: 3_800, to: "RIVERSIDE MEDICAL", mcc: "8011" }],
	"11-25": [{ pay: 7_900, to: "AMZN Mktp*QT26K8", mcc: "5999" }],
	"12-19": [{ pay: 7_200, to: "NORTH RAILWAY", mcc: "4112" }],
};

export interface SteadyFacts {
	currency: string;
	country: string;
	payCents: number;
	payRule: number | "last_business_day";
	housingCents: number;
	/** to the pockets each month */
	savingCents: number;
	/** what is still owed on `startDay`, and what goes back each month */
	loan: {
		name: string;
		leftCents: number;
		monthlyCents: number;
		startDay: string;
	} | null;
}

/** The same pay every month, a home, a loan being paid back: a person's own answers. */
export function steadyLife(f: SteadyFacts): DemoLife {
	const { loan } = f;
	// what Alex has left once the home and the loan are paid
	const left = f.payCents - f.housingCents - (loan?.monthlyCents ?? 0);
	const part = (share: number) => Math.round(f.housingCents * share);
	const round = 10 ** Math.max(1, Math.floor(Math.log10(f.payCents || 1)) - 1);
	return {
		currency: f.currency,
		country: f.country,
		size: Math.max(left, f.payCents * 0.1, 1) / 132_000,
		payRule: f.payRule,
		// enough to reach the first pay, whatever its day
		opening: f.payCents,
		pay: () => ({ cents: f.payCents, from: "HARBOUR STUDIO LTD" }),
		home: () => ({
			rent: f.housingCents - part(0.07) - part(0.02),
			energy: part(0.07),
			insurance: part(0.02),
		}),
		loan: loan && {
			name: loan.name,
			repay: (_ym, _day, repaid) =>
				Math.min(loan.monthlyCents, loan.leftCents - repaid(loan.startDay)),
		},
		save: (_ym, main) => ({
			// what the months before left over goes with it, in round amounts
			savings:
				Math.round(f.savingCents * 0.85) +
				Math.floor(Math.max(0, main - f.payCents * 1.2) / round) * round,
			project: Math.round(f.savingCents * 0.15),
		}),
		mood: () => 1,
		runsOver: (ym) => hash32(ym) % 5 === 0,
		streaming: () => 1_099,
		events: (day) => YEARLY[day.slice(5)] ?? [],
	};
}

// ---------------------------------------------------------------- simulation

interface SimTx {
	account: AccountKey;
	date: string;
	amount: number;
	description: string;
	counterparty: string | null;
	mcc?: string;
	card: boolean;
	internal: boolean;
	id: string;
}

interface DraftOpts {
	mcc?: string;
	card?: boolean;
	counterparty?: string | null;
	/** Fixed charges and obligations always go through; flexible spending can be declined. */
	essential?: boolean;
}

class Simulation {
	readonly seed: string;
	readonly life: DemoLife;
	readonly bal: Record<AccountKey, number>;
	readonly txs: SimTx[] = [];
	#date = "";
	#seq = 0;
	#rng: () => number = Math.random;

	constructor(seed: string, life: DemoLife) {
		this.seed = seed;
		this.life = life;
		this.bal = { main: life.opening, savings: 0, project: 0 };
	}

	/** An amount written for Alex, at the size of this life. */
	n(cents: number): number {
		return Math.round(cents * this.life.size);
	}
	/** The same for a price tag: left as it is while the size is close, whole units otherwise. */
	price(cents: number): number {
		const { size } = this.life;
		if (size >= 0.5 && size <= 2) return cents;
		const unit = 10 ** currencyDigits(this.life.currency);
		return Math.max(unit, Math.round((cents * size) / unit) * unit);
	}

	r(): number {
		return this.#rng();
	}
	between(min: number, max: number): number {
		return this.n((min + (max - min) * this.r()) * 100);
	}
	pick<T>(xs: readonly T[]): T {
		return xs[Math.floor(this.r() * xs.length)] as T;
	}
	pickShop(shops: Shop[]): Shop {
		const total = shops.reduce((s, x) => s + x.w, 0);
		let t = this.r() * total;
		for (const s of shops) {
			t -= s.w;
			if (t < 0) return s;
		}
		return shops[shops.length - 1] as Shop;
	}

	#push(
		account: AccountKey,
		amount: number,
		description: string,
		o: DraftOpts & { internal?: boolean },
	) {
		this.bal[account] += amount;
		this.txs.push({
			account,
			date: this.#date,
			amount,
			description,
			counterparty: o.counterparty ?? null,
			mcc: o.mcc,
			card: o.card ?? false,
			internal: o.internal ?? false,
			id: uuidFrom(`${this.seed}|${account}|${this.#date}|${this.#seq++}`),
		});
	}

	/** Moves money between main and a pocket, writing both lines. */
	move(
		pocket: Exclude<AccountKey, "main">,
		cents: number,
		direction: "in" | "out",
	) {
		if (cents <= 0) return;
		const label = POCKET_LABEL[pocket];
		const { currency } = this.life;
		if (direction === "in") {
			this.#push("main", -cents, `To pocket ${currency} ${label}`, {
				internal: true,
			});
			this.#push(pocket, cents, `From ${currency} Main`, { internal: true });
		} else {
			this.#push(pocket, -cents, `To ${currency} Main`, { internal: true });
			this.#push("main", cents, `From pocket ${currency} ${label}`, {
				internal: true,
			});
		}
	}

	/** Pulls from Savings (then the project for essentials) so main can pay `cents`. */
	#cover(cents: number, essential: boolean): boolean {
		const missing = cents - this.bal.main;
		if (missing <= 0) return true;
		const step = this.n(5_000);
		const want = Math.ceil((missing + this.n(2_000)) / step) * step;
		const fromSavings = Math.min(want, this.bal.savings);
		if (fromSavings >= missing) {
			this.move("savings", fromSavings, "out");
			return true;
		}
		if (!essential) return false; // card declined, the purchase does not happen
		this.move("savings", fromSavings, "out");
		const rest = Math.min(
			Math.ceil((cents - this.bal.main) / this.n(1_000)) * this.n(1_000),
			this.bal.project,
		);
		this.move("project", rest, "out");
		return true; // an essential debit may still push main slightly negative
	}

	debit(cents: number, description: string, o: DraftOpts = {}): boolean {
		if (!this.#cover(cents, o.essential ?? false)) return false;
		this.#push("main", -cents, description, o);
		return true;
	}

	credit(cents: number, description: string, o: DraftOpts = {}) {
		this.#push("main", cents, description, o);
	}

	shop(shops: Shop[], factor = 1, o: DraftOpts = {}): boolean {
		const s = this.pickShop(shops);
		const raw = this.pick(s.d).replace("{ref}", () =>
			Array.from(
				{ length: 6 },
				() => "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789"[Math.floor(this.r() * 34)],
			).join(""),
		);
		return this.debit(
			Math.max(1, Math.round(this.between(s.min, s.max) * factor)),
			raw,
			{ mcc: s.mcc, card: true, ...o },
		);
	}

	/** 0.15 when main is almost empty, 1 when there is room: people spend less when short. */
	pressure(): number {
		return Math.min(
			1,
			Math.max(
				0.15,
				(this.bal.main + this.bal.savings * 0.5 - this.n(5_000)) /
					this.n(40_000),
			),
		);
	}

	day(date: string) {
		this.#date = date;
		this.#seq = 0;
		this.#rng = rngFrom(hash32(`${this.seed}|${date}`));
		const ym = ymOf(date);
		// a pay due on a weekend comes the Friday before, which can be the month before
		const paidOn = (day: string) =>
			[-1, 0, 1]
				.map((n) => ymFrom(monthIndex(ym) + n))
				.find((m) => paydayOf(m, this.life.payRule) === day);

		const paid = paidOn(date);
		if (paid) this.#income(paid);
		this.#fixed(date, ym);
		for (const e of this.life.events(date)) this.#event(e);
		// the day after payday: family, the loan, the pockets
		const paidYesterday = paidOn(addDays(date, -1));
		if (paidYesterday) this.#afterPay(paidYesterday, date);
		this.#flexible(date, ym);
		this.#sundayTopUp(date);
	}

	#income(ym: string) {
		const p = this.life.pay(ym);
		if (!p) return;
		const month = `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
		this.credit(
			p.cents,
			`Payment from ${p.from}: SALARY ${month}${p.note ? ` ${p.note}` : ""}`,
			{ counterparty: p.from },
		);
	}

	#event(e: Event) {
		if ("setAside" in e) this.move("project", this.price(e.setAside), "in");
		else if ("receive" in e) {
			const who = (/^Refund from (.+)$/.exec(e.from)?.[1] ??
				e.from.split(":")[0]) as string;
			this.credit(
				this.price(e.receive),
				e.mcc ? e.from : `Payment from ${e.from}`,
				{ counterparty: who, mcc: e.mcc, card: Boolean(e.mcc) },
			);
		} else
			this.debit(this.price(e.pay), e.to, {
				essential: e.essential,
				mcc: e.mcc,
				card: true,
			});
	}

	#fixed(date: string, ym: string) {
		const e = { essential: true };
		const home = this.life.home(ym);
		const card = (cents: number, to: string, mcc: string) =>
			this.debit(this.price(cents), to, { ...e, mcc, card: true });
		const transfer = (cents: number, to: string, what = "") => {
			if (cents > 0)
				this.debit(cents, what ? `To ${to}: ${what}` : to, {
					...e,
					counterparty: to,
				});
		};
		switch (Number(date.slice(8, 10))) {
			case 1:
				transfer(home.rent, "NORTHSIDE LETTINGS", "Rent");
				break;
			case 2:
				card(4_600, "CITY TRANSPORT PASS", "4111");
				card(600, "CITY BIKES", "4789");
				break;
			case 3:
				card(2_750, "PEAK GYM", "7997");
				break;
			case 6:
				card(2_000, "OPENAI *CHATGPT SUBSCR", "5817");
				break;
			case 7:
				transfer(home.energy, "BRIGHT ENERGY");
				break;
			case 9:
				transfer(
					this.price(1_400) +
						(this.r() < 0.15 ? this.price(this.pick([80, 150, 310])) : 0),
					"NORTHLINE MOBILE",
				);
				break;
			case 11:
				this.debit(this.price(1_200), "RED CROSS", { mcc: "8398", card: true });
				break;
			case 12:
				card(1_199, `Spotify P${String(hash32(ym)).slice(0, 8)}`, "5815");
				break;
			case 15:
				transfer(home.insurance, "HEARTH HOME INSURANCE");
				break;
			case 24:
				card(this.life.streaming(ym), "NETFLIX.COM", "5815");
				break;
		}
		// the forgotten one: renews every year, and is never used
		if (date.slice(5) === "09-17")
			card(9_500, "AMAZON PRIME amzn.com/prime", "5968");
	}

	#afterPay(payMonth: string, date: string) {
		const { life } = this;
		if (!life.pay(payMonth)) return;
		// something for the family, most months
		if (this.r() < 0.8)
			this.debit(this.between(35, 95), "To Mum", {
				essential: true,
				counterparty: "Mum",
			});
		if (life.loan) {
			const { name } = life.loan;
			const to = `To ${name}: Loan repayment`;
			const due = life.loan.repay(payMonth, date, (since) =>
				this.txs
					.filter((t) => t.date >= since && t.description === to)
					.reduce((s, t) => s - t.amount, 0),
			);
			if (due > 0) this.debit(due, to, { essential: true, counterparty: name });
		}
		const { savings, project } = life.save(payMonth, this.bal.main);
		const floor = this.n(30_000);
		this.move(
			"savings",
			Math.min(savings, Math.max(0, this.bal.main - floor)),
			"in",
		);
		this.move(
			"project",
			Math.min(project, Math.max(0, this.bal.main - floor)),
			"in",
		);
	}

	#flexible(date: string, ym: string) {
		const wd = weekday(date);
		const dom = Number(date.slice(8, 10));
		const weekend = wd === 0 || wd === 5 || wd === 6;
		const p = this.pressure();
		const c = this.life.mood(ym);

		if (this.r() < 0.5 * p) this.shop(HABIT);
		if (this.r() < (wd === 6 ? 0.7 : 0.28) * Math.sqrt(p)) this.shop(GROCERIES);
		const eatingOut =
			0.27 * c * p * (weekend ? 1.4 : 1) * (this.life.runsOver(ym) ? 2.1 : 1);
		if (this.r() < eatingOut) this.shop(EATING_OUT, c > 1.2 ? 1.1 : 1);
		if (this.r() < 0.035 * c * p) this.shop(TRANSPORT_EXTRA);
		if (this.r() < 0.1 * c * p) this.shop(SHOPPING, c);
		if (this.r() < 0.06 * c * p * (weekend ? 1.6 : 0.8)) this.shop(LEISURE);
		if (this.r() < 0.03) this.shop(HEALTH, 1, { essential: true });
		if (this.r() < 0.045 * p)
			this.debit(
				this.price(this.pick([2_000, 2_000, 3_000, 4_000])),
				`Cash withdrawal at ${this.pick(["HIGH STREET ATM", "STATION ATM"])}`,
				{ mcc: "6011", card: true },
			);
		if (this.r() < 0.02 * p) this.shop(OBSCURE);
		if (this.r() < 0.008 * c)
			this.debit(this.between(20, 38), "BLOOM FLOWERS", {
				mcc: "5992",
				card: true,
			});
		// a haircut about once a month, less when money is tight
		if (dom >= 12 && dom <= 18 && this.r() < 0.16 * Math.min(1, c * c))
			this.debit(this.price(this.pick([1_400, 1_600, 1_800])), "BARBER SHOP", {
				mcc: "7230",
				card: true,
			});
	}

	/** On Sundays, refill the spending account from the savings when it runs low. */
	#sundayTopUp(date: string) {
		if (
			weekday(date) !== 0 ||
			this.bal.main >= this.n(15_000) ||
			this.bal.savings <= 0
		)
			return;
		this.move("savings", Math.min(this.n(12_000), this.bal.savings), "out");
	}
}

// ---------------------------------------------------------------- dataset

export interface MockDataset {
	accounts: BankAccount[];
	/** Newest first, all accounts, window only. */
	transactions: BankTransaction[];
	balances: Balance[];
	/** Balance of each account at windowStart, before its first transaction. */
	opening: Record<string, number>;
	windowStart: string;
	today: string;
}

export function generateMockData(
	seed = "money",
	now: Date = new Date(),
	life: DemoLife = alexLife(),
): MockDataset {
	const today = toIsoDay(now);
	const windowStart = firstOfMonthsAgo(today, MOCK_HISTORY_MONTHS);
	const simStart = windowStart < MOCK_ANCHOR ? windowStart : MOCK_ANCHOR;
	const sim = new Simulation(seed, life);
	const opening: Record<string, number> = {};
	for (let d = simStart; d <= today; d = addDays(d, 1)) {
		if (d === windowStart)
			for (const k of Object.keys(MOCK_ACCOUNT_IDS) as AccountKey[])
				opening[MOCK_ACCOUNT_IDS[k]] = sim.bal[k];
		sim.day(d);
	}
	const pendingFrom = addDays(today, -1);
	const transactions: BankTransaction[] = sim.txs
		.filter((t) => t.date >= windowStart)
		.map((t) => ({
			id: t.id,
			accountId: MOCK_ACCOUNT_IDS[t.account],
			bookingDate: t.date,
			valueDate: t.date,
			amountCents: t.amount,
			currency: life.currency,
			description: t.description,
			counterparty: t.counterparty,
			merchant: cleanMerchant(t.description),
			...(t.mcc ? { mcc: t.mcc } : {}),
			status:
				t.card && t.date >= pendingFrom
					? ("pending" as const)
					: ("booked" as const),
			internalTransfer: t.internal,
		}))
		.reverse();

	const accounts = accountsOf(life);
	const balances: Balance[] = [];
	for (const acc of accounts) {
		const own = transactions.filter((t) => t.accountId === acc.id);
		const start = opening[acc.id] ?? 0;
		const booked =
			start +
			own
				.filter((t) => t.status === "booked")
				.reduce((s, t) => s + t.amountCents, 0);
		const available = start + own.reduce((s, t) => s + t.amountCents, 0);
		balances.push({
			accountId: acc.id,
			amountCents: booked,
			currency: life.currency,
			asOf: today,
			kind: "booked",
		});
		balances.push({
			accountId: acc.id,
			amountCents: available,
			currency: life.currency,
			asOf: today,
			kind: "available",
		});
	}
	return {
		accounts,
		transactions,
		balances,
		opening,
		windowStart,
		today,
	};
}

// ---------------------------------------------------------------- provider

export interface MockOptions {
	seed?: string;
	/** default: the invented person of the tests */
	life?: DemoLife;
	now?: () => Date;
	/** Starting consent state, to try the UI's reconnect flows. Default active. */
	consent?: "active" | "expiring" | "expired" | "none";
}

export class MockBankProvider implements BankProvider {
	readonly id = "mock" as const;
	readonly #seed: string;
	readonly #now: () => Date;
	readonly #life: DemoLife;
	#cache: { day: string; data: MockDataset } | null = null;
	#consent: Consent;

	constructor(opts: MockOptions = {}) {
		this.#seed = opts.seed ?? "money";
		this.#now = opts.now ?? (() => new Date());
		this.#life = opts.life ?? alexLife();
		const state = opts.consent ?? "active";
		const days = state === "active" ? 150 : state === "expiring" ? 4 : -3;
		this.#consent =
			state === "none"
				? { status: "none", validUntil: null, aspsp: null }
				: {
						status: state,
						validUntil: new Date(
							this.#now().getTime() + days * DAY_MS,
						).toISOString(),
						aspsp: { name: DEMO_BANK, country: this.#life.country },
					};
	}

	#data(): MockDataset {
		const now = this.#now();
		const day = toIsoDay(now);
		if (this.#cache?.day !== day)
			this.#cache = {
				day,
				data: generateMockData(this.#seed, now, this.#life),
			};
		return this.#cache.data;
	}

	#requireConsent() {
		if (this.#consent.status === "none" || this.#consent.status === "expired")
			throw new BankError(
				"consent_expired",
				"Mock consent is not active: run startAuth/completeAuth",
			);
	}

	#requireAccount(accountId: string) {
		if (!Object.values<string>(MOCK_ACCOUNT_IDS).includes(accountId))
			throw new BankError("not_found", `Unknown account ${accountId}`);
	}

	async listAccounts(): Promise<BankAccount[]> {
		this.#requireConsent();
		return this.#data().accounts;
	}

	async getBalances(accountId: string): Promise<Balance[]> {
		this.#requireConsent();
		this.#requireAccount(accountId);
		return this.#data().balances.filter((b) => b.accountId === accountId);
	}

	async getTransactions(
		accountId: string,
		range: DateRange,
	): Promise<BankTransaction[]> {
		this.#requireConsent();
		this.#requireAccount(accountId);
		if (!isIsoDay(range.from) || !isIsoDay(range.to))
			throw new BankError("bad_request", "from and to must be YYYY-MM-DD");
		return this.#data().transactions.filter(
			(t) =>
				t.accountId === accountId &&
				t.bookingDate >= range.from &&
				t.bookingDate <= range.to,
		);
	}

	async consent(): Promise<Consent> {
		const c = this.#consent;
		if (c.validUntil && c.status !== "none") {
			const left = Date.parse(c.validUntil) - this.#now().getTime();
			return {
				...c,
				status:
					left <= 0 ? "expired" : left < 7 * DAY_MS ? "expiring" : "active",
			};
		}
		return { ...c };
	}

	async startAuth(opts: {
		redirectUrl: string;
		state: string;
	}): Promise<{ url: string }> {
		const url = new URL(opts.redirectUrl);
		url.searchParams.set("code", `mock-${hash32(opts.state).toString(16)}`);
		url.searchParams.set("state", opts.state);
		return { url: url.toString() };
	}

	async completeAuth(opts: { code: string }): Promise<Consent> {
		if (!opts.code) throw new BankError("bad_request", "Missing code");
		this.#consent = {
			status: "active",
			validUntil: new Date(this.#now().getTime() + 180 * DAY_MS).toISOString(),
			aspsp: { name: DEMO_BANK, country: this.#life.country },
		};
		return this.consent();
	}
}
