// Videos: their captions, through yt-dlp (https://github.com/yt-dlp/yt-dlp), which the person installs
// only when a video is asked for.
//
// YouTube offers a caption track in a hundred languages, all but one translated by a machine. Only the
// track in the language that was spoken is taken: the words must be those that were said.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Refusal } from "../lw/shell.ts";
import type { Text } from "./base.ts";
import { blocksOfCaptions, looksTranslated } from "./captions.ts";

export type Ran = { ok: boolean; out: string; error: string };
export type YtDlp = (args: string[]) => Ran;

/** The site asks us to stop: going on would only make it last longer. */
export class SlowDown extends Refusal {}

export const ytDlp: YtDlp = (args) => {
	const run = spawnSync(
		"yt-dlp",
		["--ignore-config", "--no-warnings", ...args],
		{
			encoding: "utf8",
			timeout: 5 * 60_000,
			maxBuffer: 256 * 1024 * 1024,
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		},
	);
	if (run.error && "code" in run.error && run.error.code === "ENOENT")
		throw new Refusal(
			"Videos need yt-dlp, which is not on this computer. Tell the person what it is (a free program that reads the captions of a video), then install a recent version: brew install yt-dlp (macOS), winget install yt-dlp.yt-dlp (Windows), pipx install yt-dlp (Linux: the one of an older system is often too old to work). Then the same command again.",
		);
	return {
		ok: run.status === 0,
		out: run.stdout ?? "",
		error: run.stderr ?? "",
	};
};

function need(run: Ran, what: string): string {
	if (run.ok) return run.out;
	if (/\b429\b|too many requests|rate.?limit|not a bot/i.test(run.error))
		throw new SlowDown(
			"YouTube asks to slow down. What was obtained is kept. Wait an hour or two, then the same command goes on where it stopped.",
		);
	const [why = "yt-dlp stopped without saying why"] = run.error
		.split("\n")
		.filter((l) => l.startsWith("ERROR:"))
		.map((l) =>
			l.replace(/^ERROR:\s*(?:\[[^\]]*\]\s*)?(?:[\w-]{11}:\s*)?/, ""),
		);
	throw new Refusal(`${what}: ${why}`);
}

const VIDEO = /^[\w-]{11}$/;
export const videoLink = (id: string) =>
	`https://www.youtube.com/watch?v=${id}`;
/** Not the bare id: some start with a dash, which a command would take for an option. */
export const videoTextId = (id: string) => `yt-${id}`;

/** What an address of YouTube points to; null when it is another site. */
export function youtubeAddress(
	source: string,
): { video: string } | { list: string } | null {
	if (!URL.canParse(source)) return null;
	const url = new URL(source);
	const host = url.hostname.replace(/^(?:www|m|music)\./, "");
	if (host !== "youtube.com" && host !== "youtu.be") return null;
	const [first = "", second = ""] = url.pathname.split("/").filter(Boolean);
	const video =
		host === "youtu.be"
			? first
			: first === "watch"
				? (url.searchParams.get("v") ?? "")
				: ["shorts", "live", "embed"].includes(first)
					? second
					: "";
	if (VIDEO.test(video)) return { video };
	// the front page of a channel mixes its shorts, its lives and its videos
	const channel =
		(first.startsWith("@") && !second) ||
		(["channel", "c", "user"].includes(first) &&
			url.pathname.split("/").filter(Boolean).length === 2);
	return {
		list: channel
			? `https://www.youtube.com/${url.pathname.split("/").filter(Boolean).join("/")}/videos`
			: source,
	};
}

/** The videos of a channel, the newest first, or of a playlist, in its order. */
export function listVideos(list: string, last: number | undefined, run: YtDlp) {
	return need(
		run([
			"--flat-playlist",
			...(last ? ["--playlist-end", String(last)] : []),
			"--print",
			"%(id)s\t%(title)s",
			"--",
			list,
		]),
		"The list could not be read",
	)
		.split("\n")
		.map((line) => line.split("\t"))
		.filter(([id]) => VIDEO.test(id))
		.map(([id, title = ""]) => ({ id, title }));
}

type Track = { url?: string; ext?: string };
type Tracks = Record<string, Track[]>;
export type VideoInfo = {
	id: string;
	title: string;
	channel?: string;
	uploader?: string;
	upload_date?: string;
	description?: string;
	language?: string | null;
	subtitles?: Tracks;
	automatic_captions?: Tracks;
};

const base = (language: string) => language.split("-")[0].toLowerCase();

/** The track with the words that were really said, written by a person if there is one. */
export function chooseTrack(info: VideoInfo) {
	const written = Object.keys(info.subtitles ?? {}).filter(
		(name) => name !== "live_chat",
	);
	const heard = Object.entries(info.automatic_captions ?? {})
		.filter(([, tracks]) => !tracks.some((t) => /[?&]tlang=/.test(t.url ?? "")))
		.map(([name]) => name);
	// a video dubbed by a machine has one of these for each voice
	const voices = heard.filter((name) => name.endsWith("-orig"));
	const only = (names: string[]) => (names.length === 1 ? names[0] : undefined);
	const spoken =
		info.language ??
		// nothing says it, but a single track can only be that one
		only(voices)?.replace(/-orig$/, "") ??
		only(written);
	if (!spoken) return null;
	const same = (name: string) => base(name) === base(spoken);
	const byPerson = written.find((n) => n === spoken) ?? written.find(same);
	if (byPerson) return { name: byPerson, automatic: false, spoken };
	const byMachine = voices.find(same) ?? heard.find(same);
	return byMachine ? { name: byMachine, automatic: true, spoken } : null;
}

export function videoText(id: string, run: YtDlp): Text {
	const folder = mkdtempSync(join(tmpdir(), "lifewright-video-"));
	try {
		const file = join(folder, "video");
		need(
			run([
				"--quiet",
				"--skip-download",
				"--no-playlist",
				"--write-info-json",
				"-o",
				file,
				"--",
				videoLink(id),
			]),
			"Not available",
		);
		const about = `${file}.info.json`;
		const info = JSON.parse(readFileSync(about, "utf8")) as VideoInfo;
		const track = chooseTrack(info);
		if (!track)
			throw new Refusal(
				"It has no captions in the language that is spoken, so its words cannot be had. A translated track is never taken in their place.",
			);
		need(
			run([
				"--quiet",
				"--skip-download",
				"--load-info-json",
				about,
				track.automatic ? "--write-auto-subs" : "--write-subs",
				"--sub-langs",
				track.name,
				"--sub-format",
				"vtt",
				"-o",
				file,
			]),
			"Its captions could not be had",
		);
		const captions = readdirSync(folder).find((f) => f.endsWith(".vtt"));
		if (!captions)
			throw new Refusal("Its captions are announced but were not given.");
		const text = readFileSync(join(folder, captions), "utf8");
		if (looksTranslated(text))
			throw new Refusal("Its captions were translated by a machine.");
		const blocks = blocksOfCaptions(text);
		if (!blocks.length) throw new Refusal("Its captions are empty.");
		const description = (info.description ?? "")
			.replace(/https?:\/\/\S+/g, "")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 600);
		return {
			head: {
				id: videoTextId(id),
				title: info.title,
				author: info.channel || info.uploader || "unknown",
				date:
					info.upload_date?.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") ??
					"unknown",
				link: videoLink(id),
				kind: "video",
				obtained: track.automatic
					? `automatic captions in ${track.spoken}: names and figures may be misheard, and who speaks is not said`
					: `captions in ${track.spoken}, given by the channel`,
				...(description && { about: description }),
			},
			blocks,
		};
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}
