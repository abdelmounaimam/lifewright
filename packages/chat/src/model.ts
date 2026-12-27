// The client of the Messages API on the person's key, or the answers written in the code, and the small questions
// asked beside an answer (its title).

import Anthropic from "@anthropic-ai/sdk";

import type { Used } from "./prices.ts";

/** Told of what was used, by which model. */
export type Pay = (model: string, used: Used) => void;

export function createModel(o: {
	key: () => string | undefined;
	/** the answers written in the code (fake.ts), when they are on: no key, no network, no cost */
	fake: () => typeof fetch | null;
	/** a small model, for the questions beside the answer */
	small: () => string;
}) {
	const client = (options: { maxRetries: number; timeout?: number }) => {
		const fake = o.fake();
		return new Anthropic(
			fake
				? { ...options, apiKey: "none", fetch: fake }
				: { ...options, apiKey: o.key() },
		);
	};

	/** One short question to the small model. It throws when there is no answer in 8 seconds. */
	const ask = async (
		system: string,
		content: string,
		max_tokens: number,
		pay: Pay,
	) => {
		const r = await client({ maxRetries: 0, timeout: 8000 }).messages.create({
			model: o.small(),
			max_tokens,
			thinking: { type: "disabled" },
			output_config: { effort: "low" },
			system,
			messages: [{ role: "user", content }],
		});
		pay(r.model, r.usage);
		return (r.content.find((b) => b.type === "text")?.text ?? "").trim();
	};

	/** The words for a title, as the model gave them: the app cleans them. */
	const title = (firstMessage: string, pay: Pay) =>
		ask(
			'Write a title of 2 to 5 words for a chat that starts with the user message below, in the language of the message. Sentence case, no quotes, no final period, no emoji, no label such as "Title:". Reply with the title words only.',
			firstMessage.slice(0, 1000),
			40,
			pay,
		);

	return { client, ask, title };
}

/** Why a call failed, in a sentence for the person, and whether trying again can help. */
export function callFailure(err: unknown): {
	message: string;
	retryable: boolean;
} {
	if (
		err instanceof Anthropic.AuthenticationError ||
		err instanceof Anthropic.PermissionDeniedError
	)
		return {
			message:
				"The Anthropic key of this app was refused. It is set where the app is hosted.",
			retryable: false,
		};
	const busy =
		err instanceof Anthropic.RateLimitError ||
		(err instanceof Anthropic.APIError && err.status === 529);
	return {
		message: busy
			? "The service is busy right now. Try again in a moment."
			: "Something went wrong on our side.",
		retryable: true,
	};
}
