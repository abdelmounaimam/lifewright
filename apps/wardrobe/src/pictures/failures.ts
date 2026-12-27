// Why a picture failed, in words a person can act on. The provider's own message (status codes, a masked key) stays in
// the server's log: the page gets the kind and these sentences.

export const FAILURE_KINDS = [
	/** the provider refuses the key, or the account has no money */
	"key",
	/** too many requests at the provider */
	"busy",
	/** the provider's safety check */
	"refused",
	/** the app's own rule: nothing was sent and nothing was paid */
	"not_drawn",
	/** an error of the provider, which it does not bill */
	"temporary",
	/** the answer was cut, came too late or said nothing of its price: it may have been billed */
	"uncertain",
	/** the app stopped while the picture was being made: the provider may have billed it */
	"cut",
	"unknown",
] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

export const FAILURE_TEXT: Record<
	FailureKind,
	{ title: string; message: string }
> = {
	key: {
		title: "The image service refused the key",
		message:
			"The key was refused, or its account has no credit left. Nothing is wrong with your outfit.",
	},
	busy: {
		title: "The image service is busy",
		message: "Too many pictures at the moment. Try again in a few minutes.",
	},
	refused: {
		title: "This picture was turned down",
		message:
			"The image service declined this outfit. Try other pieces, or another of your photos.",
	},
	not_drawn: {
		title: "The app does not draw this",
		message:
			"Something written about this outfit changed after it was asked for, and the app only draws adults, dressed, as they are. Nothing was sent, and nothing was paid.",
	},
	temporary: {
		title: "The picture did not come through",
		message:
			"The image service had a problem of its own. Trying again usually works.",
	},
	uncertain: {
		title: "The picture did not arrive",
		message:
			"The image service was asked, and its answer was cut or came too late. It may have billed the picture, so its price is counted. Asking again is a second picture to pay.",
	},
	cut: {
		title: "The app stopped in the middle",
		message:
			"The picture was being made when the app stopped. It may have been billed, so its price is counted. You can ask for it again.",
	},
	unknown: {
		title: "The picture could not be made",
		message: "Something went wrong while making it. Try again.",
	},
};

const TESTS: [FailureKind, RegExp][] = [
	[
		"key",
		/\b40[13]\b|api key|insufficient_quota|billing|account is not active|unauthori[sz]ed|permission/i,
	],
	["busy", /\b429\b|rate limit|too many requests/i],
	[
		"refused",
		/safety|moderation|content.policy|policy violation|not allowed|rejected by|flagged/i,
	],
	["temporary", /\b5\d\d\b|time(?:d )?out|network|overloaded|no image/i],
];

/** An error that knows its kind says it (`kind`), and the message says the others. */
export function failureOf(err: unknown): FailureKind {
	const { kind, message } = err as {
		kind?: FailureKind;
		message?: string;
	};
	return (
		kind ?? TESTS.find(([, test]) => test.test(message ?? ""))?.[0] ?? "unknown"
	);
}
