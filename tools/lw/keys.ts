// The keys a person gets elsewhere (a bank, a job board, an image service) for an app that needs one.
// They type them in a page of this computer, open for a few minutes: the key never passes through the
// conversation, and the assistant only learns that it was given.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";

import type { Module, Need } from "@lifewright/core/module";

// by its path: this file is read before anything is installed
import { tidyPem } from "../../packages/core/src/pem.ts";
import { readLocal, writeLocal } from "./local.ts";
import { Refusal, ROOT } from "./shell.ts";

const FILE = "keys.json";
const OPEN_MS = 15 * 60_000;
const LONGEST = 64 * 1024;

type Keys = Record<string, Record<string, string>>;

const wanted = (m: Module) => m.needs.flatMap((n) => n.env);

/** The keys an app may read: those its module.json declares, nothing else. */
export function keysOf(m: Module, root = ROOT): Record<string, string> {
	const all = readLocal<Keys>(root, FILE, {})[m.id] ?? {};
	return Object.fromEntries(
		wanted(m).flatMap((name) => (all[name] ? [[name, all[name]]] : [])),
	);
}

/** The variables without which the app cannot do its work. */
export const missingKeys = (m: Module, root = ROOT) => {
	const have = keysOf(m, root);
	return m.needs
		.filter((n) => n.required)
		.flatMap((n) => n.env)
		.filter((name) => !have[name]);
};

/** A key of several lines, which often comes as a file. */
const ofLines = (name: string) => /(_PRIVATE_KEY|_PEM)$/.test(name);
/** Not a secret: read back while it is typed, a bank's name must be spelled right. */
const inClear = (name: string) => /_(ID|NAME|COUNTRY)$/.test(name);

/** The text of the file a person named instead of its content. */
function fileNamed(path: string): string | null {
	const at = path.replace(/^["']|["']$/g, "").replace(/^~(?=[/\\])/, homedir());
	try {
		return statSync(at).size <= LONGEST ? readFileSync(at, "utf8") : null;
	} catch {
		return null;
	}
}

/** What is kept for a variable: for a key of several lines always the key itself, whole. The path of a file
 * would mean nothing where the app runs. */
function valueOf(name: string, typed: string): string {
	const text = typed.trim();
	if (!ofLines(name)) return text;
	const key = tidyPem(text) ?? tidyPem(fileNamed(text) ?? "");
	if (!key)
		throw new Refusal(
			`${name} is not a whole key. Choose the file you were given, or paste all of it, from the line that starts with -----BEGIN to the one that starts with -----END.`,
		);
	return key.trim();
}

/** Keeps what was typed and returns the names given. A key that cannot be one is refused, and then nothing
 * is kept. */
export function saveKeys(
	m: Module,
	given: Record<string, string>,
	root = ROOT,
) {
	const names = wanted(m).filter((name) => given[name]?.trim());
	if (!names.length) return [];
	const all = readLocal<Keys>(root, FILE, {});
	all[m.id] = {
		...all[m.id],
		...Object.fromEntries(names.map((n) => [n, valueOf(n, given[n])])),
	};
	writeLocal(root, FILE, all);
	return names;
}

const esc = (s: string) =>
	s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="referrer" content="same-origin"><title>${esc(title)}</title>
<style>
:root{color-scheme:light dark}
body{font:17px/1.5 system-ui;max-width:32rem;margin:3rem auto;padding:0 1.25rem}
label{display:block;margin:1.25rem 0 .25rem;font-weight:600}
input,textarea{font:inherit;width:100%;box-sizing:border-box;padding:.6rem;border:1px solid #8886;border-radius:.6rem}
textarea{font:13px/1.4 ui-monospace,monospace}input[type=file]{margin-top:.5rem}
li{margin:.5rem 0}
button{font:inherit;font-weight:600;margin-top:1.5rem;padding:.7rem 1.4rem;border:0;border-radius:.6rem;background:#0a66d8;color:#fff}
p{margin:.25rem 0}small{opacity:.75}
</style>
<h1>${esc(title)}</h1>${body}</html>`;

/** One variable: a line, hidden when it is a secret, or a box and a file for a key of several lines. */
function fieldOf(name: string, given: boolean) {
	const hint = given ? "Already given: leave empty to keep it" : "";
	const of = `id="${name}" name="${name}" autocomplete="off" placeholder="${hint}"`;
	const label = `<label for="${name}">${esc(name)}</label>`;
	return ofLines(name)
		? `${label}<textarea ${of} rows="6" spellcheck="false"></textarea><input type="file" data-for="${name}" aria-label="${esc(name)}, from a file">`
		: `${label}<input ${of} type="${inClear(name) ? "text" : "password"}">`;
}

/** The file stays in the page: its text goes in the box above it. */
const READ_FILES = `<script>
for (const file of document.querySelectorAll("input[type=file]"))
	file.onchange = async () => {
		if (file.files[0])
			document.getElementById(file.dataset.for).value = await file.files[0].text();
	};
</script>`;

const formOf = (needs: Need[], have: Record<string, string>) =>
	`<form method="post">${needs
		.map(
			(n) =>
				`<section><h2>${esc(n.what)}</h2><p>${esc(n.why)}</p><p><small>Cost: ${esc(n.cost)}.${n.url ? ` <a href="${esc(n.url)}" target="_blank" rel="noreferrer">Where to get it</a>` : ""}</small></p>${n.steps.length ? `<ol>${n.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}${n.env.map((name) => fieldOf(name, Boolean(have[name]))).join("")}</section>`,
		)
		.join(
			"",
		)}<button>Save</button></form><p><small>Kept on this computer only, for this app only. Your assistant does not see what you type here.</small></p>${READ_FILES}`;

async function bodyOf(request: IncomingMessage) {
	let text = "";
	for await (const chunk of request) {
		text += String(chunk);
		if (text.length > LONGEST) throw new Error("too long");
	}
	return new URLSearchParams(text);
}

/** Opens an address in the person's browser. False: they open it themselves. */
export function openBrowser(url: string) {
	const [command, args] =
		process.platform === "darwin"
			? ["open", [url]]
			: process.platform === "win32"
				? ["cmd", ["/c", "start", "", url]]
				: ["xdg-open", [url]];
	const child = spawn(command, args, { stdio: "ignore", detached: true });
	child.on("error", () => {});
	child.unref();
}

/** Shows the page and waits until the person saves. Returns the names of the variables given. */
export function askKeys(
	m: Module,
	open: (url: string) => void,
	root = ROOT,
): Promise<string[]> {
	const needs = m.needs.filter((n) => n.env.length);
	if (!needs.length) throw new Refusal(`${m.name} needs no key.`);
	// only who has this address, seen in this browser alone, can answer
	const path = `/${randomBytes(24).toString("base64url")}`;
	return new Promise((done, refuse) => {
		const server = createServer((request, response) => {
			const answer = (status: number, title: string, body: string) => {
				response.writeHead(status, {
					"content-type": "text/html; charset=utf-8",
					"cache-control": "no-store",
					connection: "close",
				});
				response.end(page(title, body));
			};
			if (request.url !== path) return answer(404, "Not here", "");
			if (request.method !== "POST")
				return answer(
					200,
					`Keys for ${m.name}`,
					formOf(needs, keysOf(m, root)),
				);
			bodyOf(request)
				.then((form) => {
					const names = saveKeys(m, Object.fromEntries(form), root);
					answer(
						200,
						"Saved",
						"<p>You can close this page and go back to your assistant.</p>",
					);
					finish(() => done(names));
				})
				.catch((err: unknown) =>
					answer(
						400,
						"That did not work",
						`<p>${err instanceof Refusal ? `${esc(err.message)} ` : ""}Go back and try again.</p>`,
					),
				);
		});
		const timer = setTimeout(
			() =>
				finish(() =>
					refuse(new Refusal("The page was open for 15 minutes: ask again.")),
				),
			OPEN_MS,
		);
		const finish = (then: () => void) => {
			clearTimeout(timer);
			server.close(then);
		};
		server.listen(0, "127.0.0.1", () =>
			open(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`),
		);
	});
}
