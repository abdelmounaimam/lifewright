// The shapes that are wrong in any repository. Each has a test with an invented line, and none may match in the
// code as it is: an alarm that is usually false is one that nobody reads.

export type Pattern = {
	kind: string;
	find: RegExp;
	/** false: it only looks like one */
	real?: (match: RegExpMatchArray) => boolean;
};

/** Addresses that belong to nobody: the domains reserved for examples, and robots. */
const NOBODY =
	/@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|domain\.com|example|test|invalid|localhost)$|^(?:git|noreply|no-reply)@|@users\.noreply\.github\.com$/i;
/** Names used as an example of a home folder, or that a server uses. */
const EXAMPLE_HOME =
	/^(?:you|me|user|name|username|runner|node|app|sam|alex)$/i;

const ibanIsReal = (text: string) => {
	const s = text.replaceAll(" ", "");
	if (s.length < 15 || s.length > 34) return false;
	const digits = (s.slice(4) + s.slice(0, 4))
		.split("")
		.map((c) => Number.parseInt(c, 36))
		.join("");
	return BigInt(digits) % 97n === 1n;
};

/** The check digit of a payment card. */
const cardIsReal = (text: string) => {
	const digits = text.replace(/\D/g, "").split("").reverse().map(Number);
	if (digits.length < 13 || digits.length > 19 || new Set(digits).size < 4)
		return false;
	const sum = digits.reduce((total, d, i) => {
		const n = i % 2 ? d * 2 : d;
		return total + (n > 9 ? n - 9 : n);
	}, 0);
	return sum % 10 === 0;
};

/** The key of a French social security number: 97 minus the rest, "2A" and "2B" for Corsica. */
const socialIsReal = (text: string) => {
	const s = text.replace(/\s/g, "").toUpperCase();
	if (s.length !== 15) return false;
	const number = s.slice(0, 13).replace("2A", "19").replace("2B", "18");
	return (
		/^\d{13}$/.test(number) &&
		97n - (BigInt(number) % 97n) === BigInt(s.slice(13))
	);
};

/** Written to be read by people, or the name of something: not a value that a machine drew. */
const PLACEHOLDER =
	/^(?:your|another-|test|dev|change|replace|invented|a-|the-|<|\$)|:CODE\d|(?:^|:)code-|throwaway|example|for-this-test|0123456789|(.)\1{5}/i;
/** Letters and digits together, and not a placeholder. */
const isDrawn = (value: string) =>
	/\d/.test(value) && /[a-z]/i.test(value) && !PLACEHOLDER.test(value);

export const PATTERNS: Pattern[] = [
	{ kind: "private key", find: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
	{
		kind: "access token",
		find: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|sk-[A-Za-z0-9_-]{24,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|xox[abprs]-[\w-]{10,}|GOCSPX-[\w-]{20,}|glpat-[\w-]{20,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/=]{24,}|SG\.[\w-]{16,}\.[\w-]{16,}|dop_v1_[a-f0-9]{40,}|ya29\.[\w-]{30,}|\d{8,10}:AA[\w-]{32,})/g,
	},
	{
		kind: "signed token",
		find: /\beyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{20,}/g,
	},
	{
		// what `pnpm lw code` gives: four groups of four, without the letters and digits that look alike
		kind: "access code",
		find: /(?<![\w-])(?:[a-hjkmnp-z2-9]{4}-){3}[a-hjkmnp-z2-9]{4}(?![\w-])/g,
		real: ([m]) =>
			isDrawn(m) &&
			new Set(m.split("-")).size === 4 &&
			// the alphabet in its order is how the tests write one
			!/abcd-efgh|bcde-fghj|cdef-ghjk|defg-hjkm|wxyz-2345/.test(m),
	},
	{
		// a file of settings, or the command that sets one: nothing is between quotes there
		kind: "secret in a setting",
		find: /\b(?:[A-Z0-9]+_)*(?:SECRET|TOKEN|PASSWORD|PASS|KEY|CODES?)\s*[=:]\s*["']?([^\s"'`$<{(,;]{8,})/g,
		real: ([, value]) => isDrawn(value),
	},
	{
		kind: "cookie",
		find: /\b(?:set-)?cookie["']?\s*[:=]\s*["'`]?[\w.-]+=([^\s;"'`$<{]{16,})/gi,
		real: ([, value]) => isDrawn(value),
	},
	{
		kind: "session token",
		find: /\bbearer\s+([\w.~+/=-]{20,})/gi,
		real: ([, value]) => isDrawn(value),
	},
	{
		kind: "email address",
		// not after "//": the user of an address (https://user@host) is not a mailbox
		find: /(?<!\/\/[^\s/@]*)[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi,
		// a package at a version (h3@2.0.1-rc.22) or an image at a scale (icon@2x.png) is not an address
		real: ([m]) => !NOBODY.test(m) && !/@\d/.test(m),
	},
	{
		kind: "bank account",
		find: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g,
		real: ([m]) => ibanIsReal(m),
	},
	{
		kind: "phone number",
		find: /(?<![\w.+-])\+[1-9]\d{0,2}[ .-]?(?:\(?\d{1,4}\)?[ .-]?){2,5}\d{2,4}(?![\w.])/g,
		real: ([m]) => {
			const digits = m.replace(/\D/g, "").length;
			return digits >= 10 && digits <= 15;
		},
	},
	{
		// national forms, written with the word that says what they are, or in pairs as in France
		kind: "phone number",
		find: /\b0[1-9](?:[ .]\d{2}){4}\b|\b(?:tel|phone|mobile|cell)\W{1,4}\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/gi,
	},
	{
		kind: "card number",
		find: /\b\d{4}([ -]?)\d{4}\1\d{4}\1\d{1,7}\b/g,
		real: ([m]) => cardIsReal(m),
	},
	{
		kind: "password",
		find: /\b(?:password|passwd|pwd|mot de passe|passphrase|secret|api_?key|token)["']?\s*(?:[:=]|\bis\b|\best\b)\s*["']([^"'\s]{8,})["']/gi,
		// a name of a variable, a word of the interface: no digit mixed with letters
		real: ([, value]) => isDrawn(value),
	},
	{
		// the same, as a note or a file of settings writes it: the end of the line follows
		kind: "password",
		find: /\b(?:password|passwd|pwd|mot de passe|passphrase|api[_ ]?key)\s*(?:[:=]|\bis\b|\best\b)\s*([^\s"'`$<{()[\],;]{8,})\s*$/gi,
		real: ([, value]) => isDrawn(value) && !/^[a-z]\w*\.\w+/i.test(value),
	},
	{
		kind: "address with a password",
		find: /\b[a-z][a-z+]*:\/\/[^\s:/@"'`$<{]+:([^\s@/"'`$<{]+)@([\w.-]+)/gi,
		real: ([, password, host]) =>
			!/^(?:localhost|127\.0\.0\.1|db|postgres)$/.test(host) &&
			password.length > 3 &&
			!NOBODY.test(`@${host}`),
	},
	{
		kind: "home folder of a real account",
		find: /(?:\/home\/|\/Users\/|C:\\+Users\\+)([\w.-]+)/g,
		real: (m) => !EXAMPLE_HOME.test(m[1]),
	},
	{
		// with the word that says what it is: alone, it looks like any reference
		kind: "number of an identity paper",
		find: /\b(?:passport|passeport|identity card|carte d.identit\u00e9|titre de s\u00e9jour|residence permit|driving licen[cs]e|permis de conduire|social security|national insurance)\b[^\n]{0,24}?[\s:#]([A-Z0-9][A-Z0-9 -]{6,14}[A-Z0-9])\b/gi,
		real: ([, value]) =>
			(value.match(/\d/g)?.length ?? 0) >= 5 &&
			!/[a-z]/.test(value) &&
			!/\d{4}-\d{2}-\d{2}/.test(value) &&
			!/(\d)\1{5}|123456/.test(value),
	},
	{
		kind: "number of an identity paper",
		find: /\b[12] ?\d{2} ?(?:0[1-9]|1[0-2]) ?(?:\d{2}|2[AB]) ?\d{3} ?\d{3} ?\d{2}\b|\bP<[A-Z]{3}[A-Z<]{20,}/g,
		real: ([m]) => m.startsWith("P<") || socialIsReal(m),
	},
	{
		// a number, a street and its town on one line. A street alone is in every example
		kind: "postal address",
		find: /\b\d{1,4}(?: ?(?:bis|ter))?,? (?:rue|avenue|boulevard|place|all\u00e9e|chemin|impasse|quai|cours|route)\b[^\n\d]{3,40}\b\d{5} \p{Lu}[\p{L}-]+|\b\d{1,5} (?:\p{Lu}[\p{L}']+ ){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Drive|Close|Square|Court)\b\.?,[^\n]{2,40}?\b(?:[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}|[A-Z]{2} \d{5})\b/gu,
	},
];
