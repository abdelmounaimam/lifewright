// One offer to decide: what it is, why the judge kept it, what the company wrote, and three answers. A no
// says why in one tap: the reasons are what the search learns from.

import { useRead, useWrite } from "@lifewright/app/screen";
import { ReadError } from "@lifewright/app/screen";
import { Alert } from "@lifewright/ui/alert";
import { Button } from "@lifewright/ui/button";
import { fieldClass, FormField } from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { ButtonAnchor } from "@lifewright/ui/link";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { SheetSkeleton } from "@lifewright/ui/sheet-skeleton";
import { BookmarkIcon, ExternalLinkIcon, SendIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import type { Offer, OfferWithText } from "#/jobs/contract";
import { REASONS, REMOTE } from "#/jobs/words";
import { useFormat } from "#/lib/use-format";
import { decide, getOffer, simply } from "#/server/api.functions";

import {
	AlreadyNotice,
	QuietNotice,
	QuietQuestion,
} from "../applications/application-form";
import { Words } from "../bits";
import { Suggestions } from "../form";

/** "Eastmere · Partly from home · £52,000 to £60,000 · 24 Dec" */
export function useOfferLine() {
	const { pay, shortDay } = useFormat();
	return (o: Offer) =>
		[
			o.closedOn ? "Taken down" : null,
			o.place,
			o.remote &&
			!(o.place && REMOTE[o.remote].toLowerCase() === o.place.toLowerCase())
				? REMOTE[o.remote]
				: null,
			o.pay ? pay(o.pay) : "Pay not read",
			o.postedOn ? `Posted ${shortDay(o.postedOn)}` : null,
		]
			.filter(Boolean)
			.join(" · ");
}

/** The three answers, each with its way back. */
export function useDecide(onDone?: () => void) {
	const { run, busy } = useWrite();
	const undo = (id: string) => () => simply("undecide", id);
	const say = async (
		o: Offer,
		decision: "apply" | "keep" | "later" | "refuse",
		success: string,
		more: { why?: string; again?: boolean; quietToo?: boolean } = {},
	) => {
		const done = await run(
			() => decide({ data: { id: o.id, decision, ...more } }),
			{ success, undo: undo(o.id), undone: "It is to decide again" },
		);
		if (done) onDone?.();
		return done !== undefined;
	};
	return { say, busy };
}

/** What an offer is, whole, wherever it is shown. */
export function OfferBody({
	offer: o,
	clamp = false,
	children,
}: {
	offer: OfferWithText;
	/** between why it is here and what the company wrote */
	children?: React.ReactNode;
	/** the words of the company in a few lines, the rest one tap away */
	clamp?: boolean;
}) {
	const { day, pay, payInAYear } = useFormat();
	const inAYear = o.pay && payInAYear(o.pay);
	const [all, setAll] = useState(false);
	return (
		<div className="flex flex-col gap-4">
			{o.closedOn ? (
				<Alert variant="caution">
					The company did not show this offer any more on {day(o.closedOn)}.
					Open it before you write to them.
				</Alert>
			) : null}
			<QuietNotice company={o.company} quiet={o.quiet} />
			<AlreadyNotice already={o.already} />
			{o.why ? (
				<div className="flex flex-col gap-0.5 rounded-xl bg-muted/60 p-3">
					<span className="text-caption text-muted-foreground">
						Why it is here
					</span>
					<span className="text-pretty text-body">{o.why}</span>
				</div>
			) : null}
			{children}
			{o.pay && inAYear ? (
				<p className="text-meta text-muted-foreground">
					{pay(o.pay)}: {inAYear}.
				</p>
			) : null}
			{o.text ? (
				<div className="flex flex-col items-start gap-2">
					{clamp && !all ? (
						<p className="line-clamp-5 whitespace-pre-line text-body leading-relaxed">
							{o.text.replaceAll(/\s*\n\s*/g, "\n")}
						</p>
					) : (
						<Words>{o.text}</Words>
					)}
					{clamp ? (
						<Button
							variant="quiet"
							size="sm"
							className="-ml-2.5 pointer-coarse:-ml-3.5"
							aria-expanded={all}
							onClick={() => setAll(!all)}
						>
							{all ? "Show less" : "Read it all"}
						</Button>
					) : null}
				</div>
			) : null}
			{o.url ? (
				<ButtonAnchor
					href={o.url}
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
		</div>
	);
}

export function Answers({
	offer: o,
	reasons,
	onDone,
}: {
	offer: OfferWithText;
	reasons: readonly string[];
	onDone?: () => void;
}) {
	const { say, busy } = useDecide(onDone);
	const [refusing, setRefusing] = useState(false);
	const [asking, setAsking] = useState(false);
	const again = o.already.length > 0;
	const apply = (quietToo: boolean) =>
		void say(
			o,
			"apply",
			"In your applications. Your assistant is asked to prepare it.",
			{ again, quietToo },
		);
	return (
		<>
			<div className="grid auto-cols-fr grid-flow-col gap-2 sm:flex">
				<Button
					size="lg"
					disabled={busy}
					className="sm:px-4!"
					aria-haspopup={o.quiet ? "dialog" : undefined}
					onClick={() => (o.quiet ? setAsking(true) : apply(false))}
				>
					<SendIcon data-icon="inline-start" />
					{again ? "Apply again" : "Apply"}
				</Button>
				{o.status === "kept" ? null : (
					<Button
						size="lg"
						variant="secondary"
						disabled={busy}
						className="sm:px-4!"
						onClick={() => void say(o, "keep", "Kept for later")}
					>
						<BookmarkIcon data-icon="inline-start" />
						Keep
					</Button>
				)}
				<Button
					size="lg"
					variant="secondary"
					disabled={busy}
					className="sm:px-4!"
					aria-haspopup="dialog"
					onClick={() => setRefusing(true)}
				>
					<XIcon data-icon="inline-start" />
					No
				</Button>
			</div>
			{o.quiet ? (
				<QuietQuestion
					company={o.company}
					quiet={o.quiet}
					open={asking}
					onOpenChange={setAsking}
					action="Apply all the same"
					onYes={() => apply(true)}
				/>
			) : null}
			<WhyNot
				open={refusing}
				onOpenChange={setRefusing}
				company={o.company}
				reasons={reasons}
				busy={busy}
				onSay={async (why) => {
					if (
						await say(o, "refuse", `Not this one: ${why.toLowerCase()}`, {
							why,
						})
					)
						setRefusing(false);
				}}
			/>
		</>
	);
}

function WhyNot({
	open,
	onOpenChange,
	company,
	reasons,
	busy,
	onSay,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	company: string;
	reasons: readonly string[];
	busy: boolean;
	onSay: (why: string) => void;
}) {
	const id = useId();
	const [why, setWhy] = useState("");
	// their own first, then the usual ones
	const words = [...new Set([...reasons.slice(0, 5), ...REASONS])];
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Why not?"
			description={company}
			footer={
				<SheetActions
					primary={
						<Button
							size="lg"
							disabled={busy || !why.trim()}
							onClick={() => onSay(why.trim())}
						>
							Not this one
						</Button>
					}
				/>
			}
		>
			<form
				className="flex flex-col gap-4"
				onSubmit={(e) => {
					e.preventDefault();
					if (why.trim() && !busy) onSay(why.trim());
				}}
			>
				<Suggestions
					label="Reasons"
					words={words}
					value=""
					onPick={(w) => {
						if (!busy) onSay(w);
					}}
				/>
				<FormField htmlFor={`${id}-why`} label="Or in your words">
					<InputBase
						id={`${id}-why`}
						value={why}
						maxLength={120}
						onChange={(e) => setWhy(e.target.value)}
						className={fieldClass}
					/>
				</FormField>
			</form>
		</ResponsiveSheet>
	);
}

/** An offer that was kept, in its sheet. */
export function OfferSheet({
	id,
	open,
	onOpenChange,
	reasons,
	version,
}: {
	id: string | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	reasons: readonly string[];
	version: unknown;
}) {
	const line = useOfferLine();
	const {
		value: o,
		error,
		retry,
	} = useRead(id, (id) => getOffer({ data: { id } }), version);
	const close = () => onOpenChange(false);
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={o?.title ?? ""}
			description={o?.company}
			wide
			footer={
				o ? <Answers offer={o} reasons={reasons} onDone={close} /> : undefined
			}
		>
			{o ? (
				<div className="flex flex-col gap-4">
					<p className="text-meta text-muted-foreground">{line(o)}</p>
					<OfferBody offer={o} />
				</div>
			) : error ? (
				<ReadError error={error} onRetry={retry} />
			) : (
				<SheetSkeleton />
			)}
		</ResponsiveSheet>
	);
}
