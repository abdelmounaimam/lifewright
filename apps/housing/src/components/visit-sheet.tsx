// One visit: when, where and with whom; what clashes; what to answer; and what they thought of it.

import { dayIn } from "@lifewright/app/dates";
import { useViewer } from "@lifewright/app/screen";
import { Alert } from "@lifewright/ui/alert";
import { Button, ButtonBase } from "@lifewright/ui/button";
import { Anchor, ButtonLink } from "@lifewright/ui/link";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { StatusPill } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { Line, Part, Well } from "@lifewright/ui/well";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import type { Clash, Slot, VisitRow } from "#/housing/contract";
import { notLeft, readWish } from "#/housing/engine/asked";
import { clashText } from "#/housing/engine/today";
import { duration } from "#/housing/text";

import { useActions } from "./actions";
import { NotSaid, useTexts } from "./bits";
import {
	AfterVisitForm,
	EditVisitForm,
	MoveVisitForm,
	type OpenForm,
	WayForm,
} from "./forms";
import { visitState } from "./words";

const WANTED = {
	accept_visit: "You accept it",
	move_visit: "You ask for another time",
	decline_visit: "You decline it",
	read_link: "",
	write_message: "",
} as const;

export function VisitSheet({
	visit: v,
	open,
	onClose,
}: {
	visit: VisitRow;
	open: boolean;
	onClose: () => void;
}) {
	const t = useTexts();
	const actions = useActions();
	const today = dayIn(useViewer().timeZone);
	const [view, setView] = useState<OpenForm | null>(null);
	const [slot, setSlot] = useState<Slot | null>(null);
	const back = () => setView(null);

	const live = !v.past && (v.status === "offered" || v.status === "accepted");
	const waiting = notLeft(v.asked);
	const left = v.slots.filter((s) => !s.past);
	// the time they would take: chosen among several, or the only one
	const taken: Slot | null =
		slot ??
		(v.day && v.time
			? { day: v.day, time: v.time }
			: left.length === 1
				? left[0]
				: null);
	const after = () =>
		setView({
			key: "after",
			title: "How was it?",
			form: <AfterVisitForm visit={v} today={today} done={back} />,
		});
	const move = () =>
		setView({
			key: "move",
			title: "Another time",
			form: <MoveVisitForm visit={v} done={back} />,
		});

	const footer =
		waiting && live ? undefined : live ? (
			v.status === "offered" ? (
				<SheetActions
					secondary={
						<Button
							size="lg"
							variant="outline"
							className="px-5"
							disabled={actions.busy}
							onClick={() =>
								void actions.askVisit({ visit: v.id, want: "decline" })
							}
						>
							Decline
						</Button>
					}
					primary={
						<Button
							size="lg"
							disabled={actions.busy || !taken}
							onClick={() =>
								taken &&
								void actions.askVisit({ visit: v.id, want: "accept", ...taken })
							}
						>
							{taken
								? `Accept ${t.day(taken.day)}, ${t.time(taken.time)}`
								: left.length
									? "Choose a time"
									: "No time to accept yet"}
						</Button>
					}
				/>
			) : (
				<SheetActions
					secondary={
						<Button
							size="lg"
							variant="outline"
							className="px-5"
							disabled={actions.busy}
							onClick={() =>
								void actions.askVisit({ visit: v.id, want: "decline" })
							}
						>
							Cancel it
						</Button>
					}
					primary={
						<Button size="lg" onClick={move}>
							Ask for another time
						</Button>
					}
				/>
			)
		) : v.status === "accepted" || v.status === "done" ? (
			<SheetActions
				primary={
					<Button size="lg" onClick={after}>
						{v.status === "done" ? "Change what you thought" : "Say how it was"}
					</Button>
				}
			/>
		) : undefined;

	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={(o) => {
				if (o) return;
				back();
				onClose();
			}}
			title={view?.title ?? v.homeName}
			onBack={view ? back : undefined}
			backLabel="Visit"
			bodyKey={view?.key ?? "content"}
			footer={footer}
		>
			{view ? (
				view.form
			) : (
				<div className="flex flex-col gap-6">
					<div className="flex flex-col items-start gap-2">
						<StatusPill status={visitState(v).status}>
							{visitState(v).label}
						</StatusPill>
						{v.day ? (
							<p className="font-semibold text-title">
								{t.dayLong(v.day)}
								{v.time ? `, ${t.time(v.time)}` : ""}
							</p>
						) : null}
						<ButtonLink
							to="/homes"
							search={{ home: v.homeId }}
							variant="link"
							className="h-auto! p-0! text-body"
						>
							See the home
						</ButtonLink>
					</div>
					{v.warning ? <Alert variant="negative">{v.warning}</Alert> : null}

					{waiting ? (
						<Well className="flex flex-col gap-2">
							<p className="text-pretty text-body">
								<span className="font-medium">
									{waiting.kind === "decline_visit" && v.status === "accepted"
										? "You cancel it"
										: WANTED[waiting.kind]}
								</span>
								{waiting.note ? `: ${requested(waiting.note, t)}` : ""}.{" "}
								{waiting.status === "open"
									? "Nothing left yet: your assistant shows you the exact answer first."
									: "Your assistant took it, and did not say yet that it left. If it stopped, take it back and answer again."}
							</p>
							<Button
								variant="outline"
								className="self-start"
								disabled={actions.busy}
								onClick={() => void actions.withdraw(waiting.id)}
							>
								Take it back
							</Button>
						</Well>
					) : live && v.asked?.result ? (
						<Well>
							<p className="font-medium text-meta text-muted-foreground">
								Your assistant wrote
							</p>
							<p className="text-pretty break-words text-body">
								{v.asked.result}
							</p>
						</Well>
					) : null}

					{v.status === "offered" && !v.day && v.slots.length ? (
						<Part title="Times offered">
							<div
								role="group"
								aria-label="Times offered"
								className="flex flex-col gap-2"
							>
								{v.slots.map((s) => {
									const on = taken?.day === s.day && taken.time === s.time;
									return (
										<ButtonBase
											key={`${s.day}-${s.time}`}
											type="button"
											aria-pressed={on}
											disabled={s.past}
											onClick={() => setSlot({ day: s.day, time: s.time })}
											className={cn(
												"pressable flex min-h-13 items-center gap-3 rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
												on ? "bg-primary-soft" : "bg-muted/60 hover:bg-muted",
												s.past && "pointer-events-none text-muted-foreground",
											)}
										>
											<span className="flex min-w-0 flex-1 flex-col gap-0.5">
												<span className="font-medium text-body">
													{t.dayLong(s.day)}, {t.time(s.time)}
												</span>
												{s.past ? (
													<span className="text-meta text-muted-foreground">
														This time has passed
													</span>
												) : null}
												{/* the only one: it is said under the times, with the way */}
												{s.clashes[0] && left.length > 1 ? (
													<ClashLine clash={s.clashes[0]} />
												) : null}
											</span>
											{on ? (
												<CheckIcon
													className="size-4 shrink-0 text-primary"
													aria-hidden="true"
													strokeWidth={2.5}
												/>
											) : null}
										</ButtonBase>
									);
								})}
							</div>
						</Part>
					) : null}

					{v.clashes.map((c) => (
						<Well
							key={`${c.visitId}-${c.at.day}-${c.at.time}-${c.time}`}
							className="flex flex-col items-start gap-1.5"
						>
							<ClashLine clash={c} />
							<p className="text-body">The other one: {c.homeName}</p>
							{c.kind === "overlap" ? null : (
								<Button
									variant="outline"
									onClick={() =>
										setView({
											key: "way",
											title: "Travel time",
											form: (
												<WayForm
													from={v.homeId}
													to={c.homeId}
													way={c.way}
													done={back}
												/>
											),
										})
									}
								>
									{c.way ? "Change the travel time" : "Add the travel time"}
								</Button>
							)}
						</Well>
					))}

					<Part
						title="Where and who"
						action={
							<Button
								variant="quiet"
								size="sm"
								className="-mr-2.5"
								onClick={() =>
									setView({
										key: "edit",
										title: "Edit this visit",
										form: <EditVisitForm visit={v} done={back} />,
									})
								}
							>
								Edit
							</Button>
						}
					>
						<div>
							<p className="break-words text-body">
								{v.address ?? "The address was not given yet."}
							</p>
							{v.address && !v.addressBy ? (
								<p className="text-meta text-muted-foreground">
									The address of{" "}
									{v.addressSite
										? `the advert on ${v.addressSite}`
										: "the home"}
									. Nobody gave one for the visit.
								</p>
							) : null}
							{v.otherAddress ? (
								<p className="text-caution text-meta">
									The home also has another one: {v.otherAddress}. Ask which one
									it is.
								</p>
							) : null}
						</div>
						<dl>
							<Line label="Who">{v.who ?? <NotSaid />}</Line>
							<Line label="Phone">
								{v.phone ? (
									<Anchor
										href={`tel:${v.phone.replace(/[^+\d]/g, "")}`}
										className="rounded-sm text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-primary-strong"
									>
										{v.phone}
									</Anchor>
								) : (
									<NotSaid />
								)}
							</Line>
							{v.minutes ? (
								<Line label="It takes">{duration(v.minutes)}</Line>
							) : null}
						</dl>
						{v.note ? (
							<p className="break-words text-body text-muted-foreground">
								{v.note}
							</p>
						) : null}
					</Part>

					{v.status === "done" && (v.liked.length || v.disliked.length) ? (
						<div className="grid gap-3 sm:grid-cols-2">
							<Said title="You liked" words={v.liked} />
							<Said title="You did not" words={v.disliked} />
						</div>
					) : null}

					<div className="flex flex-col items-start gap-1">
						{live && !waiting && v.status === "offered" ? (
							<>
								<Quiet onClick={move}>Ask for another time</Quiet>
								<Quiet
									disabled={actions.busy || !taken}
									onClick={() =>
										taken &&
										void actions.updateVisit(
											v.id,
											{ ...taken, status: "accepted" },
											"Accepted",
										)
									}
								>
									I said yes to them myself
								</Quiet>
							</>
						) : null}
						{live && !waiting ? (
							<Quiet
								disabled={actions.busy}
								onClick={() =>
									void actions.updateVisit(
										v.id,
										{
											status: v.status === "offered" ? "declined" : "cancelled",
										},
										v.status === "offered" ? "Declined" : "Cancelled",
									)
								}
							>
								{v.status === "offered"
									? "I said no to them myself"
									: "It is cancelled"}
							</Quiet>
						) : null}
						{live && v.status === "accepted" && v.day === today ? (
							<Quiet onClick={after}>I saw it, say how it was</Quiet>
						) : null}
						<Quiet
							disabled={actions.busy}
							onClick={async () => {
								if (await actions.removeVisit(v.id)) onClose();
							}}
						>
							Remove this visit
						</Quiet>
					</div>
				</div>
			)}
		</ResponsiveSheet>
	);
}

const Quiet = (props: {
	children: React.ReactNode;
	onClick: () => void;
	disabled?: boolean;
}) => <Button variant="quiet" size="sm" className="-ml-2.5" {...props} />;

function ClashLine({ clash }: { clash: Clash }) {
	const t = useTexts();
	return (
		<span
			className={cn(
				"flex gap-1.5 text-pretty text-meta",
				clash.kind === "check" ? "text-caution" : "text-negative",
			)}
		>
			<TriangleAlertIcon
				className="mt-0.5 size-3.5 shrink-0"
				aria-hidden="true"
			/>
			{clashText(clash, t)}
		</span>
	);
}

export const Said = ({ title, words }: { title: string; words: string[] }) => (
	<Well>
		<p className="font-medium text-meta text-muted-foreground">{title}</p>
		<p className="text-pretty text-body">
			{words.join(", ") || "Nothing said"}
		</p>
	</Well>
);

/** What they asked, with its day and its hour as they read them. */
const requested = (note: string, t: ReturnType<typeof useTexts>) => {
	const { at, words } = readWish(note);
	return [at && `${t.dayLong(at.day)} at ${t.time(at.time)}`, words]
		.filter(Boolean)
		.join(". ");
};
