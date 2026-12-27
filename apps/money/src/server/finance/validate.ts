// Zod schemas of every FinanceService input. The server functions (api.functions.ts) and the service
// itself parse with them, so a screen, an MCP tool and a test all go through the same checks.

import { z } from "zod";

import { CATEGORIES, type CategoryCode } from "#/bank/categorize";
import { ENVELOPES, type EnvelopeId } from "#/finance/contract";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const day = z.string().regex(DAY, "a day YYYY-MM-DD");
export const month = z.string().regex(MONTH, "a month YYYY-MM");
/** Far above any amount of a person in any currency (a house in rupiah), far below what a number holds. */
const MAX_CENTS = 10_000_000_000_000;
const cents = z.number().int().min(-MAX_CENTS).max(MAX_CENTS);
const positiveCents = z.number().int().min(0).max(MAX_CENTS);
const shortText = (max = 200) => z.string().trim().max(max);
const id = z.string().min(1).max(200);

export const category = z.enum(
	CATEGORIES.map((c) => c.code) as [CategoryCode, ...CategoryCode[]],
);
export const envelope = z.enum(
	ENVELOPES.map((e) => e.id) as [EnvelopeId, ...EnvelopeId[]],
);
export const accountRole = z.enum([
	"main",
	"emergency",
	"project",
	"zakat",
	"tax",
	"travel",
	"purchases",
	"spending",
	"other",
]);
export const goalKind = z.enum([
	"emergency",
	"debt",
	"purchase",
	"provision",
	"project",
	"custom",
]);

export const monthArg = z.object({ month: month.optional() }).default({});

export const affordQuery = z.object({
	amountCents: positiveCents,
	envelope: envelope.optional(),
	day: day.optional(),
	goalId: id.optional(),
});

export const transactionQuery = z.object({
	q: shortText(100).optional(),
	envelope: z.union([envelope, z.literal("none")]).optional(),
	category: category.optional(),
	accountId: id.optional(),
	from: day.optional(),
	to: day.optional(),
	minCents: positiveCents.optional(),
	maxCents: positiveCents.optional(),
	toReview: z.boolean().optional(),
	limit: z.number().int().min(1).max(200).optional(),
	cursor: z.string().max(500).optional(),
});

export const categorizeInput = z.object({
	txId: id,
	category,
	always: z.boolean(),
});
export const setNoteInput = z.object({
	txId: id,
	note: shortText(500).nullable(),
});
export const setPocketInput = z.object({ txId: id, pocketId: id.nullable() });
export const markDebtInput = z.object({
	txId: id,
	isDebtRepayment: z.boolean(),
});
export const setExceptionalInput = z.object({
	txId: id,
	exceptional: z.boolean(),
});

export const sayPayInput = z.object({ txId: id, isPay: z.boolean() });

const planLine = z.object({ envelope, amountCents: positiveCents });
export const updatePlanInput = z.object({
	fromMonth: month,
	lines: z.array(planLine).max(ENVELOPES.length).optional(),
	savingsTargetCents: positiveCents.optional(),
	debtTargetCents: positiveCents.optional(),
	expectedNetCents: positiveCents.optional(),
	livingCents: positiveCents.min(1).optional(),
	reason: shortText(300).min(1),
});
export const moveBudgetInput = z
	.object({
		month,
		from: envelope,
		to: envelope,
		amountCents: positiveCents.min(1),
	})
	.refine((v) => v.from !== v.to, "from and to must differ");

export const manualInput = z.object({
	kind: z.enum(["debt_repayment", "asset", "income", "expense"]),
	day,
	amountCents: positiveCents,
	label: shortText(120).min(1),
	envelope: envelope.nullable().default(null),
	category: category.nullable().optional(),
	fromCash: z.boolean().optional(),
	note: shortText(500).nullable().default(null),
});

const monthDay = z.number().int().min(1).max(31);
export const sayBalanceInput = z.object({
	cents: cents.optional(),
	day: day.optional(),
	toLeaveCents: positiveCents.nullable().optional(),
	payIn: z.boolean().optional(),
	homeDay: monthDay.optional(),
	notLeft: z.object({ what: shortText(200).min(1), day }).optional(),
	leftAlready: z
		.array(z.object({ what: shortText(200).min(1), day }))
		.max(50)
		.optional(),
});

export const editLineInput = z.object({
	txId: id,
	kind: z.enum(["income", "expense"]).optional(),
	day: day.optional(),
	amountCents: positiveCents.min(1).optional(),
	label: shortText(120).min(1).optional(),
});

export const removeLinesInput = z.object({
	ids: z.array(id).min(1).max(1000),
});

/** What one call may bring: a year of an ordinary account is two or three calls. */
export const MAX_IMPORT_LINES = 500;

export const importInput = z.object({
	lines: z
		.array(
			z.object({
				day,
				amountCents: cents.refine((v) => v !== 0, "an amount of zero"),
				label: shortText(200).min(1),
				category: category.nullable().optional(),
				note: shortText(500).nullable().optional(),
			}),
		)
		.min(1)
		.max(MAX_IMPORT_LINES),
	dryRun: z.boolean().optional(),
	addSimilar: z.boolean().optional(),
	addSame: z.boolean().optional(),
	balance: z.object({ cents, day }).optional(),
});

export const goalInput = z.object({
	id: id.optional(),
	kind: goalKind,
	name: shortText(80).min(1),
	targetCents: positiveCents,
	targetDay: day.nullable().optional(),
	accountId: id.nullable().optional(),
	manualCents: positiveCents.optional(),
	activeFrom: day.nullable().optional(),
	priority: z.number().int().min(1).max(100).optional(),
	note: shortText(500).nullable().optional(),
	archived: z.boolean().optional(),
});

export const expectedInput = z.object({
	direction: z.enum(["in", "out"]),
	day,
	amountCents: positiveCents,
	label: shortText(120).min(1),
	exceptional: z.boolean().default(false),
});

export const accountRoleInput = z.object({
	accountId: id,
	role: accountRole,
	/** a derived pocket only: the name the person gives it */
	name: shortText(60).min(1).optional(),
});

export const reviewAnswerInput = z.object({
	month,
	envelope,
	worthIt: z.enum(["more", "same", "less"]),
});

export const idInput = z.object({ id });
export const keyInput = z.object({ key: z.string().min(1).max(300) });

// ---- settings ----

const payday = z.object({
	rule: z.union([monthDay, z.literal("last_business_day")]),
	minSalaryCents: positiveCents,
	employerHints: z.array(shortText(80)).max(20),
	notPay: z.array(shortText(80)).max(200).optional(),
	rhythm: z
		.object({
			every: z.enum(["two_weeks", "week", "twice", "month", "changes", "none"]),
			from: day.nullish(),
			days: z.tuple([monthDay, monthDay]).nullish(),
			eachCents: positiveCents.nullish(),
		})
		.nullish(),
	settledDay: day.nullish(),
});
const loan = z.object({
	name: shortText(80),
	initialCents: positiveCents,
	startDay: day,
	plan: z.array(z.object({ month, amountCents: positiveCents })).max(120),
	matchers: z.array(shortText(80)).max(20),
	monthlyCents: positiveCents.optional(),
});
/** in whole units of the currency; null: not given */
const gramPrice = z.number().positive().max(1_000_000_000).nullable();
const zakat = z.object({
	nisab: z.enum(["silver", "gold"]).nullable(),
	continuity: z.enum(["strict", "start_end"]).nullable(),
	deductDebts: z.boolean().nullable(),
	goldPerGram: gramPrice,
	silverPerGram: gramPrice,
	pricesAsOf: day.nullable(),
	hawlStart: day.nullable(),
	paidThisHawl: z.boolean(),
});
const rules = z.object({ interestFree: z.boolean(), zakat: z.boolean() });
const emergencyLevels = z
	.array(z.object({ label: shortText(40).min(1), cents: positiveCents.min(1) }))
	.min(1)
	.max(6)
	.refine(
		(l) => l.every((x, i) => i === 0 || x.cents > (l[i - 1]?.cents ?? 0)),
		"each level is higher than the one before",
	);

/** Meal vouchers for one budget month, over the monthly default: 0 is none that month, null (in a patch)
 * removes the month's amount so the default applies again. */
const mealVouchersByMonth = z
	.record(month, positiveCents.nullable())
	.refine((r) => Object.keys(r).length <= 240, "too many months");

export const settingsSchema = z.object({
	payday,
	// said with sayBalance only: no patch carries them
	balances: z
		.array(
			z.object({
				cents,
				day,
				at: z.string(),
				toLeaveCents: positiveCents.nullable(),
				payIn: z.boolean().optional(),
				notLeft: z.array(z.object({ what: z.string(), day })).optional(),
			}),
		)
		.optional(),
	home: z
		.object({ guessed: z.boolean().optional(), day: monthDay.nullish() })
		.optional(),
	writtenSince: day.optional(),
	bufferCents: positiveCents,
	mealVouchersMonthlyCents: positiveCents,
	// a patch merged into the stored settings keeps its nulls: dropped here, never stored
	mealVouchersByMonth: mealVouchersByMonth.optional().transform((r) => {
		const kept = Object.entries(r ?? {}).filter(
			(e): e is [string, number] => e[1] !== null,
		);
		return kept.length
			? Object.fromEntries(kept.sort((a, b) => a[0].localeCompare(b[0])))
			: undefined;
	}),
	hourlyRateCents: positiveCents,
	loan,
	rules,
	zakat,
	// none while the pay is not known: the other settings must still save
	emergencyLevels: z.union([z.array(z.never()).length(0), emergencyLevels]),
});

export const settingsPatch = z.object({
	payday: payday.partial().optional(),
	bufferCents: positiveCents.optional(),
	mealVouchersMonthlyCents: positiveCents.optional(),
	mealVouchersByMonth: mealVouchersByMonth.optional(),
	hourlyRateCents: positiveCents.optional(),
	loan: loan.partial().optional(),
	zakat: zakat.partial().optional(),
	rules: rules.partial().optional(),
	emergencyLevels: emergencyLevels.optional(),
});

export const syncInput = z
	.object({ attended: z.boolean().optional() })
	.default({});

export { cents };
