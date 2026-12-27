// Texts, one list at a time: to mark, all of them, those with a check that fails, and what is true of
// the person. From 1024 px the text is beside its list, and j and k go to the next one and back; on a
// phone it opens in a sheet.

import { plural } from "@lifewright/app/numbers";
import { Button } from "@lifewright/ui/button";
import { EmptyState } from "@lifewright/ui/empty-state";
import { Kbd } from "@lifewright/ui/kbd";
import { CARD_PAD, PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { OpenRow, RowsCard, RowTile } from "@lifewright/ui/rows";
import {
	ScreenTabPanel,
	ScreenTabs,
	useScreenTab,
} from "@lifewright/ui/screen-tabs";
import { cn } from "@lifewright/ui/utils";
import {
	BadgeCheckIcon,
	BookOpenIcon,
	CircleHelpIcon,
	FileTextIcon,
	ListChecksIcon,
	PlusIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { Fact, TextRow } from "#/jobs/contract";
import { CHANNEL } from "#/jobs/words";
import { useFormat } from "#/lib/use-format";

import { useApplication } from "../applications/application-sheet";
import { FactSheet } from "./fact-sheet";
import { TextView } from "./text-view";

const TABS = ["mark", "all", "checks", "facts"] as const;
type Tab = (typeof TABS)[number];

/** Only what was sent is to mark: a draft is still to read, in Today. */
const toMark = (t: TextRow) => t.status === "sent" && !t.marks.length;

/** What a list says of itself when it is empty. */
const EMPTY = {
	mark: {
		icon: BadgeCheckIcon,
		title: "Nothing to mark",
		description:
			"A text you sent comes here once. A minute of marks teaches the next one more than any advice.",
	},
	all: {
		icon: FileTextIcon,
		title: "No text yet",
		description:
			"Open an application and write one, or ask your assistant to prepare it. Nothing leaves without your yes.",
	},
	checks: {
		icon: ListChecksIcon,
		title: "No check fails",
		description:
			"A fact that rests on nothing, a hole left in the words, another company’s name: the texts that have one come here.",
	},
};

export function TextsScreen({
	texts,
	facts,
}: {
	texts: TextRow[];
	facts: Fact[];
}) {
	const [tab, setTab] = useScreenTab<Tab>("texts", TABS, "mark");
	const [fact, setFact] = useState<Fact | null>(null);
	const [factOpen, setFactOpen] = useState(false);
	const openFact = (f: Fact | null) => {
		setFact(f);
		setFactOpen(true);
	};
	const lists = {
		mark: texts.filter(toMark),
		all: texts,
		checks: texts.filter((t) => t.checks.length && t.status !== "sent"),
	};
	const count = (label: string, n: number) => (n ? `${label} ${n}` : label);
	return (
		<>
			<PageHeader
				title="Texts"
				description="What you wrote, what you changed in it, and what it rests on."
			/>
			<ScreenTabs
				value={tab}
				onChange={setTab}
				label="Texts"
				className="-mt-2.5 gap-4 lg:mt-0 lg:gap-5"
				tabs={[
					{ value: "mark", label: count("To mark", lists.mark.length) },
					{ value: "all", label: "All" },
					{ value: "checks", label: count("Checks", lists.checks.length) },
					{ value: "facts", label: "Facts" },
				]}
			>
				{(["mark", "all", "checks"] as const).map((t) => (
					<ScreenTabPanel key={t} value={t}>
						<Reader
							texts={lists[t]}
							facts={facts}
							shown={tab === t}
							empty={EMPTY[texts.length ? t : "all"]}
						/>
					</ScreenTabPanel>
				))}
				<ScreenTabPanel value="facts">
					<Facts facts={facts} onOpen={openFact} />
				</ScreenTabPanel>
			</ScreenTabs>
			<FactSheet fact={fact} open={factOpen} onOpenChange={setFactOpen} />
		</>
	);
}

/** The list, and the text that is open: beside it on a desktop, in a sheet on a phone. */
function Reader({
	texts,
	facts,
	shown,
	empty,
}: {
	texts: TextRow[];
	facts: Fact[];
	/** its tab is the open one: the keys are for it */
	shown: boolean;
	empty: React.ComponentProps<typeof EmptyState>;
}) {
	const { shortDay } = useFormat();
	const application = useApplication();
	const [chosen, setChosen] = useState<string | null>(null);
	const [open, setOpen] = useState(false);
	// a text that was marked leaves the list: the one that takes its place comes next
	const place = useRef(0);
	const at = texts.findIndex((t) => t.id === chosen);
	const index = at < 0 ? Math.min(place.current, texts.length - 1) : at;
	useEffect(() => {
		if (at >= 0) place.current = at;
	}, [at]);
	const text = texts[index];
	const inSheet = at >= 0 ? texts[at] : null;

	useEffect(() => {
		if (!shown) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			const step = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
			const typing =
				e.target instanceof HTMLElement &&
				(e.target.isContentEditable ||
					/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
			if (!step || typing) return;
			const next = texts[index + step];
			if (!next) return;
			e.preventDefault();
			setChosen(next.id);
			document
				.getElementById(`text-row-${next.id}`)
				?.scrollIntoView({ block: "nearest" });
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [shown, texts, index]);

	if (!text)
		return (
			<PageBody>
				<EmptyState {...empty} />
			</PageBody>
		);
	const view = (t: TextRow) => (
		<TextView
			key={t.id}
			text={t}
			facts={facts}
			onSent={() => {
				setOpen(false);
				application.open(t.applicationId, { at: "step", kind: "sent" });
			}}
			onRemoved={() => setOpen(false)}
		/>
	);
	return (
		<div className="grid grid-cols-1 gap-4 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start lg:gap-5">
			<div className="flex min-w-0 flex-col gap-3">
				<RowsCard title={plural(texts.length, "text")} inset={16}>
					{texts.map((t, i) => (
						<Row
							key={t.id}
							text={t}
							day={shortDay(t.day)}
							current={i === index}
							onOpen={() => {
								setChosen(t.id);
								setOpen(!window.matchMedia("(min-width: 64rem)").matches);
							}}
						/>
					))}
				</RowsCard>
				<p className="hidden items-center gap-1.5 px-1 text-caption text-muted-foreground lg:flex">
					<Kbd>j</Kbd> next <Kbd>k</Kbd> back
				</p>
			</div>
			<article
				aria-label={`The text for ${text.company}`}
				className={cn(
					SURFACE,
					CARD_PAD,
					"hidden min-w-0 flex-col gap-4 lg:flex",
				)}
			>
				<div className="flex items-start justify-between gap-3">
					<div className="flex min-w-0 flex-col gap-0.5">
						<h2 className="font-semibold text-title">{text.company}</h2>
						<p className="text-meta text-muted-foreground">{text.title}</p>
					</div>
					<Button
						variant="quiet"
						size="sm"
						onClick={() => application.open(text.applicationId)}
					>
						Its application
					</Button>
				</div>
				{view(text)}
			</article>
			<ResponsiveSheet
				open={open && inSheet !== null}
				onOpenChange={setOpen}
				title={inSheet?.company ?? ""}
				description={inSheet?.title}
			>
				{inSheet ? view(inSheet) : null}
			</ResponsiveSheet>
			{application.sheet}
		</div>
	);
}

function Row({
	text,
	day,
	current,
	onOpen,
}: {
	text: TextRow;
	day: string;
	current: boolean;
	onOpen: () => void;
}) {
	const failed = text.status === "sent" ? 0 : text.checks.length;
	return (
		<OpenRow
			id={`text-row-${text.id}`}
			title={text.company}
			detail={text.question ?? `${CHANNEL[text.channel]}, ${text.title}`}
			current={current}
			chevron={false}
			end={
				<span className="flex shrink-0 flex-col items-end gap-0.5 text-caption text-muted-foreground">
					{day}
					{failed ? (
						<span className="flex items-center gap-1 text-caution">
							<TriangleAlertIcon className="size-3" aria-hidden="true" />
							{failed} to look at
						</span>
					) : text.status === "sent" ? null : (
						"Not sent"
					)}
				</span>
			}
			onOpen={onOpen}
		/>
	);
}

function Facts({
	facts,
	onOpen,
}: {
	facts: Fact[];
	onOpen: (fact: Fact | null) => void;
}) {
	const add = (
		<Button size="sm" variant="quiet" onClick={() => onOpen(null)}>
			<PlusIcon data-icon="inline-start" />
			Add
		</Button>
	);
	if (!facts.length)
		return (
			<PageBody>
				<EmptyState
					icon={BookOpenIcon}
					title="What is true of you"
					description="Write one thing you did, with its figure and where it can be seen. Your texts then rest on it."
					action={
						<Button onClick={() => onOpen(null)}>Add a first fact</Button>
					}
				/>
			</PageBody>
		);
	return (
		<PageBody>
			<RowsCard title="What is true of you" action={add}>
				{facts.map((f) => (
					<OpenRow
						key={f.id}
						lead={
							<RowTile
								icon={
									f.confirmed
										? f.kind === "story"
											? BookOpenIcon
											: BadgeCheckIcon
										: CircleHelpIcon
								}
							/>
						}
						title={f.title}
						detail={[
							f.confirmed ? null : "Not confirmed yet",
							f.proof ? `Seen in: ${f.proof}` : "No proof written",
							f.used ? `In ${plural(f.used, "text")}` : null,
						]
							.filter(Boolean)
							.join(" · ")}
						onOpen={() => onOpen(f)}
					/>
				))}
			</RowsCard>
		</PageBody>
	);
}
