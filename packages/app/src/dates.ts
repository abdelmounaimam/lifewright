// Days, as every table and screen writes them: "2026-04-09", in the time zone of the person. A day is
// text, never a Date: a Date moves to the day before or after when it crosses a time zone.

/** The day it is now (or at `at`) in a time zone. */
export function dayIn(timeZone: string, at = new Date()): string {
	const parts = new Intl.DateTimeFormat("en", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(at);
	const part = (type: string) => parts.find((p) => p.type === type)?.value;
	return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The hour it is now (0 to 23) in a time zone. */
export const hourIn = (timeZone: string, at = new Date()): number =>
	Number(
		new Intl.DateTimeFormat("en", {
			timeZone,
			hour: "2-digit",
			hourCycle: "h23",
		}).format(at),
	);

/** A real day written YYYY-MM-DD: "2026-02-30" is not one. */
export function isDay(x: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
	const d = new Date(`${x}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(x);
}

export function addDays(day: string, days: number): string {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** From one day to another: 1 is the next day, a minus is before. */
export const daysBetween = (from: string, to: string): number =>
	Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The first day of the week that holds `day`. `startsOn`: 1 is Monday, 7 (or 0) is Sunday. */
export function weekOf(day: string, startsOn: number): string {
	const at = new Date(`${day}T00:00:00Z`).getUTCDay();
	return addDays(day, -((at - startsOn + 7) % 7));
}

const written = new Map<string, string>();

/**
 * The one place that decides how days and hours are written. The screens are in English, so are the names of
 * the days and months, whatever language the person speaks; the order of a date and the clock are those of
 * their country. Give what it returns to Intl, never their own locale: "jeu. 31 déc." has no place in an
 * English sentence. Numbers have no words: they keep the locale of the person.
 */
export function wordsIn(locale: string): string {
	let words = written.get(locale);
	if (!words) {
		words = englishFor(locale);
		written.set(locale, words);
	}
	return words;
}

function englishFor(locale: string): string {
	const { language, region } = new Intl.Locale(locale).maximize();
	const english = `en-${region}`;
	if (new Intl.DateTimeFormat(english).resolvedOptions().locale === english)
		return language === "en" ? locale : english;
	// nobody wrote down how English is written there: the habits of the language of the country
	const own =
		language === "en"
			? `${new Intl.Locale(`und-${region}`).maximize().language}-${region}`
			: locale;
	const habits = new Intl.DateTimeFormat(own, {
		month: "short",
		day: "numeric",
		hour: "numeric",
	});
	const order = habits.formatToParts(0).map((p) => p.type);
	const base = order.indexOf("day") < order.indexOf("month") ? "GB" : "US";
	const clock = /^h1/.test(habits.resolvedOptions().hourCycle ?? "")
		? "h12"
		: "h23";
	return `en-${base}-u-hc-${clock}`;
}

/** A day in words: "Thu 9 Apr", "Thu, Apr 9". */
export const formatDay = (
	day: string,
	locale: string,
	options: Intl.DateTimeFormatOptions = {
		weekday: "short",
		day: "numeric",
		month: "short",
	},
) =>
	new Intl.DateTimeFormat(wordsIn(locale), {
		...options,
		timeZone: "UTC",
	}).format(new Date(`${day}T00:00:00Z`));

/** An hour kept as text, "18:05", with their clock: "09:05", "9:05 AM". */
export function formatTime(time: string, locale: string): string {
	const words = wordsIn(locale);
	const { hour12 } = new Intl.DateTimeFormat(words, {
		hour: "numeric",
	}).resolvedOptions();
	return new Intl.DateTimeFormat(words, {
		hour: hour12 ? "numeric" : "2-digit",
		minute: "2-digit",
		timeZone: "UTC",
	}).format(new Date(`2026-01-01T${time.slice(0, 5)}:00Z`));
}

/** A moment, where the person is: "31 Dec, 18:05". */
export const formatMoment = (
	at: number | string | Date,
	{ locale, timeZone }: { locale: string; timeZone: string },
	options: Intl.DateTimeFormatOptions = {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	},
) =>
	new Intl.DateTimeFormat(wordsIn(locale), { ...options, timeZone }).format(
		new Date(at),
	);
