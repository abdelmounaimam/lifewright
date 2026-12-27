// The one door to the service that makes and reads pictures, on the person's own key: Google by default, OpenAI with
// AI_PROVIDER=openai. Two questions: `draw` a picture from others, `look` at one and answer as JSON. Both say what
// they cost, from the use the service reports; null when it does not say: whoever asked then counts the price that was
// expected. Models and prices are in prices.ts.

import { z } from "zod";

import { appEnv, pictureKey, pictureProvider } from "#/env.server";

import type { Quality } from "./contract";
import type { FailureKind } from "./failures";
import { MODELS, pricesOf } from "./prices";

export type Bytes = { type: string; bytes: Uint8Array };
/** In dollars. null: it was billed, or may have been, and nothing says how much. */
type Bill = number | null;
export type Drawn = { picture: Bytes; usd: Bill; model: string };
export type Seen<T> = { value: T; usd: Bill; model: string };

/** An answer that is not one, with what was billed for it all the same. */
export class ProviderError extends Error {
	readonly status: number;
	readonly usd: Bill;
	/** said to the person; left out: read in the message */
	readonly kind?: FailureKind;
	constructor(message: string, status: number, usd: Bill = 0) {
		super(message);
		this.name = "ProviderError";
		this.status = status;
		this.usd = usd;
		if (usd === null && status !== 422) this.kind = "uncertain";
	}
}

export const imageModel = () =>
	appEnv.get("IMAGE_MODEL") ?? MODELS[pictureProvider()].image;
export const visionModel = () =>
	appEnv.get("VISION_MODEL") ?? MODELS[pictureProvider()].vision;

const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One request. Only an answer that was not billed is asked again: too many requests, a service that is down. A cut line or
 * a timeout is not: the picture may have been made, and a second one would be paid too.
 */
async function call(
	url: string,
	init: RequestInit,
	{ timeoutMs, retries }: { timeoutMs: number; retries: number },
): Promise<unknown> {
	for (let attempt = 0; ; attempt++) {
		let res: Response;
		try {
			res = await fetch(url, {
				...init,
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (err) {
			const late = err instanceof Error && err.name === "TimeoutError";
			const code = (err as { cause?: { code?: string } }).cause?.code ?? "";
			const neverLeft = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|CERT/.test(code);
			throw new ProviderError(
				late ? "timeout" : `network error ${code}`,
				0,
				neverLeft ? 0 : null,
			);
		}
		if (res.ok)
			try {
				return await res.json();
			} catch (err) {
				// it answered, so it did the work: the end was cut, or cannot be read
				throw new ProviderError(
					`the answer was cut: ${err instanceof Error ? err.name : ""}`,
					0,
					null,
				);
			}
		const said = (await res.text().catch(() => "")).slice(0, 500);
		if ([429, 503].includes(res.status) && attempt < retries) {
			await pause(2000 * 2 ** attempt);
			continue;
		}
		// a key that is wrong is a 400 at Google
		const key = /API_KEY_INVALID|API key (?:not valid|expired)/i.test(said);
		const quota = /insufficient_quota|billing/i.test(said);
		throw new ProviderError(
			`HTTP ${key ? 401 : res.status}${quota ? " billing" : ""}: ${said}`,
			key ? 401 : res.status,
		);
	}
}

const DRAW = { timeoutMs: 300_000, retries: 2 };
const LOOK = { timeoutMs: 45_000, retries: 1 };

// ---------- Google ----------

type GoogleAnswer = {
	candidates?: {
		content?: {
			parts?: {
				text?: string;
				thought?: boolean;
				inlineData?: { mimeType?: string; data?: string };
			}[];
		};
		finishReason?: string;
	}[];
	promptFeedback?: { blockReason?: string };
	usageMetadata?: {
		promptTokenCount?: number;
		candidatesTokenCount?: number;
		thoughtsTokenCount?: number;
		candidatesTokensDetails?: { modality?: string; tokenCount?: number }[];
	};
};

const SAFETY = /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION|IMAGE_OTHER/;

const google = (
	model: string,
	body: unknown,
	how: { timeoutMs: number; retries: number },
) =>
	call(
		`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
		{
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-goog-api-key": pictureKey() ?? "",
			},
			body: JSON.stringify(body),
		},
		how,
	) as Promise<GoogleAnswer>;

/** Why there is nothing in the answer, with what it cost all the same. */
function nothing(a: GoogleAnswer, usd: Bill) {
	const why =
		a.promptFeedback?.blockReason ??
		a.candidates?.[0]?.finishReason ??
		"no candidate";
	return SAFETY.test(why)
		? new ProviderError(`refused by the safety check (${why})`, 422, usd)
		: new ProviderError(`no image, no text (${why})`, 502, usd);
}

const inline = (p: Bytes) => ({
	inlineData: { mimeType: p.type, data: base64(p.bytes) },
});
/** Each picture after "Image N:", so that the numbers of the prompt name the right one. */
const numbered = (pictures: readonly Bytes[], from = 1) =>
	pictures.flatMap((p, i) => [{ text: `Image ${from + i}:` }, inline(p)]);

const SIZE: Record<Quality, string> = { low: "1K", medium: "2K", high: "4K" };

async function drawAtGoogle(o: Draw): Promise<Drawn> {
	const model = imageModel();
	const [base, ...others] = o.pictures;
	const parts =
		o.mask && base
			? [
					{ ...inline(base), imageMetadata: { referenceType: "BASE_IMAGE" } },
					{ ...inline(o.mask), imageMetadata: { referenceType: "MASK" } },
					...numbered(others, 2),
				]
			: numbered(o.pictures);
	const a = await google(
		model,
		{
			contents: [{ role: "user", parts: [...parts, { text: o.prompt }] }],
			generationConfig: {
				responseModalities: ["IMAGE"],
				imageConfig: {
					// with a mask the picture keeps the frame of the one it changes
					...(o.mask ? {} : { aspectRatio: "2:3" }),
					imageSize: SIZE[o.quality],
				},
			},
		},
		DRAW,
	);
	const found = a.candidates?.[0]?.content?.parts?.find(
		// a picture among the thoughts is a sketch, not the answer
		(x) => !x.thought && x.inlineData?.data,
	)?.inlineData;
	const u = a.usageMetadata;
	const p = pricesOf("google").image;
	const image =
		u?.candidatesTokensDetails?.find((d) => d.modality === "IMAGE")
			?.tokenCount ??
		u?.candidatesTokenCount ??
		0;
	const out = (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0);
	const usd =
		// a picture that took nothing to draw: the count is not one
		u?.promptTokenCount && (image || !found)
			? u.promptTokenCount * p.textIn +
				image * p.imageOut +
				Math.max(0, out - image) * p.textOut
			: null;
	if (!found?.data) throw nothing(a, usd);
	return {
		picture: {
			type: found.mimeType ?? "image/png",
			bytes: Buffer.from(found.data, "base64"),
		},
		usd,
		model,
	};
}

async function lookAtGoogle(o: Look<unknown>): Promise<Seen<unknown>> {
	const model = visionModel();
	const a = await google(
		model,
		{
			contents: [{ role: "user", parts: [inline(o.picture), { text: o.ask }] }],
			generationConfig: {
				responseMimeType: "application/json",
				responseJsonSchema: jsonOf(o.answer),
				thinkingConfig: { thinkingLevel: "LOW" },
			},
		},
		LOOK,
	);
	const u = a.usageMetadata;
	const p = pricesOf("google").vision;
	const usd = u?.promptTokenCount
		? u.promptTokenCount * p.in +
			((u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0)) * p.out
		: null;
	const said = (a.candidates?.[0]?.content?.parts ?? [])
		.filter((x) => !x.thought)
		.map((x) => x.text ?? "")
		.join("");
	if (!said) throw nothing(a, usd);
	return { value: read(o.answer, said, usd), usd, model };
}

// ---------- OpenAI ----------

const openai = (
	path: string,
	body: BodyInit,
	headers: Record<string, string>,
	how: { timeoutMs: number; retries: number },
) =>
	call(
		`https://api.openai.com/v1/${path}`,
		{
			method: "POST",
			headers: { ...headers, authorization: `Bearer ${pictureKey() ?? ""}` },
			body,
		},
		how,
	);

async function drawAtOpenai(o: Draw): Promise<Drawn> {
	const model = imageModel();
	const form = new FormData();
	form.set("model", model);
	form.set("prompt", o.prompt);
	form.set("quality", o.quality);
	form.set("size", o.quality === "high" ? "2336x3504" : "1024x1536");
	form.set("output_format", "jpeg");
	form.set("output_compression", "95");
	for (const [i, p] of o.pictures.entries())
		form.append(
			"image[]",
			new Blob([new Uint8Array(p.bytes)], { type: p.type }),
			`image-${i + 1}.${p.type.split("/")[1]}`,
		);
	const a = (await openai("images/edits", form, {}, DRAW)) as {
		data?: { b64_json?: string }[];
		usage?: {
			input_tokens?: number;
			input_tokens_details?: { text_tokens?: number; image_tokens?: number };
			output_tokens?: number;
		};
	};
	const p = pricesOf("openai").image;
	const u = a.usage;
	const words = u?.input_tokens_details?.text_tokens ?? 0;
	// not told apart, what came in is counted at the higher price
	const photos =
		u?.input_tokens_details?.image_tokens ??
		Math.max(0, (u?.input_tokens ?? 0) - words);
	const usd = u?.output_tokens
		? words * p.textIn + photos * p.imageIn + u.output_tokens * p.imageOut
		: null;
	const data = a.data?.[0]?.b64_json;
	if (!data) throw new ProviderError("no image", 502, usd);
	return {
		picture: { type: "image/jpeg", bytes: Buffer.from(data, "base64") },
		usd,
		model,
	};
}

async function lookAtOpenai(o: Look<unknown>): Promise<Seen<unknown>> {
	const model = visionModel();
	const a = (await openai(
		"responses",
		JSON.stringify({
			model,
			reasoning: { effort: "low" },
			input: [
				{
					role: "user",
					content: [
						{
							type: "input_image",
							detail: "high",
							image_url: `data:${o.picture.type};base64,${base64(o.picture.bytes)}`,
						},
						{ type: "input_text", text: o.ask },
					],
				},
			],
			text: {
				format: {
					type: "json_schema",
					name: "answer",
					strict: true,
					schema: jsonOf(o.answer),
				},
			},
		}),
		{ "content-type": "application/json" },
		LOOK,
	)) as {
		output?: { type: string; content?: { type: string; text?: string }[] }[];
		usage?: { input_tokens?: number; output_tokens?: number };
	};
	const p = pricesOf("openai").vision;
	const usd = a.usage?.input_tokens
		? a.usage.input_tokens * p.in + (a.usage.output_tokens ?? 0) * p.out
		: null;
	const said = (a.output ?? [])
		.flatMap((x) => (x.type === "message" ? (x.content ?? []) : []))
		.map((c) => c.text ?? "")
		.join("");
	if (!said) throw new ProviderError("no text", 502, usd);
	return { value: read(o.answer, said, usd), usd, model };
}

// ---------- The two questions ----------

function jsonOf(schema: z.ZodType) {
	const { $schema: _, ...json } = z.toJSONSchema(schema);
	return json;
}
function read(schema: z.ZodType, said: string, usd: Bill) {
	try {
		return schema.parse(JSON.parse(said));
	} catch {
		throw new ProviderError("an answer that cannot be read", 502, usd);
	}
}

type Draw = {
	prompt: string;
	/** numbered from 1 in the prompt, in this order */
	pictures: readonly Bytes[];
	quality: Quality;
	/** white where the first picture may change, black where it stays. Google only */
	mask?: Bytes;
};
type Look<T> = {
	ask: string;
	picture: Bytes;
	/** every field required: what OpenAI asks of a strict schema */
	answer: z.ZodType<T>;
};

export const draw = (o: Draw): Promise<Drawn> =>
	pictureProvider() === "openai" ? drawAtOpenai(o) : drawAtGoogle(o);

export const look = <T>(o: Look<T>) =>
	(pictureProvider() === "openai"
		? lookAtOpenai(o as Look<unknown>)
		: lookAtGoogle(o as Look<unknown>)) as Promise<Seen<T>>;
