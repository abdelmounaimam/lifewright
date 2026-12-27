// What a reply of Claude costs: the limits of a conversation protect the person's money, so they count dollars.

import type Anthropic from "@anthropic-ai/sdk";

/** Dollars per million tokens: read, written, read from the cache (December 2026). An unknown model counts
 * as the dearest. */
const PRICES: [string, number, number, number][] = [
	["claude-haiku-5", 0.1, 0.5, 0.01],
	["claude-haiku-", 1, 5, 0.1],
	["claude-sonnet-5", 2, 10, 0.1],
	["claude-sonnet-", 3, 15, 0.3],
	["claude-opus-", 5, 25, 0.5],
	["", 10, 50, 1],
];
const CACHE_WRITE = 1.25;
/** dollars for one search of the web */
const SEARCH = 0.01;

export type Used = Pick<Anthropic.Usage, "input_tokens" | "output_tokens"> &
	Partial<Anthropic.Usage>;

/** What one reply cost, in dollars. */
export function costOf(model: string, u: Used) {
	const [, input, output, cached] = PRICES.find(([start]) =>
		model.startsWith(start),
	) as (typeof PRICES)[number];
	return (
		(u.input_tokens * input +
			(u.cache_creation_input_tokens ?? 0) * input * CACHE_WRITE +
			(u.cache_read_input_tokens ?? 0) * cached +
			u.output_tokens * output) /
			1e6 +
		(u.server_tool_use?.web_search_requests ?? 0) * SEARCH
	);
}

/** Tokens of a text, on the high side: for a reply cut short, whose own count never came. */
export const tokensOf = (chars: number) => Math.ceil(chars / 3);
