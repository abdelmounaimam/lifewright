// One application, whole: where it stands, what they wait for, each step with its day, its texts, the
// offer as the company wrote it. What there is to do on it opens in the same sheet.
//
//   const application = useApplication();
//   application.open(id);
//   return <>…{application.sheet}</>;

import { useRead, useWrite } from "@lifewright/app/screen";
import { ReadError } from "@lifewright/app/screen";
import { Alert } from "@lifewright/ui/alert";
import { Button } from "@lifewright/ui/button";
import { Disclosure } from "@lifewright/ui/disclosure";
import { ButtonAnchor } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { OpenRow, RowTile } from "@lifewright/ui/rows";
import { SheetSkeleton } from "@lifewright/ui/sheet-skeleton";
import { Part, Well } from "@lifewright/ui/well";
import { useRouterState } from "@tanstack/react-router";
import {
	BanIcon,
	BriefcaseBusinessIcon,
	CheckIcon,
	ExternalLinkIcon,
	FileTextIcon,
	type LucideIcon,
	MailOpenIcon,
	MessagesSquareIcon,
	PencilLineIcon,
	PlusIcon,
	SendIcon,
	Undo2Icon,
} from "lucide-react";
import { useState } from "react";

import type { ApplicationDetail, StepKind, TextRow } from "#/jobs/contract";
import { CHANNEL, STEP, stateOf } from "#/jobs/words";
import { useFormat } from "#/lib/use-format";
import { getApplication, setWaiting, simply } from "#/server/api.functions";

import { StatePill, Words } from "../bits";
import { TextForm } from "../texts/text-form";
import { TextStatus, TextView } from "../texts/text-view";
import { ApplicationForm, QuietNotice } from "./application-form";
import { StepForm, WaitingForm } from "./step-form";

type View =
	| { at: "about" }
	| { at: "step"; kind: StepKind }
	| { at: "waiting" }
	| { at: "text"; id: string }
	| { at: "write" }
	| { at: "change" };
const ABOUT: View = { at: "about" };

const STEP_ICON: Record<StepKind, LucideIcon> = {
	prepared: PencilLineIcon,
	sent: SendIcon,
	answered: MailOpenIcon,
	interview: MessagesSquareIcon,
	offer: CheckIcon,
	refused: BanIcon,
	closed: BanIcon,
	withdrawn: Undo2Icon,
};

export function useApplication() {
	const [id, setId] = useState<string | null>(null);
	const [shown, setShown] = useState(false);
	const [view, setView] = useState<View>(ABOUT);
	const open = (next: string, at: View = ABOUT) => {
		setId(next);
		setView(at);
		setShown(true);
	};
	const show = (next: string) => {
		setId(next);
		setView(ABOUT);
	};
	return {
		open,
		sheet: (
			<ApplicationSheet
				id={id}
				open={shown}
				onOpenChange={setShown}
				view={view}
				setView={setView}
				show={show}
			/>
		),
	};
}

function ApplicationSheet({
	id,
	open,
	onOpenChange,
	view,
	setView,
	show,
}: {
	id: string | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	view: View;
	setView: (view: View) => void;
	show: (id: string) => void;
}) {
	// a write here or on another device reads the screen again, and this with it
	const version = useRouterState({
		select: (s) => s.matches[s.matches.length - 1]?.updatedAt,
	});
	const { value, error, retry } = useRead(
		id,
		(id) => getApplication({ data: { id } }),
		version,
	);
	const a = value?.application;
	const about = () => setView(ABOUT);
	const text =
		view.at === "text" ? a?.texts.find((t) => t.id === view.id) : null;
	const title = {
		about: a?.title ?? "",
		step: view.at === "step" ? DO[view.kind] : "",
		waiting: "They wait for you",
		text: text?.question
			? "An answer"
			: text
				? CHANNEL[text.channel]
				: "A text",
		write: "A new text",
		change: "Change the application",
	}[view.at];
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={title}
			description={a?.company}
			onBack={view.at === "about" ? undefined : about}
			backLabel="Back"
			bodyKey={`${id}-${view.at}`}
			wide
		>
			{!a || !value ? (
				error ? (
					<ReadError
						error={error}
						onRetry={retry}
						message="This application did not load. It comes back with a connection, or it was removed."
					/>
				) : (
					<SheetSkeleton />
				)
			) : view.at === "step" ? (
				<StepForm application={a} kind={view.kind} onDone={about} />
			) : view.at === "waiting" ? (
				<WaitingForm application={a} onDone={about} />
			) : view.at === "write" ? (
				<TextForm
					applicationId={a.id}
					onDone={(textId) => setView({ at: "text", id: textId })}
				/>
			) : view.at === "change" ? (
				<ApplicationForm application={a} onDone={about} />
			) : view.at === "text" ? (
				text ? (
					<TextView
						key={text.id}
						text={text}
						facts={value.facts}
						onSent={() => setView({ at: "step", kind: "sent" })}
						onRemoved={about}
					/>
				) : (
					<p className="text-body text-muted-foreground">
						This text is not here any more.
					</p>
				)
			) : (
				<About
					application={a}
					setView={setView}
					show={show}
					onRemoved={() => onOpenChange(false)}
				/>
			)}
		</ResponsiveSheet>
	);
}

/** What may happen next, the usual first. */
function nextSteps(a: ApplicationDetail): StepKind[] {
	const { sent, offered } = a.standing;
	if (!sent) return ["sent", "closed", "withdrawn"];
	return offered
		? ["interview", "refused", "withdrawn"]
		: ["answered", "interview", "offer", "refused", "closed", "withdrawn"];
}
/** The same steps, said as something that just happened. */
const DO: Record<StepKind, string> = {
	...STEP,
	sent: "I sent it",
	refused: "They refused",
	withdrawn: "I withdraw",
};

function About({
	application: a,
	setView,
	show,
	onRemoved,
}: {
	application: ApplicationDetail;
	setView: (view: View) => void;
	show: (id: string) => void;
	onRemoved: () => void;
}) {
	const { day, shortDay, pay, payInAYear, until } = useFormat();
	const { run, busy } = useWrite();
	const about: [string, React.ReactNode][] = [
		[
			"Pay",
			a.pay
				? [`${pay(a.pay)}${a.pay.per ? "" : " a year"}`, payInAYear(a.pay)]
						.filter(Boolean)
						.join(", ")
				: null,
		],
		["Where", a.place],
		["Found at", a.source],
	];
	const known = about.filter(([, value]) => value);
	return (
		<div className="flex flex-col gap-6">
			<div className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center gap-2">
					<StatePill standing={a.standing} />
					{a.standing.sent && a.standing.since ? (
						<span className="text-meta text-muted-foreground">
							since {day(a.standing.since)}
						</span>
					) : null}
				</div>
				{a.standing.sent ? null : (
					<QuietNotice company={a.company} quiet={a.quiet} />
				)}
				{a.offerClosedOn && a.standing.open ? (
					<Alert variant="caution">
						The company does not show this offer any more, seen{" "}
						{day(a.offerClosedOn)}. If you know that the job is gone, say it
						below.
					</Alert>
				) : null}
				{a.waitingFor ? (
					<Well className="flex flex-col gap-3 bg-primary-soft">
						<div className="flex flex-col gap-0.5">
							<span className="text-caption text-primary-strong">
								They wait for
							</span>
							<span className="font-medium text-body">{a.waitingFor}</span>
							{a.waitingUntil ? (
								<span className="text-meta text-muted-foreground">
									{until(a.waitingUntil)}
								</span>
							) : null}
						</div>
						<div className="flex gap-2">
							<Button
								size="sm"
								disabled={busy}
								onClick={() =>
									void run(() => setWaiting({ data: { id: a.id } }), {
										success: "Done",
										undo: (was) => setWaiting({ data: was }),
										undone: "It waits for you again",
									})
								}
							>
								It is done
							</Button>
							<Button
								size="sm"
								variant="outline"
								onClick={() => setView({ at: "waiting" })}
							>
								Change
							</Button>
						</div>
					</Well>
				) : null}
			</div>

			<Part title="What happened">
				{a.steps.length ? (
					<ol className="flex flex-col">
						{a.steps.map((s) => {
							const Icon = STEP_ICON[s.kind];
							return (
								<li key={s.id} className="flex items-start gap-3 py-2">
									<RowTile icon={Icon} />
									<div className="flex min-w-0 flex-1 flex-col">
										<span className="font-medium text-body">
											{STEP[s.kind]}
										</span>
										<span className="text-meta text-muted-foreground">
											{day(s.day)}
											{s.calledOff ? " · did not take place" : ""}
											{s.proof ? ` · ${s.proof}` : ""}
										</span>
										{s.note ? (
											<Words className="pt-0.5 text-meta">{s.note}</Words>
										) : null}
									</div>
									<Button
										size="sm"
										variant="ghost"
										className="text-muted-foreground"
										aria-label={`Remove: ${STEP[s.kind]}, ${day(s.day)}`}
										data-agent-confirm="Removes this step"
										disabled={busy}
										onClick={() =>
											void run(() => simply("removeStep", s.id), {
												success: "Step removed",
												undo: () => simply("restoreStep", s.id),
												undone: "Step back",
											})
										}
									>
										Remove
									</Button>
								</li>
							);
						})}
					</ol>
				) : (
					<p className="text-meta text-muted-foreground">
						Nothing yet. Say when you sent it.
					</p>
				)}
				<div className="flex flex-wrap gap-2 pt-1">
					{nextSteps(a).map((kind, i) => (
						<Button
							key={kind}
							size="sm"
							variant={i === 0 && !a.standing.sent ? "default" : "outline"}
							onClick={() => setView({ at: "step", kind })}
						>
							{DO[kind]}
						</Button>
					))}
					{a.waitingFor || !a.standing.sent ? null : (
						<Button
							size="sm"
							variant="outline"
							onClick={() => setView({ at: "waiting" })}
						>
							They wait for something
						</Button>
					)}
				</div>
			</Part>

			<Part
				title="Texts"
				action={
					<Button
						size="sm"
						variant="quiet"
						onClick={() => setView({ at: "write" })}
					>
						<PlusIcon data-icon="inline-start" />
						Write one
					</Button>
				}
			>
				{a.texts.length ? (
					<ul className="-mx-4 flex flex-col sm:-mx-5">
						{a.texts.map((t) => (
							<TextLine
								key={t.id}
								text={t}
								onOpen={() => setView({ at: "text", id: t.id })}
							/>
						))}
					</ul>
				) : (
					<p className="text-meta text-muted-foreground">None is kept here.</p>
				)}
				{a.standing.sent ? null : <Asked application={a} />}
			</Part>

			{known.length || a.note || a.url ? (
				<Part title="About it">
					{known.length ? (
						<dl className="flex flex-col gap-2">
							{known.map(([label, value]) => (
								<div
									key={label}
									className="flex items-baseline justify-between gap-4 text-body"
								>
									<dt className="shrink-0 text-muted-foreground">{label}</dt>
									<dd className="min-w-0 text-right">{value}</dd>
								</div>
							))}
						</dl>
					) : null}
					{a.note ? <Words>{a.note}</Words> : null}
					{a.url ? (
						<ButtonAnchor
							href={a.url}
							target="_blank"
							rel="noreferrer"
							variant="outline"
							size="sm"
							className="self-start"
						>
							Open the offer
							<ExternalLinkIcon data-icon="inline-end" />
						</ButtonAnchor>
					) : null}
				</Part>
			) : null}

			{a.offerText ? (
				<Disclosure label="The offer, as they wrote it">
					<Words>{a.offerText}</Words>
				</Disclosure>
			) : null}

			{a.others.length ? (
				<Part title={`Also at ${a.company}`}>
					<ul className="-mx-4 flex flex-col sm:-mx-5">
						{a.others.map((o) => (
							<OpenRow
								key={o.id}
								lead={<RowTile icon={BriefcaseBusinessIcon} />}
								title={o.title}
								detail={`${shortDay(o.day)} · ${stateOf(o.standing)}`}
								onOpen={() => show(o.id)}
							/>
						))}
					</ul>
				</Part>
			) : null}

			<div className="flex flex-wrap gap-2">
				<Button
					size="sm"
					variant="outline"
					onClick={() => setView({ at: "change" })}
				>
					Change the details
				</Button>
				<Button
					size="sm"
					variant="ghost"
					className="text-muted-foreground"
					data-agent-confirm="Removes this application"
					disabled={busy}
					onClick={() =>
						void run(() => simply("removeApplication", a.id), {
							success: "Application removed",
							undo: () => simply("restoreApplication", a.id),
							undone: "Application back",
						}).then((done) => done && onRemoved())
					}
				>
					Remove
				</Button>
			</div>
		</div>
	);
}

function TextLine({ text, onOpen }: { text: TextRow; onOpen: () => void }) {
	return (
		<OpenRow
			lead={<RowTile icon={FileTextIcon} />}
			title={text.question ?? CHANNEL[text.channel]}
			detail={`${text.status === "sent" ? "" : "Not sent · "}${text.final ?? text.draft}`}
			end={
				<span className="hidden sm:inline">
					<TextStatus text={text} />
				</span>
			}
			onOpen={onOpen}
		/>
	);
}

/** Asks the assistant on their computer to prepare it, or says that it was asked. */
function Asked({ application: a }: { application: ApplicationDetail }) {
	const { run, busy } = useWrite();
	const { asked } = a;
	if (!asked)
		return (
			<Button
				size="sm"
				variant="outline"
				className="self-start"
				disabled={busy}
				onClick={() =>
					void run(() => simply("askToPrepare", a.id), {
						success: "Asked. Nothing leaves without your yes.",
						undo: () => simply("withdrawAsk", a.id),
						undone: "Not asked any more",
					})
				}
			>
				Ask your assistant to prepare it
			</Button>
		);
	return (
		<div className="flex items-center justify-between gap-3 text-meta text-muted-foreground">
			<span className="min-w-0 text-pretty">
				{asked === "open"
					? "Your assistant is asked to prepare it. It comes back in Today, to be read."
					: "Your assistant is preparing it."}
			</span>
			{asked === "open" ? (
				<Button
					size="sm"
					variant="quiet"
					disabled={busy}
					onClick={() =>
						void run(() => simply("withdrawAsk", a.id), {
							success: "Not asked any more",
							undo: () => simply("askToPrepare", a.id),
							undone: "Asked again",
						})
					}
				>
					Take it back
				</Button>
			) : null}
		</div>
	);
}
