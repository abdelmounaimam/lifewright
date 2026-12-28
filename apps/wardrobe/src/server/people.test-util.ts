// The people of the server's tests, each with an access code, on the real app and a database in memory:
//
//   const { as, piece, outfit, assistant, close } = await people(["robin", "noor"]);
//
// Called before the app is imported: the codes and the settings are read when it starts. Pictures are drawn by the
// app and the stylist's answers are written in the code: nothing is asked of a service that is paid.

import assert from "node:assert/strict";

import type { Slots } from "#/outfits/contract";
import type { CategoryId, NewPiece } from "#/rack/contract";

const codeOf = (label: string) => `code-${label}-123456`;

export async function people(
	labels: readonly string[],
	settings: Record<string, string> = {},
) {
	for (const [name, value] of Object.entries({
		ACCESS_CODES: labels.map((l) => `${l}:${codeOf(l)}`).join(","),
		IMAGE_MOCK: "1",
		IMAGE_MOCK_DELAY_MS: "0",
		FAKE_LLM: "1",
		...settings,
	}))
		// oxlint-disable-next-line eslint/no-restricted-properties -- a test sets what the app will read
		process.env[name] = value;
	const { connectTools } = await import("@lifewright/app/testing");
	const { server } = await import("./app.server");
	const { rackOf } = await import("#/rack/rack.server");
	const { outfitsOf } = await import("#/outfits/outfits.server");
	const { profileOf } = await import("#/profile/profile.server");
	const { PieceFields } = await import("#/rack/contract");
	const { drawPiece } = await import("#/demo/drawings.server");
	const as = (owner: string) => server.as(owner);

	const piece = async (
		owner: string,
		category: CategoryId,
		name: string,
		more: Partial<NewPiece> = {},
	) =>
		rackOf(await as(owner)).add(
			PieceFields.parse({
				category,
				name,
				colours: [colour("navy", "#2b3a55")],
				...more,
			}),
			"typed",
		);
	/** Shoes, trousers and a T-shirt: the smallest outfit. */
	const slots = async (owner: string): Promise<Slots> => ({
		shoes: (await piece(owner, "shoes", "Plain sneakers")).id,
		bottom: (await piece(owner, "trousers", "Straight trousers")).id,
		base: (await piece(owner, "tees", "Plain tee")).id,
		outerOpen: true,
		colours: {},
	});
	/** Waits for the picture of an outfit: done, or failed. */
	const made = async (owner: string, id: string) => {
		for (let i = 0; i < 400; i++) {
			const o = await outfitsOf(await as(owner)).one(id);
			if (o && o.status !== "queued" && o.status !== "running") return o;
			await new Promise((r) => setTimeout(r, 25));
		}
		throw new Error("the picture never came");
	};
	return {
		server,
		as,
		piece,
		slots,
		made,
		rack: async (owner: string) => rackOf(await as(owner)),
		outfits: async (owner: string) => outfitsOf(await as(owner)),
		profile: async (owner: string) => profileOf(await as(owner)),
		/** They said that they are an adult and what a month may cost: pictures can be made. */
		adult: async (...owners: string[]) => {
			for (const o of owners) {
				const them = profileOf(await as(o));
				await them.confirmAdult();
				await them.changeChoices({ monthlyLimitUsd: 5 });
			}
		},
		/** An outfit with its picture. */
		pictured: async (owner: string) => {
			const { id } = await outfitsOf(await as(owner)).create({
				slots: await slots(owner),
				note: "",
				setting: "studio",
				quality: "low",
				agreedUsd: 1,
			});
			return made(owner, id);
		},
		/** One call of a tool by the assistant of `owner`: the sentence, then the data. */
		assistant: async (owner: string, tool: string, args: object = {}) => {
			// the connector is made for each request
			const c = await connectTools(server, owner);
			const answer = (await c.client.callTool({
				name: tool,
				arguments: { ...args },
			})) as { isError?: boolean; content: { type: string; text?: string }[] };
			await c.close();
			const texts = answer.content.flatMap((x) => x.text ?? []);
			return {
				error: answer.isError === true,
				say: texts[0] ?? "",
				text: texts.join("\n"),
			};
		},
		/** The session cookie of `owner`, as their browser sends it. */
		cookie: (owner: string) => {
			const issued = server.access.issue(codeOf(owner));
			if (!issued) throw new Error(`no code for ${owner}`);
			return issued.cookie.split(";")[0] ?? "";
		},
		photo: () => drawPiece({ category: "tees", hex: "#7a8b99" }),
		close: () => server.closeDb(),
	};
}

export const colour = (code: string, hex: string | null = null) => ({
	code,
	name: code,
	hex,
	price: null,
	url: null,
	photos: [],
	sizes: [],
});

/** Each of these is refused in words for the person: listened to together, or one could fail before its turn. */
export const refuseAll = (attempts: readonly Promise<unknown>[]) =>
	Promise.all(attempts.map((a) => assert.rejects(a, { name: "UserError" })));
