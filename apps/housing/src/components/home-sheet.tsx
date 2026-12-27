// One home: what it costs with what nobody said, how it fits, where it is shown, who was written to,
// the visits, and the decision. Every form opens in place of the content.

import { dayIn } from "@lifewright/app/dates";
import { useViewer } from "@lifewright/app/screen";
import { Alert } from "@lifewright/ui/alert";
import { Button } from "@lifewright/ui/button";
import { Disclosure } from "@lifewright/ui/disclosure";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { Anchor, ButtonAnchor, ButtonLink } from "@lifewright/ui/link";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { Line, Part, Well } from "@lifewright/ui/well";
import {
	CheckIcon,
	ChevronRightIcon,
	CircleHelpIcon,
	EllipsisIcon,
	ExternalLinkIcon,
	XIcon,
} from "lucide-react";
import { useState } from "react";

import type { CostLine, HomeDetail } from "#/housing/contract";
import { duration } from "#/housing/text";

import { useActions } from "./actions";
import { NotSaid, Pasted, Photo, useTexts } from "./bits";
import {
	AskMessageForm,
	NewContactForm,
	NewVisitForm,
	type OpenForm,
	RefuseForm,
	WayForm,
} from "./forms";
import { FactsForm } from "./home-forms";
import { MEANS, STAGES, visitState } from "./words";

export function HomeSheet({
	home,
	open,
	dailyPlace,
	onClose,
	onOpenHome,
}: {
	home: HomeDetail;
	open: boolean;
	/** where they go every day, as they wrote it */
	dailyPlace: string | null;
	onClose: () => void;
	onOpenHome: (id: string) => void;
}) {
	const [view, setView] = useState<OpenForm | null>(null);
	const back = () => setView(null);
	const actions = useActions();
	const today = dayIn(useViewer().timeZone);
	const t = useTexts();
	// said before they write a second time to the same people
	const sent = home.maybeSame.find((m) => m.writtenOn.length);
	const twin = sent
		? `You wrote for "${sent.name}" on ${t.day(sent.writtenOn.at(-1) ?? "")}, and it may be the same home.`
		: null;
	const swap = {
		facts: () =>
			setView({
				key: "facts",
				title: "What is known",
				form: (
					<FactsForm
						home={home}
						done={(id) => {
							back();
							if (id !== home.id) onOpenHome(id);
						}}
					/>
				),
			}),
		refuse: () =>
			setView({
				key: "refuse",
				title: "Refuse this home",
				form: (
					<RefuseForm
						home={home}
						// on to the next one
						done={() => {
							back();
							onClose();
						}}
					/>
				),
			}),
		way: () =>
			setView({
				key: "way",
				title: "Travel time",
				form: <WayForm from={home.id} to={null} way={home.way} done={back} />,
			}),
		contact: () =>
			setView({
				key: "contact",
				title: "Who I wrote to",
				form: (
					<NewContactForm
						home={{
							id: home.id,
							again: home.contacts.length > 0 || home.maybeSame.length > 0,
							twin,
						}}
						today={today}
						done={back}
					/>
				),
			}),
		message: () =>
			setView({
				key: "message",
				title: "Ask for a message",
				form: <AskMessageForm home={{ id: home.id, twin }} done={back} />,
			}),
		visit: () =>
			setView({
				key: "visit",
				title: "Add a visit",
				form: <NewVisitForm home={home.id} done={back} />,
			}),
	};
	const decided = home.decision !== null;
	return (
		<ResponsiveSheet
			wide
			open={open}
			onOpenChange={(o) => {
				if (o) return;
				back();
				onClose();
			}}
			title={view?.title ?? home.name}
			onBack={view ? back : undefined}
			backLabel="Home"
			bodyKey={view?.key ?? "content"}
			footer={
				<SheetActions
					secondary={
						<Button
							size="lg"
							variant="outline"
							className="px-5"
							disabled={actions.busy}
							onClick={
								decided
									? () =>
											void actions.decide(home, {
												decision: null,
												reason: null,
											})
									: swap.refuse
							}
						>
							{decided ? "Undecided" : "Refuse"}
						</Button>
					}
					primary={
						home.decision === "kept" ? (
							<Button size="lg" onClick={swap.visit}>
								Add a visit
							</Button>
						) : (
							<Button
								size="lg"
								disabled={actions.busy}
								onClick={() =>
									void actions.decide(home, { decision: "kept", reason: null })
								}
							>
								Keep it
							</Button>
						)
					}
				/>
			}
		>
			{view ? (
				view.form
			) : (
				<div className="flex flex-col gap-6">
					<Photos home={home} />
					{home.unread ? (
						<Unread home={home} onType={swap.facts} />
					) : (
						<Head home={home} />
					)}
					{home.warning ? (
						<Alert variant="negative">{home.warning}</Alert>
					) : null}
					{home.facts.moneyAsked ? (
						<p className="text-meta text-muted-foreground">
							What they asked: “{home.facts.moneyAsked}”
						</p>
					) : null}
					<MaybeSame home={home} actions={actions} onOpenHome={onOpenHome} />
					{/* a dozen lines of "not said" help nobody */}
					{home.unread ? null : (
						<>
							<Costs home={home} onEdit={swap.facts} />
							<Fits home={home} dailyPlace={dailyPlace} onWay={swap.way} />
						</>
					)}
					<People home={home} swap={swap} actions={actions} />
					<Links home={home} actions={actions} onOpenHome={onOpenHome} />
					{home.pasted && !home.unread ? (
						<Disclosure label="What you pasted">
							<Pasted>{home.pasted}</Pasted>
						</Disclosure>
					) : null}
					{home.description ? (
						<Disclosure label="Text of the advert">
							<Pasted>{home.description}</Pasted>
						</Disclosure>
					) : null}
					<Button
						variant="quiet"
						size="sm"
						className="-ml-2.5 self-start text-muted-foreground"
						disabled={actions.busy}
						onClick={async () => {
							if (await actions.removeHome(home.id)) onClose();
						}}
					>
						Take it off my list
					</Button>
				</div>
			)}
		</ResponsiveSheet>
	);
}

/** Nobody read it: what they pasted, and the two ways to go on. */
function Unread({ home, onType }: { home: HomeDetail; onType: () => void }) {
	const url = home.links[0]?.url;
	return (
		<>
			{home.pasted ? (
				<Part title="What you pasted">
					<Well>
						<Pasted>{home.pasted}</Pasted>
					</Well>
				</Part>
			) : null}
			<div className="flex flex-col gap-3">
				<p className="text-pretty text-body">
					Nobody read it yet. Say to your assistant: “read what I pasted”. Or
					type what you know.
				</p>
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" onClick={onType}>
						Type what you know
					</Button>
					{url ? (
						<ButtonAnchor
							variant="outline"
							href={url}
							target="_blank"
							rel="noreferrer"
						>
							Open the page
							<ExternalLinkIcon data-icon="inline-end" aria-hidden="true" />
						</ButtonAnchor>
					) : null}
				</div>
			</div>
		</>
	);
}

function Photos({ home }: { home: HomeDetail }) {
	const photos = home.facts.photos ?? [];
	if (!photos.length) return null;
	return (
		<div
			className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1"
			role="group"
			aria-label="Photos"
			// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a row that scrolls is reached by the keyboard
			tabIndex={0}
		>
			{photos.map((src) => (
				<Photo key={src} src={src} className="h-44 w-60 snap-start" />
			))}
		</div>
	);
}

function Head({ home }: { home: HomeDetail }) {
	const t = useTexts();
	const { facts, cost } = home;
	const rent = cost.rentAll ?? facts.rent;
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex flex-wrap items-center gap-2">
				<p className="flex items-baseline gap-1.5">
					{rent === null ? (
						<span className="font-semibold text-title">Rent not said</span>
					) : (
						<>
							<span className="amount font-semibold text-figure">
								{t.money(rent)}
							</span>
							<span className="text-body text-muted-foreground">
								{cost.rentAll === null
									? "a month, charges not said"
									: "a month with charges"}
							</span>
						</>
					)}
				</p>
				{home.decision ? (
					<StatusPill status={home.decision === "kept" ? "good" : "neutral"}>
						{home.decision === "kept" ? "Kept" : "Refused"}
					</StatusPill>
				) : null}
			</div>
			<p className="text-body text-muted-foreground">
				{factsLine(home, t).join(" · ") || "Nothing else is known yet."}
			</p>
			{facts.address ? <p className="text-body">{facts.address}</p> : null}
			{home.reason ? (
				<p className="text-body">You said: {home.reason}</p>
			) : null}
		</div>
	);
}

const factsLine = (
	{ facts }: HomeDetail,
	t: ReturnType<typeof useTexts>,
): string[] =>
	[
		facts.surface !== null && t.area(facts.surface),
		facts.rooms !== null &&
			`${facts.rooms} room${facts.rooms === 1 ? "" : "s"}`,
		facts.furnished !== null &&
			(facts.furnished ? "furnished" : "not furnished"),
		facts.floor && `floor ${facts.floor}`,
		facts.energy && `energy ${facts.energy}`,
		facts.place,
		facts.landlord && (facts.landlord === "agency" ? "agency" : "private"),
		facts.availableOn && `free from ${t.day(facts.availableOn)}`,
	].filter((x): x is string => Boolean(x));

function MaybeSame({
	home,
	actions,
	onOpenHome,
}: {
	home: HomeDetail;
	actions: ReturnType<typeof useActions>;
	onOpenHome: (id: string) => void;
}) {
	const t = useTexts();
	return home.maybeSame.map((m) => (
		<Well key={m.id} className="flex flex-col gap-2">
			<p className="text-pretty text-body">
				Is it the same home as{" "}
				<Button
					variant="link"
					className="h-auto! p-0! font-medium text-body"
					onClick={() => onOpenHome(m.id)}
				>
					{m.name}
				</Button>
				? {m.why[0]?.toUpperCase()}
				{m.why.slice(1)}.
				{m.writtenOn.length
					? ` You wrote for it on ${t.day(m.writtenOn.at(-1) ?? "")}.`
					: ""}
			</p>
			<div className="flex gap-2">
				<Button
					variant="outline"
					disabled={actions.busy}
					onClick={async () => {
						const r = await actions.join(home.id, m.id);
						if (r) onOpenHome(r.id);
					}}
				>
					The same one
				</Button>
				<Button
					variant="quiet"
					disabled={actions.busy}
					onClick={() => void actions.separate(home.id, m.id, false)}
				>
					Two homes
				</Button>
			</div>
		</Well>
	));
}

function Costs({ home, onEdit }: { home: HomeDetail; onEdit: () => void }) {
	const t = useTexts();
	const { cost } = home;
	const lines = (all: CostLine[]) =>
		all.map((l) => (
			<Line key={l.key} label={l.label}>
				{l.amount === null ? (
					<NotSaid />
				) : (
					<span className="amount">{t.money(l.amount)}</span>
				)}
			</Line>
		));
	const total = (n: number | null, of: CostLine[]) =>
		n === null ? null : (
			<Line
				strong
				label={
					of.some((l) => l.amount === null) ? "Total of what is said" : "Total"
				}
			>
				<span className="amount">{t.money(n)}</span>
			</Line>
		);
	return (
		<Part
			title="What it costs"
			action={
				<Button variant="quiet" size="sm" className="-mr-2.5" onClick={onEdit}>
					Edit what is known
				</Button>
			}
		>
			<div className="grid gap-3 sm:grid-cols-2">
				<Well>
					<p className="font-medium text-meta text-muted-foreground">
						Each month
					</p>
					<dl>
						{lines(cost.monthlyLines)}
						{total(cost.monthly, cost.monthlyLines)}
					</dl>
				</Well>
				<Well>
					<p className="font-medium text-meta text-muted-foreground">
						The day of the keys
					</p>
					<dl>
						{lines(cost.moveInLines)}
						{total(cost.moveIn, cost.moveInLines)}
					</dl>
				</Well>
			</div>
			{cost.notSaid.length ? (
				<p className="text-pretty text-meta text-muted-foreground">
					To ask: {cost.notSaid.join(", ").toLowerCase()}.
				</p>
			) : null}
		</Part>
	);
}

const CHECK = {
	ok: { icon: CheckIcon, className: "text-positive", word: "Yes" },
	off: { icon: XIcon, className: "text-negative", word: "No" },
	unknown: {
		icon: CircleHelpIcon,
		className: "text-muted-foreground",
		word: "Not said",
	},
} as const;

function Fits({
	home,
	dailyPlace,
	onWay,
}: {
	home: HomeDetail;
	dailyPlace: string | null;
	onWay: () => void;
}) {
	const t = useTexts();
	const { way, distanceKm } = home;
	return (
		<Part title="What you asked for">
			{home.fit.checks.length ? (
				<ul className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
					{home.fit.checks.map((c) => {
						const { icon: Icon, className, word } = CHECK[c.state];
						return (
							<li key={c.key} className="flex items-center gap-2 text-body">
								<Icon
									className={cn("size-4 shrink-0", className)}
									aria-hidden="true"
									strokeWidth={2.25}
								/>
								<span className="min-w-0 flex-1 truncate first-letter:uppercase">
									{c.label}
								</span>
								<span className="text-meta text-muted-foreground">{word}</span>
							</li>
						);
					})}
				</ul>
			) : (
				<p className="text-body text-muted-foreground">
					You gave no criterion yet. They are in Settings.
				</p>
			)}
			<div className="flex items-center justify-between gap-3">
				<p className="text-pretty text-body">
					{way
						? `${duration(way.minutes)}, ${MEANS[way.means].toLowerCase()}`
						: "Travel time not known"}
					<span className="text-muted-foreground">
						{distanceKm === null
							? ""
							: `, ${t.distance(distanceKm)} in a straight line`}
						{dailyPlace ? `, to ${dailyPlace}` : ", to where you go every day"}
					</span>
				</p>
				<Button variant="quiet" size="sm" className="-mr-2.5" onClick={onWay}>
					{way ? "Change" : "Add it"}
				</Button>
			</div>
		</Part>
	);
}

function People({
	home,
	swap,
	actions,
}: {
	home: HomeDetail;
	swap: Record<"contact" | "message" | "visit", () => void>;
	actions: ReturnType<typeof useActions>;
}) {
	const t = useTexts();
	const { asked } = home;
	const waiting =
		asked?.kind === "write_message" && asked.status !== "done" ? asked : null;
	const row =
		"pressable flex min-h-13 items-center gap-3 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
	return (
		<Part
			title="Messages and visits"
			action={
				<DropdownMenu>
					<DropdownMenuTrigger
						aria-label="Add a message or a visit"
						className="grid size-9 place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
					>
						<EllipsisIcon className="size-5" aria-hidden="true" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-56">
						<DropdownMenuGroup>
							<DropdownMenuItem onClick={swap.contact}>
								I wrote to them
							</DropdownMenuItem>
							<DropdownMenuItem onClick={swap.visit}>
								Add a visit
							</DropdownMenuItem>
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			}
		>
			{home.contacts.length || home.visits.length ? (
				<Well className="flex flex-col divide-y divide-border overflow-hidden p-0">
					{home.contacts.map((c) => (
						<ButtonLink
							key={c.id}
							to="/contacts"
							search={{ contact: c.id }}
							variant="ghost"
							className={cn(row, "h-auto rounded-none! justify-start")}
						>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="truncate font-medium text-body">
									{c.name ?? "Someone without a name"}
								</span>
								<span className="text-meta text-muted-foreground">
									{STAGES[c.stage].label}, {t.day(c.since)}
								</span>
							</span>
							<ChevronRightIcon
								className="size-4 text-muted-foreground"
								aria-hidden="true"
							/>
						</ButtonLink>
					))}
					{home.visits.map((v) => (
						<ButtonLink
							key={v.id}
							to="/visits"
							search={{ visit: v.id }}
							variant="ghost"
							className={cn(row, "h-auto rounded-none! justify-start")}
						>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="truncate font-medium text-body">
									Visit{v.day ? ` on ${t.day(v.day)}` : ""}
									{v.time ? ` at ${t.time(v.time)}` : ""}
								</span>
								<span className="text-meta text-muted-foreground">
									{visitState(v).label}
								</span>
							</span>
							<ChevronRightIcon
								className="size-4 text-muted-foreground"
								aria-hidden="true"
							/>
						</ButtonLink>
					))}
				</Well>
			) : (
				<p className="text-body text-muted-foreground">
					You did not write for this home yet.
				</p>
			)}
			{waiting ? (
				<Well className="flex items-center justify-between gap-3">
					<p className="text-pretty text-body">
						{waiting.status === "open"
							? "A message waits for your assistant to prepare it."
							: "Your assistant took it, and the message is not here yet. If it stopped, take it back."}
					</p>
					<Button
						variant="quiet"
						size="sm"
						disabled={actions.busy}
						onClick={() => void actions.withdraw(waiting.id)}
					>
						Take back
					</Button>
				</Well>
			) : (
				<div className="flex flex-wrap items-center gap-2">
					<Button variant="outline" onClick={swap.message}>
						{home.contacts.length
							? "Ask for another message"
							: "Ask for a message"}
					</Button>
					{home.contacts.length ? null : (
						<Button variant="quiet" onClick={swap.contact}>
							I wrote to them
						</Button>
					)}
				</div>
			)}
		</Part>
	);
}

function Links({
	home,
	actions,
	onOpenHome,
}: {
	home: HomeDetail;
	actions: ReturnType<typeof useActions>;
	onOpenHome: (id: string) => void;
}) {
	const t = useTexts();
	const links = home.links.filter((l) => l.url || l.joinedBy);
	if (!links.length) return null;
	return (
		<Part title={links.length > 1 ? "Where it is shown" : "The advert"}>
			<ul className="flex flex-col gap-2">
				{links.map((l) => (
					<li key={l.id} className="flex items-center justify-between gap-3">
						<span className="flex min-w-0 flex-col">
							{l.url ? (
								<Anchor
									href={l.url}
									target="_blank"
									rel="noreferrer"
									className="inline-flex items-center gap-1.5 truncate rounded-sm font-medium text-body text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-primary-strong"
								>
									{l.site}
									<ExternalLinkIcon className="size-3.5" aria-hidden="true" />
								</Anchor>
							) : (
								<span className="text-body">Typed by hand</span>
							)}
							<span className="text-meta text-muted-foreground">
								{home.unread ? "Pasted" : "Last seen"} {t.day(l.lastSeenOn)}
								{l.joinedBy === "rule" ? ", joined by the app" : ""}
							</span>
						</span>
						{l.joinedBy ? (
							<Button
								variant="quiet"
								size="sm"
								className="-mr-2.5"
								disabled={actions.busy}
								onClick={async () => {
									const r = await actions.separate(l.id, home.id, true);
									if (r) onOpenHome(home.id);
								}}
							>
								Not this home
							</Button>
						) : null}
					</li>
				))}
			</ul>
		</Part>
	);
}
