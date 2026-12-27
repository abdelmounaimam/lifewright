// Where a picture is, and how one is sent. Pictures are kept large; a screen asks for the width it needs.

import type { Profile } from "#/profile/contract";
import type { PieceDraft, Piece } from "#/rack/contract";

/** The widths the server gives. A small tile of 80 px on a dense screen takes 160 or 320. */
export const WIDTHS = [160, 320, 640, 1280] as const;
export type Width = (typeof WIDTHS)[number];

/** A picture of the person, or of a piece. `of`: an outfit they made for someone, whose pictures belong to that person. */
export const pictureUrl = (id: string, width: Width, of?: string) =>
	`/api/pictures/${id}?w=${width}${of ? `&of=${encodeURIComponent(of)}` : ""}`;

/** As it is kept, for a download. `name` is the file's, without its ending. */
export const originalUrl = (id: string, name?: string, of?: string) => {
	const q = new URLSearchParams({
		...(name ? { name } : {}),
		...(of ? { of } : {}),
	}).toString();
	return `/api/pictures/${id}${q ? `?${q}` : ""}`;
};

/** A picture on a link to vote: by its outfit, for a visitor with no account. */
export const votePictureUrl = (token: string, outfitId: string, width: Width) =>
	`/api/s/${encodeURIComponent(token)}/picture?outfit=${encodeURIComponent(outfitId)}&w=${width}`;

/** The server read the picture and says why it does not keep it, in a sentence made to be read. */
export class NotKept extends Error {}

async function send<T>(to: Record<string, string>, file: Blob): Promise<T> {
	const res = await fetch(`/api/upload?${new URLSearchParams(to)}`, {
		method: "POST",
		headers: { "content-type": file.type || "application/octet-stream" },
		body: file,
	});
	const answer = (await res.json().catch(() => null)) as
		| (T & { error?: string })
		| null;
	if (!res.ok || !answer)
		throw new NotKept(
			answer?.error ?? "The picture did not go through. Try again.",
		);
	return answer;
}

/** One of the four photos (REFERENCE_SLOTS). Refused before "I am 18 or over" is agreed to. */
export const uploadReference = (slot: number, file: Blob) =>
	send<Profile>({ to: "reference", slot: String(slot) }, file);

/** A screenshot or a photo of a piece: read into a draft, or added to one (`draftId`). */
export const uploadDraftPicture = (file: Blob, draftId?: string) =>
	send<PieceDraft>(
		{ to: "draft", ...(draftId ? { draft: draftId } : {}) },
		file,
	);

/** One more photo for a piece of the rack, on one of its colours (left out: the first). */
export const uploadPiecePicture = (
	pieceId: string,
	file: Blob,
	colour?: string,
) =>
	send<Piece>(
		{ to: "piece", piece: pieceId, ...(colour ? { colour } : {}) },
		file,
	);
