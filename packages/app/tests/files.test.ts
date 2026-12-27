// The pictures an app keeps: whose they are, what is refused, what a browser gets. On PGlite always, on a
// real Postgres too when TEST_POSTGRES_URL names one.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { UPLOAD_MAX } from "@lifewright/platform/http";
import sharp from "sharp";

import { cleanPicture } from "../src/pictures";
import { FILE_MAX, fileId, typeOf } from "../src/server/files";
import { file, files } from "../src/server/routes";
import { databaseProblems } from "../src/testing";
import { BASE, cookieOf, DATABASES, exampleApp, jpeg, notes } from "./example";

const drawn = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: "#a03020" } });

type App = ReturnType<typeof exampleApp>;
const get = (
	server: App,
	id: string,
	who: "alex" | "sam" | null = "alex",
	method: "GET" | "HEAD" = "GET",
) =>
	file[method]({
		request: new Request(`${BASE}/api/files/${id}`, {
			method,
			headers: who ? { cookie: cookieOf(server, who) } : {},
		}),
	});
const send = (
	server: App,
	body: BodyInit,
	headers: Record<string, string> = {},
) =>
	files.POST({
		request: new Request(`${BASE}/api/files`, {
			method: "POST",
			headers: { cookie: cookieOf(server, "alex"), ...headers },
			body,
			// @ts-expect-error -- Node asks for it when the body is a stream
			duplex: "half",
		}),
	});

for (const { where, on } of DATABASES)
	describe(where, () => {
		test(
			"what is kept comes back, once for the same bytes, and to nobody else",
			on({}, async (server) => {
				assert.deepEqual(await databaseProblems(server), []);
				const [alex, sam] = [await server.as("alex"), await server.as("sam")];
				// more than one part, and a rest
				const bytes = jpeg(2_500_001);
				const { id, type, size } = await alex.files.put(bytes);
				assert.deepEqual(
					[id, type, size],
					[fileId(bytes), "image/jpeg", bytes.length],
				);
				await alex.files.put(bytes);
				assert.equal((await alex.files.list()).length, 1);
				assert.deepEqual(
					Buffer.from((await alex.files.read(id))?.bytes ?? []),
					bytes,
				);

				assert.equal(await sam.files.read(id), null);
				assert.equal(await sam.files.remove(id), false);
				assert.equal((await get(server, id, "sam")).status, 404);
				assert.equal((await get(server, id, null)).status, 401);

				const res = await get(server, id);
				assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
				for (const [name, value] of [
					["content-type", "image/jpeg"],
					["content-length", String(bytes.length)],
					["x-content-type-options", "nosniff"],
					["content-security-policy", "default-src 'none'; sandbox"],
					// no copy in the browser: Back would show it after a sign out, or an erase
					["cache-control", "private, no-store"],
				])
					assert.equal(res.headers.get(name), value);
				assert.equal(
					res.headers.get("etag"),
					null,
					"nothing to ask again with",
				);
				const head = await get(server, id, "alex", "HEAD");
				assert.equal(head.headers.get("content-length"), String(bytes.length));
				assert.equal((await head.arrayBuffer()).byteLength, 0);
				for (const wrong of ["", "nope", id.slice(1), `${id}0`, "0".repeat(64)])
					assert.equal((await get(server, wrong)).status, 404);
			}),
		);

		test(
			"kept with the row that names it, or not at all",
			on({}, async (server) => {
				const me = await server.as("alex");
				await assert.rejects(
					me.db.transaction(async (tx) => {
						const { id } = await me.within(tx).files.put(jpeg(100));
						await tx.insert(notes).values({
							id: "a",
							owner: "alex",
							day: "2026-04-09",
							body: id,
						});
						throw new Error("something else failed");
					}),
				);
				assert.deepEqual(await me.files.list(), []);
			}),
		);

		test(
			"a person has a limit, and removing makes room",
			on({ files: { ownerMax: 1000 } }, async (server) => {
				const [alex, sam] = [await server.as("alex"), await server.as("sam")];
				const first = jpeg(600);
				const { id } = await alex.files.put(first);
				await alex.files.put(first);
				await assert.rejects(alex.files.put(jpeg(600)), {
					name: "UserError",
					message: /No room left.*Remove some/,
				});
				await sam.files.put(jpeg(600));
				assert.equal(await alex.files.remove(id), true);
				assert.ok(await alex.files.read(id), "an Undo still finds it");
				const together = await Promise.allSettled(
					Array.from({ length: 8 }, () => alex.files.put(jpeg(600))),
				);
				const kept = together.filter((p) => p.status === "fulfilled");
				assert.equal(kept.length, 1, "nor many at once");
			}),
		);
	});

test("only pictures, by their bytes", async () => {
	for (const [bytes, type] of [
		[await drawn(2, 2).jpeg().toBuffer(), "image/jpeg"],
		[await drawn(2, 2).png().toBuffer(), "image/png"],
		[await drawn(2, 2).webp().toBuffer(), "image/webp"],
		[await drawn(2, 2).avif().toBuffer(), "image/avif"],
		[Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), null],
		[Buffer.from("<html><script>alert(1)</script>"), null],
		[Buffer.from("GIF89a"), null],
		[Buffer.alloc(0), null],
	] as const)
		assert.equal(typeOf(bytes), type);
	const server = exampleApp();
	try {
		const { files: mine } = await server.as("alex");
		await assert.rejects(mine.put(Buffer.from("<svg/>")), /not a picture/);
		await assert.rejects(mine.put(jpeg(FILE_MAX + 1)), /too big: 10 MB/);
	} finally {
		await server.closeDb();
	}
});

test("a photo that is sent: turned, cleaned, cut at the limit while it arrives", async () => {
	const server = exampleApp({ files: { clean: cleanPicture } });
	try {
		const photo = await drawn(60, 30)
			.withExif({
				IFD0: { Make: "Phone" },
				IFD3: { GPSLatitude: "48/1 51/1 24/1", GPSLatitudeRef: "N" },
			})
			.withMetadata({ orientation: 6 })
			.jpeg()
			.toBuffer();
		assert.ok((await sharp(photo).metadata()).exif, "the photo says where");
		const res = await send(server, new Uint8Array(photo));
		assert.equal(res.status, 200);
		const { id, type } = (await res.json()) as { id: string; type: string };
		assert.equal(type, "image/jpeg");
		const kept = await (await server.as("alex")).files.read(id);
		const said = await sharp(kept?.bytes).metadata();
		assert.deepEqual(
			[said.width, said.height, said.exif, said.orientation],
			[30, 60, undefined, undefined],
		);

		const refused = async (body: BodyInit, why: RegExp) => {
			const no = await send(server, body);
			assert.equal(no.status, 422);
			assert.match(((await no.json()) as { error: string }).error, why);
		};
		await refused("<svg/>", /not a picture/);
		await refused(new Uint8Array(jpeg(5000)), /cannot be read/);
		// no length is declared: it is counted as it comes, and the rest is never asked for
		let given = 0;
		const endless = new ReadableStream({
			pull(to) {
				given += 1024 * 1024;
				to.enqueue(new Uint8Array(1024 * 1024));
			},
		});
		await refused(endless, /too big: 25 MB/);
		assert.ok(given < UPLOAD_MAX + 5 * 1024 * 1024);

		const elsewhere = await send(server, new Uint8Array(photo), {
			origin: "https://elsewhere.example",
		});
		assert.equal(elsewhere.status, 403);
	} finally {
		await server.closeDb();
	}
});

test("a small file with too many pixels is refused before it is read, and one is read at a time", async () => {
	const big = () => drawn(8000, 6400);
	const small = await drawn(20, 10).avif().toBuffer();
	// what a file of 2 KB says when it holds a hundred million of them
	const size = small.indexOf("ispe") + 8;
	small.writeUInt32BE(10_000, size);
	small.writeUInt32BE(10_000, size + 4);
	let most = 0;
	const count = () => {
		most = Math.max(most, sharp.counters().process);
	};
	for (const [bytes, why] of [
		[
			small,
			/100 megapixels, and 12 is the most in this format: send it as JPEG\.$/,
		],
		[
			await drawn(4400, 3000).png({ progressive: true }).toBuffer(),
			/14 mega.*JPEG/,
		],
		[
			await big().png().toBuffer(),
			/52 megapixels, and 50 is the most: send a smaller one\.$/,
		],
		[await big().jpeg().toBuffer(), /52 megapixels/],
		[await big().webp({ effort: 0 }).toBuffer(), /52 megapixels/],
		[await drawn(20, 10).gif().toBuffer(), /cannot be read/],
	] as const)
		await assert.rejects(cleanPicture(bytes), {
			name: "UserError",
			message: why,
		});

	// 48 megapixels, as phones make them
	const photo = await drawn(8064, 6048).jpeg().toBuffer();
	sharp.queue.on("change", count);
	const timer = setInterval(count, 1);
	const together = await Promise.allSettled([
		cleanPicture(photo),
		cleanPicture(jpeg(5000)),
		cleanPicture(photo),
		cleanPicture(photo),
	]);
	clearInterval(timer);
	assert.deepEqual(
		together.map((p) => p.status),
		["fulfilled", "rejected", "fulfilled", "fulfilled"],
	);
	assert.equal(most, 1);
});

test("without a way to clean them, an app takes no photo", async () => {
	const server = exampleApp();
	try {
		assert.equal((await send(server, "x")).status, 404);
	} finally {
		await server.closeDb();
	}
});
