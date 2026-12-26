// Today: what waits for the person, then the offers to decide, one at a time, then what their computer
// saw and left out.

import { dayIn } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { ComputerCard, useViewer } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Card } from "@lifewright/ui/card";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { EmptyState } from "@lifewright/ui/empty-state";
import { MainAside, PageBody } from "@lifewright/ui/page";
import { headerButton, PageHeader } from "@lifewright/ui/page-header";
import { OpenRow, RowsCard, RowTile } from "@lifewright/ui/rows";
import {
	BookmarkIcon,
	CoffeeIcon,
	FileTextIcon,
	MessageCircleReplyIcon,
	PlusIcon,
	SendIcon,
	TelescopeIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import type { Today, Waiting } from "#/jobs/contract";
import { useFormat } from "#/lib/use-format";
import type { getToday } from "#/server/api.functions";

import { useApplication } from "../applications/application-sheet";
import { AddOfferSheet, FollowSheet } from "./add-offer";
import { LeftOutSheet } from "./left-out";
import { MissingRules } from "./missing-rules";
import {
	Answers,
	OfferBody,
	OfferSheet,
	useDecide,
	useOfferLine,
} from "./offer-card";

type View = Awaited<ReturnType<typeof getToday>>;

/** The day in a sentence: "3 offers since yesterday. Northwind Studio waits for two dates from you." */
function sentence(v: Today): string {
	const [first] = v.waiting.filter((w) => w.kind === "answer");
	const offers = v.fresh
		? `${plural(v.fresh, "offer")} since yesterday.`
		: v.toDecide
			? `${plural(v.toDecide, "offer")} to decide.`
			: "";
	const waits = first
		? `${first.company} waits for you.`
		: v.waiting.length
			? `${plural(v.waiting.length, "text")} to read or to send.`
			: "";
	const said = [waits, offers].filter(Boolean).join(" ");
	if (said) return said;
	return v.followed && v.missing.length
		? "Say what you look for: the offers follow it."
		: "Nothing needs you.";
}

const WAIT_ICON = {
	answer: MessageCircleReplyIcon,
	read: FileTextIcon,
	send: SendIcon,
} satisfies Record<Waiting["kind"], unknown>;

export function TodayScreen({ view }: { view: View }) {
	const [following, setFollowing] = useState(false);
	const [adding, setAdding] = useState(false);
	const application = useApplication();
	const line = useOfferLine();
	const [kept, setKept] = useState<string | null>(null);
	const [keptOpen, setKeptOpen] = useState(false);
	const nothing =
		!view.followed && !view.applications && !view.offer && !view.kept.length;
	return (
		<>
			<PageHeader
				title="Today"
				description={nothing ? undefined : sentence(view)}
				actions={
					nothing ? undefined : (
						<DropdownMenu>
							<DropdownMenuTrigger aria-label="Add" className={headerButton}>
								<PlusIcon aria-hidden="true" />
							</DropdownMenuTrigger>
							<DropdownMenuContent align="end" className="w-56">
								<DropdownMenuItem onClick={() => setAdding(true)}>
									An offer you found
								</DropdownMenuItem>
								<DropdownMenuItem onClick={() => setFollowing(true)}>
									A company to follow
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					)
				}
			/>
			<PageBody>
				{nothing ? (
					<EmptyState
						icon={TelescopeIcon}
						title="Which company would you work for?"
						description="Follow one: your computer reads its offers, and they come here one at a time."
						action={
							<div className="flex flex-wrap justify-center gap-2">
								<Button size="lg" onClick={() => setFollowing(true)}>
									Follow a company
								</Button>
								<Button
									size="lg"
									variant="outline"
									onClick={() => setAdding(true)}
								>
									Add an offer
								</Button>
							</div>
						}
					/>
				) : (
					<MainAside
						main={
							<>
								{view.waiting.length ? (
									<RowsCard title="Waits for you">
										{view.waiting.map((w) => (
											<WaitingRow
												key={`${w.kind}-${w.applicationId}`}
												waiting={w}
												today={view.today}
												onOpen={() =>
													application.open(
														w.applicationId,
														w.textId
															? { at: "text", id: w.textId }
															: w.kind === "send"
																? { at: "step", kind: "sent" }
																: undefined,
													)
												}
											/>
										))}
									</RowsCard>
								) : null}
								{view.followed && view.missing.length ? (
									<MissingRules missing={view.missing} />
								) : null}
								<ToDecide view={view} onFollow={() => setFollowing(true)} />
							</>
						}
						aside={
							<>
								{view.kept.length ? (
									<RowsCard title="Kept for later">
										{view.kept.map((o) => (
											<OpenRow
												key={o.id}
												lead={<RowTile icon={BookmarkIcon} />}
												title={o.company}
												detail={`${o.title} · ${line(o)}`}
												onOpen={() => {
													setKept(o.id);
													setKeptOpen(true);
												}}
											/>
										))}
									</RowsCard>
								) : null}
								<LastLook view={view} />
							</>
						}
					/>
				)}
			</PageBody>
			<FollowSheet open={following} onOpenChange={setFollowing} />
			<AddOfferSheet open={adding} onOpenChange={setAdding} />
			<OfferSheet
				id={kept}
				open={keptOpen}
				onOpenChange={setKeptOpen}
				reasons={view.reasons}
				version={view}
			/>
			{application.sheet}
		</>
	);
}

function WaitingRow({
	waiting: w,
	today,
	onOpen,
}: {
	waiting: Waiting;
	today: string;
	onOpen: () => void;
}) {
	const { day } = useFormat();
	const near = w.until !== null && w.until <= today;
	return (
		<OpenRow
			lead={<RowTile icon={WAIT_ICON[w.kind]} />}
			title={w.what}
			detail={
				<>
					{w.company}
					{w.until ? (
						<>
							{" · "}
							<span className={near ? "font-medium text-caution" : undefined}>
								{w.until < today
									? `it was for ${day(w.until)}`
									: w.until === today
										? "today"
										: `until ${day(w.until)}`}
							</span>
						</>
					) : null}
				</>
			}
			onOpen={onOpen}
		/>
	);
}

/** The offer to decide now, or why there is none. */
function ToDecide({ view, onFollow }: { view: View; onFollow: () => void }) {
	const line = useOfferLine();
	const { say, busy } = useDecide();
	const { offer: o } = view;
	if (!o)
		return (
			<Card>
				<EmptyState
					bare
					icon={CoffeeIcon}
					title={
						view.readable && !view.run ? "No look yet" : "No offer to decide"
					}
					description={
						view.readable
							? !view.run
								? "On your computer, tell your assistant “Look for offers now”. It can do it each morning too: ask it."
								: view.missing.length
									? "What the next look of your computer finds comes here."
									: "What passes your rules comes here after the next look of your computer."
							: view.followed
								? "None of the companies you follow has a board that your computer can read. Paste the link of one of their offers."
								: "Follow a company and its offers come here."
					}
					action={
						view.readable ? undefined : (
							<Button variant="outline" onClick={onFollow}>
								Follow a company
							</Button>
						)
					}
				/>
			</Card>
		);
	return (
		<Card
			title="To decide"
			action={
				<span className="amount text-meta text-muted-foreground">
					{view.toDecide === 1 ? "The last one" : `1 of ${view.toDecide}`}
				</span>
			}
		>
			<div className="flex flex-col gap-4">
				<div className="flex flex-col gap-1">
					<h3 className="text-balance font-semibold text-title">{o.title}</h3>
					<p className="font-medium text-body">{o.company}</p>
					<p className="text-pretty text-meta text-muted-foreground">
						{line(o)}
					</p>
				</div>
				{/* the answers stay in sight on a phone: the words of the company come under them */}
				<OfferBody key={o.id} offer={o} clamp>
					<Answers offer={o} reasons={view.reasons} />
				</OfferBody>
				{view.toDecide > 1 ? (
					<Button
						size="sm"
						variant="ghost"
						disabled={busy}
						className="self-start text-muted-foreground"
						onClick={() => void say(o, "later", "It comes back last")}
					>
						Decide later
					</Button>
				) : null}
			</div>
		</Card>
	);
}

/** What the computer saw, what it left out and why, and the boards that did not answer. */
function LastLook({ view }: { view: View }) {
	const { number, day } = useFormat();
	const { timeZone } = useViewer();
	const [titles, setTitles] = useState(false);
	const { run, silent } = view;
	const left = Object.entries(run?.counts.leftOut ?? {}).sort(
		(a, b) => b[1] - a[1],
	);
	const total = left.reduce((sum, [, n]) => sum + n, 0);
	return (
		<>
			<ComputerCard run={run} />
			{total ? (
				<Card
					title="Left out at the last look"
					action={
						<span className="amount text-body text-muted-foreground">
							{number(total)}
						</span>
					}
				>
					<dl className="flex flex-col gap-2">
						{left.map(([why, n]) => (
							<div
								key={why}
								className="flex items-baseline justify-between gap-4 text-body"
							>
								<dt className="min-w-0 text-muted-foreground first-letter:uppercase">
									{why}
								</dt>
								<dd className="amount">{number(n)}</dd>
							</div>
						))}
					</dl>
					{view.unread ? (
						<Button
							size="sm"
							variant="quiet"
							aria-haspopup="dialog"
							className="-ml-2.5 mt-3 pointer-coarse:-ml-3.5"
							onClick={() => setTitles(true)}
						>
							See the titles nobody read
						</Button>
					) : null}
				</Card>
			) : null}
			<LeftOutSheet open={titles} onOpenChange={setTitles} version={run} />
			{silent.length ? (
				<RowsCard title="Did not answer">
					{silent.map((c) => (
						<li
							key={c.id}
							className="flex items-center gap-3 px-4 py-2.5 sm:px-5"
						>
							<RowTile icon={TriangleAlertIcon} />
							<span className="flex min-w-0 flex-col gap-0.5">
								<span className="font-medium text-body">{c.name}</span>
								<span className="text-pretty text-meta text-muted-foreground">
									{c.readAt
										? `Last answered ${day(dayIn(timeZone, new Date(c.readAt)))}. `
										: "It never answered. "}
									{c.readProblem}
								</span>
							</span>
						</li>
					))}
				</RowsCard>
			) : null}
		</>
	);
}
