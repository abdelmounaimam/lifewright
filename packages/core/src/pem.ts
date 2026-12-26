// A key in PEM form, as people paste it: a password field, a chat or a settings page often drops its line
// breaks, and a key without them is refused by every library.

const BLOCK =
	/^-----BEGIN ([A-Z0-9 ]+)-----([A-Za-z0-9+/\s]+={0,2}\s*)-----END \1-----$/;

/** The same key with its lines, ending with a line break. Null when the text is not one whole key. */
export function tidyPem(text: string): string | null {
	const m = BLOCK.exec(text.replace(/\\r|\\n/g, "\n").trim());
	const [, label, body = ""] = m ?? [];
	const lines = body.replace(/\s+/g, "").match(/.{1,64}/g);
	return label && lines
		? `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`
		: null;
}
