// Pictures in the app of a journey: the garden of the template, made to take photos.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// @ts-expect-error -- it comes without types
import { PNG } from "pngjs";

/** The two lines an app adds to take photos. */
export function takesPictures(app: string) {
	const file = join(app, "src", "server", "app.server.ts");
	const code = readFileSync(file, "utf8");
	const changed = code
		.replace(
			"\nexport const server",
			'\nimport { cleanPicture } from "@lifewright/app/pictures";\n\nexport const server',
		)
		.replace(
			"\tmigrations,\n",
			"\tmigrations,\n\tfiles: { clean: cleanPicture },\n",
		);
	if (changed.split("cleanPicture").length !== 3)
		throw new Error("the template changed: app.server.ts");
	writeFileSync(file, changed);
}

/** A picture that no other one is like. */
function photo() {
	const png = new PNG({ width: 400, height: 300 });
	randomBytes(png.data.length).copy(png.data);
	for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255;
	return new Uint8Array(PNG.sync.write(png));
}

/** Sends one, as a screen does, and gives its id. */
export async function sendPicture(address: string, cookie: string) {
	const res = await fetch(`${address}/api/files`, {
		method: "POST",
		headers: { cookie, origin: address, connection: "close" },
		body: photo(),
	});
	if (!res.ok) throw new Error(`the picture was refused: ${await res.text()}`);
	return ((await res.json()) as { id: string }).id;
}

/** Whether the app gives this person that picture, whole. */
export async function hasPicture(address: string, cookie: string, id: string) {
	const res = await fetch(`${address}/api/files/${id}`, {
		headers: { cookie, connection: "close" },
	});
	const bytes = Buffer.from(await res.arrayBuffer());
	return (
		res.headers.get("content-type") === "image/webp" &&
		createHash("sha256").update(bytes).digest("hex") === id
	);
}
