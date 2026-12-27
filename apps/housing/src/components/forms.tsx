// The small forms that open in place, inside the sheet they belong to.

import { Button } from "@lifewright/ui/button";
import { HiddenSubmit } from "@lifewright/ui/form";
import {
	SheetActions,
	SheetFoot,
	useUnsaved,
} from "@lifewright/ui/responsive-sheet";
import { Well } from "@lifewright/ui/well";

import type {
	ContactPatch,
	ContactRow,
	Means,
	NewContact,
	NewStep,
	NewVisit,
	VisitPatch,
	VisitRow,
	Way,
} from "#/housing/contract";
import { toCome } from "#/housing/engine/today";

import { useActions } from "./actions";
import { Pasted } from "./bits";
import { type FieldSpec, Fields, useFields } from "./fields";
import { CHANNELS, MEANS, options, VERDICTS } from "./words";

/** The form that is open in place of what a sheet shows. */
export type OpenForm = { key: string; title: string; form: React.ReactNode };

/** A form that takes the place of what a sheet shows: its button is at the foot of the sheet. */
export function OneForm({
	specs,
	had,
	label,
	busy,
	save,
	done,
	secondary,
	note,
	above,
	asIs = false,
}: {
	specs: readonly FieldSpec[];
	had?: Readonly<Record<string, unknown>>;
	label: string;
	busy: boolean;
	/** gives something back once it is saved, for `done` */
	save: (typed: Record<string, unknown>) => Promise<unknown>;
	done?: () => void;
	secondary?: React.ReactNode;
	/** a line under the fields */
	note?: React.ReactNode;
	/** the words of someone else that the fields are filled from */
	above?: string | null;
	/** may be saved without a change */
	asIs?: boolean;
}) {
	const form = useFields(specs, had);
	useUnsaved(form.dirty);
	const off = busy || (!asIs && !form.dirty);
	const send = async () => {
		const typed = off ? null : form.read();
		if (typed && (await save(typed))) done?.();
	};
	return (
		<form
			noValidate
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				void send();
			}}
		>
			{above ? (
				<Well>
					<Pasted>{above}</Pasted>
				</Well>
			) : null}
			<Fields form={form} />
			{note ? (
				<p className="text-pretty text-meta text-muted-foreground">{note}</p>
			) : null}
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					secondary={secondary}
					primary={
						<Button size="lg" disabled={off} onClick={() => void send()}>
							{label}
						</Button>
					}
				/>
			</SheetFoot>
		</form>
	);
}

const REASON: readonly FieldSpec[] = [
	{
		key: "reason",
		label: "Why not?",
		kind: "text",
		placeholder: "Too dark, too far",
		focus: true,
		hint: "Helps you see what you keep refusing",
	},
];
export function RefuseForm({
	home,
	done,
}: {
	home: { id: string; visits: readonly VisitRow[] };
	done: () => void;
}) {
	const { decide, busy } = useActions();
	return (
		<OneForm
			specs={REASON}
			note={
				home.visits.some(toCome)
					? "A visit of this home is still to come. Refusing the home does not call it off."
					: undefined
			}
			label="Refuse"
			busy={busy}
			done={done}
			asIs
			save={({ reason }) =>
				decide(home, {
					decision: "refused",
					reason: (reason as string | undefined) ?? null,
				})
			}
		/>
	);
}

const WAY: readonly FieldSpec[] = [
	{
		key: "minutes",
		label: "Minutes",
		kind: "number",
		required: true,
		focus: true,
	},
	{ key: "means", label: "How", kind: "choice", options: options(MEANS) },
];
/** A travel time, only ever typed: `to` null is where they go every day. */
export function WayForm({
	from,
	to,
	way,
	done,
}: {
	from: string;
	to: string | null;
	way: Way | null;
	done: () => void;
}) {
	const { setWay, busy } = useActions();
	return (
		<OneForm
			specs={WAY}
			had={way ?? undefined}
			label="Save"
			busy={busy}
			done={done}
			note="The app never works out a travel time. Look it up, or ask your assistant to."
			secondary={
				way ? (
					<Button
						size="lg"
						variant="quiet"
						disabled={busy}
						onClick={async () => {
							if (await setWay(from, to, null)) done();
						}}
					>
						Remove
					</Button>
				) : undefined
			}
			save={({ minutes, means }) =>
				setWay(from, to, {
					minutes: Math.round(Number(minutes ?? way?.minutes)),
					means: (means as Means | undefined) ?? way?.means ?? "walk",
				})
			}
		/>
	);
}

const CONTACT: readonly FieldSpec[] = [
	{
		key: "name",
		label: "Who",
		kind: "text",
		placeholder: "A person or an agency",
	},
	{ key: "channel", label: "How", kind: "choice", options: options(CHANNELS) },
	{ key: "phone", label: "Phone", kind: "phone", half: true },
	{ key: "email", label: "Mail", kind: "email", half: true },
	{ key: "message", label: "Message", kind: "long", hint: "The exact words" },
];
export function NewContactForm({
	home,
	today,
	done,
}: {
	/** `twin`: they may have written for this home under another name */
	home: { id: string; again: boolean; twin: string | null };
	today: string;
	done: () => void;
}) {
	const { addContact, busy } = useActions();
	const specs: readonly FieldSpec[] = [
		{
			key: "writtenOn",
			label: "Sent on",
			kind: "day",
			hint: "Leave it empty if it has not left yet",
		},
		...CONTACT,
	];
	return (
		<OneForm
			specs={specs}
			had={{ writtenOn: today }}
			label="Write it down"
			busy={busy}
			done={done}
			asIs
			note={home.twin}
			save={({ writtenOn = today, ...typed }) =>
				addContact({
					home: home.id,
					again: home.again,
					// emptied: it is prepared, it did not leave
					writtenOn: writtenOn ?? undefined,
					...typed,
				} as NewContact)
			}
		/>
	);
}
export function EditContactForm({
	contact,
	done,
}: {
	contact: ContactRow;
	done: () => void;
}) {
	const { updateContact, busy } = useActions();
	return (
		<OneForm
			specs={CONTACT}
			had={contact}
			label="Save"
			busy={busy}
			done={done}
			save={(typed) => updateContact(contact.id, typed as ContactPatch)}
		/>
	);
}

const DAY: FieldSpec = {
	key: "day",
	label: "Day",
	kind: "day",
	half: true,
	required: true,
};
const STEP: readonly FieldSpec[] = [
	DAY,
	{ key: "note", label: "In a few words", kind: "text" },
];
/** What was said is pasted more often than it is typed. */
const SAID: readonly FieldSpec[] = [
	DAY,
	{
		key: "note",
		label: "What was said",
		kind: "long",
		hint: "Paste the whole message, or write a few words",
		focus: true,
	},
];
export function NewStepForm({
	contact,
	kind,
	today,
	done,
}: {
	contact: string;
	kind: NewStep["kind"];
	today: string;
	done: () => void;
}) {
	const { addStep, busy } = useActions();
	return (
		<OneForm
			specs={kind === "answered" || kind === "replied" ? SAID : STEP}
			had={{ day: today }}
			label="Write it down"
			busy={busy}
			done={done}
			asIs
			save={({ day, note }) =>
				addStep({
					contact,
					kind,
					day: (day as string | undefined) ?? today,
					note: (note as string | null | undefined) ?? undefined,
				})
			}
		/>
	);
}

const WHEN: readonly FieldSpec[] = [
	{ key: "day", label: "Day", kind: "day", half: true, neededBy: ["time"] },
	{ key: "time", label: "Hour", kind: "time", half: true },
];
const WHERE: readonly FieldSpec[] = [
	{
		key: "address",
		label: "Address",
		kind: "text",
		hint: "As it was given to you",
	},
	{ key: "who", label: "Who you meet", kind: "text", half: true },
	{ key: "phone", label: "Phone", kind: "phone", half: true },
	{
		key: "note",
		label: "Note",
		kind: "text",
		placeholder: "Door code, which bell",
	},
];
const VISIT = [...WHEN, ...WHERE];
const OFFERED = { key: "status", is: "offered" } as const;
const NEW_VISIT: readonly FieldSpec[] = [
	{
		key: "status",
		label: "Is it agreed?",
		kind: "choice",
		options: [
			{ value: "offered", label: "They offer it" },
			{ value: "accepted", label: "It is agreed" },
		],
	},
	{
		key: "day",
		label: "Day",
		kind: "day",
		half: true,
		neededBy: ["time", "otherDay"],
	},
	{
		key: "time",
		label: "Hour",
		kind: "time",
		half: true,
		neededBy: ["otherDay"],
	},
	// "Thursday at 18:30 or Saturday at 10:00"
	{
		key: "otherDay",
		label: "Or another day",
		kind: "day",
		half: true,
		neededBy: ["otherTime"],
		only: OFFERED,
	},
	{
		key: "otherTime",
		label: "And its hour",
		kind: "time",
		half: true,
		neededBy: ["otherDay"],
		only: OFFERED,
	},
	...WHERE,
];
export function NewVisitForm({
	home,
	from,
	answer,
	done,
}: {
	home: string;
	/** who offers it, when it comes from their answer */
	from?: { who: string | null; phone: string | null };
	/** what they answered, to copy the day and the hour from */
	answer?: string | null;
	done: () => void;
}) {
	const { addVisit, busy } = useActions();
	return (
		<OneForm
			specs={NEW_VISIT}
			above={answer}
			had={from}
			label="Add the visit"
			busy={busy}
			done={done}
			asIs
			save={({ day, time, otherDay, otherTime, ...typed }) =>
				addVisit({
					home,
					...from,
					...typed,
					...(otherDay
						? {
								slots: [
									{ day, time },
									{ day: otherDay, time: otherTime },
								],
							}
						: { day, time }),
				} as NewVisit)
			}
		/>
	);
}
export function EditVisitForm({
	visit,
	done,
}: {
	visit: VisitRow;
	done: () => void;
}) {
	const { updateVisit, busy } = useActions();
	const had = {
		...visit,
		// the address of the home is not the one given for this visit
		address: visit.addressBy ? visit.address : null,
	};
	return (
		<OneForm
			specs={VISIT}
			had={had}
			label="Save"
			busy={busy}
			done={done}
			save={(typed) => updateVisit(visit.id, typed as VisitPatch)}
		/>
	);
}

const AFTER: readonly FieldSpec[] = [
	{
		key: "liked",
		label: "What you liked",
		kind: "list",
		placeholder: "light, quiet street",
		focus: true,
	},
	{
		key: "disliked",
		label: "What you did not",
		kind: "list",
		placeholder: "noise, stairs",
	},
	{
		key: "verdict",
		label: "Would you live there?",
		kind: "choice",
		options: [
			{ value: "", label: "Not yet" },
			...(["yes", "maybe", "no"] as const).map((v) => ({
				value: v,
				label: VERDICTS[v].label,
			})),
		],
	},
];
export function AfterVisitForm({
	visit,
	today,
	done,
}: {
	visit: VisitRow;
	today: string;
	done: () => void;
}) {
	const { updateVisit, busy } = useActions();
	return (
		<OneForm
			specs={AFTER}
			had={visit}
			label="Save"
			busy={busy}
			done={done}
			asIs={visit.status !== "done"}
			save={(typed) =>
				updateVisit(visit.id, {
					...(typed as VisitPatch),
					...(visit.status !== "done" && {
						status: "done" as const,
						day: visit.day ?? today,
					}),
				})
			}
		/>
	);
}

const MOVE: readonly FieldSpec[] = [
	{ key: "day", label: "Day", kind: "day", half: true },
	{ key: "time", label: "Hour", kind: "time", half: true },
	{
		key: "note",
		label: "Or in words",
		kind: "text",
		placeholder: "Any evening after 18:00",
	},
];
export function MoveVisitForm({
	visit,
	done,
}: {
	visit: VisitRow;
	done: () => void;
}) {
	const { askVisit, busy } = useActions();
	return (
		<OneForm
			specs={MOVE}
			label="Ask for this time"
			busy={busy}
			done={done}
			note="Nothing leaves now. Your assistant shows you the exact answer and waits for your yes."
			save={(typed) => askVisit({ visit: visit.id, want: "move", ...typed })}
		/>
	);
}

const MESSAGE: readonly FieldSpec[] = [
	{
		key: "note",
		label: "Something to say in it?",
		kind: "long",
		placeholder: "I can visit any evening",
		focus: true,
	},
];
export function AskMessageForm({
	home,
	done,
}: {
	home: { id: string; twin: string | null };
	done: () => void;
}) {
	const { askMessage, busy } = useActions();
	return (
		<OneForm
			specs={MESSAGE}
			label="Prepare the message"
			busy={busy}
			done={done}
			asIs
			note={[
				home.twin,
				"Nothing leaves now. Your assistant shows you the exact text and waits for your yes.",
			]
				.filter(Boolean)
				.join(" ")}
			save={({ note }) =>
				askMessage(home.id, (note as string | undefined) ?? null)
			}
		/>
	);
}
