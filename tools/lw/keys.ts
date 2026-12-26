// The keys a person gets elsewhere (a bank, a job board, an image service) for an app that needs one.
// They type them in a page of this computer, open for a few minutes: the key never passes through the
// conversation, and the assistant only learns that it was given.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import type { Module, Need } from "@lifewright/core/module";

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
		...Object.fromEntries(names.map((n) => [n, given[n].trim()])),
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
input{font:inherit;width:100%;box-sizing:border-box;padding:.6rem;border:1px solid #8886;border-radius:.6rem}
button{font:inherit;font-weight:600;margin-top:1.5rem;padding:.7rem 1.4rem;border:0;border-radius:.6rem;background:#0a66d8;color:#fff}
p{margin:.25rem 0}small{opacity:.75}
</style>
<h1>${esc(title)}</h1>${body}</html>`;

const formOf = (needs: Need[], have: Record<string, string>) =>
	`<form method="post">${needs
		.map(
			(n) =>
				`<section><h2>${esc(n.what)}</h2><p>${esc(n.why)}</p><p><small>Cost: ${esc(n.cost)}.${n.url ? ` <a href="${esc(n.url)}" target="_blank" rel="noreferrer">Where to get it</a>` : ""}</small></p>${n.env
					.map(
						(name) =>
							`<label for="${name}">${esc(name)}</label><input id="${name}" name="${name}" type="password" autocomplete="off" placeholder="${have[name] ? "Already given: leave empty to keep it" : ""}">`,
					)
					.join("")}</section>`,
		)
		.join(
			"",
		)}<button>Save</button></form><p><small>Kept on this computer only, for this app only. Your assistant does not see what you type here.</small></p>`;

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
			bodyOf(request).then(
				(form) => {
					const names = saveKeys(m, Object.fromEntries(form), root);
					answer(
						200,
						"Saved",
						"<p>You can close this page and go back to your assistant.</p>",
					);
					finish(() => done(names));
				},
				() => answer(400, "That did not work", "<p>Go back and try again.</p>"),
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
