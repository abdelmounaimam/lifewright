// The two ways to feed the app by hand: a company whose offers the computer reads from then on, or one
// offer found somewhere else.

import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import {
	areaClass,
	fieldClass,
	FormField,
	HiddenSubmit,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import {
	ResponsiveSheet,
	SheetActions,
	SheetFoot,
	useUnsaved,
} from "@lifewright/ui/responsive-sheet";
import { TextareaBase } from "@lifewright/ui/textarea";
import { useId, useState } from "react";

import { linkOf } from "#/jobs/contract";
import { BOARD_NAMES, boardOf, nameFromLink } from "#/jobs/engine/boards";
import { addOffer, follow, putBack, simply } from "#/server/api.functions";

import {
	AlreadyNotice,
	PayFields,
	payOf,
	typedPay,
	QuietNotice,
	useBefore,
} from "../applications/application-form";

export function FollowSheet({
	open,
	name = "",
	onOpenChange,
}: {
	open: boolean;
	/** a company they follow already, whose link does not lead to a board that can be read */
	name?: string;
	onOpenChange: (open: boolean) => void;
}) {
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title={name ? `A new link for ${name}` : "Follow a company"}
			description="Your computer reads its job board from the next look on."
		>
			{open ? (
				<FollowForm of={name} onDone={() => onOpenChange(false)} />
			) : null}
		</ResponsiveSheet>
	);
}

function FollowForm({ of, onDone }: { of: string; onDone: () => void }) {
	const id = useId();
	const { run, busy } = useWrite();
	const { formRef, errors, check, clear } = useFieldErrors<"link" | "name">();
	const [link, setLink] = useState("");
	const [name, setName] = useState(of);
	useUnsaved(link.trim() !== "" || name !== of);
	const url = linkOf(link);
	const isLink = url !== "" && URL.canParse(url);
	const board = isLink ? boardOf(url) : null;
	const guess = isLink ? nameFromLink(url) : null;
	const save = async () => {
		if (
			!check({
				link: url !== "" && !isLink && "This is not a link.",
				name: !name.trim() && !guess && "Say its name.",
			})
		)
			return;
		const done = await run(() => follow({ data: { name, careersUrl: url } }), {
			success: (c) =>
				c.board
					? `${c.name} is followed`
					: `${c.name} is followed. Its board is not one the computer can read.`,
			undo: ({ id, was }) =>
				was ? putBack({ data: was }) : simply("unfollow", id),
			undone: "As it was before",
		});
		if (done) onDone();
	};
	return (
		<form
			ref={formRef}
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			<FormField
				htmlFor={`${id}-link`}
				label="The link of its careers page"
				error={errors.link}
				hint={
					!isLink
						? `Best is the link of one of its offers. Boards that can be read: ${BOARD_NAMES.join(", ")}.`
						: board
							? "The app knows this board: its offers will come."
							: "The app does not know this board. Open one of its offers and paste that link: it often leads to the real board."
				}
			>
				<InputBase
					id={`${id}-link`}
					data-autofocus
					inputMode="url"
					autoComplete="off"
					value={link}
					onChange={(e) => {
						setLink(e.target.value);
						clear("link");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-link`, errors.link)}
				/>
			</FormField>
			<FormField htmlFor={`${id}-name`} label="Its name" error={errors.name}>
				<InputBase
					id={`${id}-name`}
					value={name}
					placeholder={guess ?? ""}
					onChange={(e) => {
						setName(e.target.value);
						clear("name");
					}}
					className={fieldClass}
					{...invalidProps(`${id}-name`, errors.name)}
				/>
			</FormField>
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					primary={
						<Button size="lg" disabled={busy} onClick={() => void save()}>
							Follow
						</Button>
					}
				/>
			</SheetFoot>
		</form>
	);
}

export function AddOfferSheet({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="An offer you found"
			description="It waits here with the others until you decide."
		>
			{open ? <OfferForm onDone={() => onOpenChange(false)} /> : null}
		</ResponsiveSheet>
	);
}

const EMPTY = {
	company: "",
	title: "",
	url: "",
	place: "",
	...typedPay(),
	text: "",
};

function OfferForm({ onDone }: { onDone: () => void }) {
	const id = useId();
	const { currency } = useViewer();
	const { run, busy } = useWrite();
	const { formRef, errors, check, clear } = useFieldErrors<
		"company" | "title" | "url" | "pay"
	>();
	const [form, setForm] = useState(EMPTY);
	useUnsaved(JSON.stringify(form) !== JSON.stringify(EMPTY));
	const { already, quiet } = useBefore(form.company);
	const save = async () => {
		const pay = payOf(form, currency);
		const url = linkOf(form.url);
		if (
			!check({
				company: !form.company.trim() && "Say which company.",
				title: !form.title.trim() && "Say which job, as they call it.",
				url: url !== "" && !URL.canParse(url) && "This is not a link.",
				pay: "wrong" in pay && pay.wrong,
			}) ||
			"wrong" in pay
		)
			return;
		const { company, title, place, text } = form;
		const done = await run(
			() => addOffer({ data: { company, title, url, place, text, ...pay } }),
			{
				success: "It waits for your decision",
				undo: (o) => simply("removeOffer", o.id),
				undone: "Offer taken back",
			},
		);
		if (done) onDone();
	};
	const field = (key: "company" | "title" | "url" | "place", label: string) => {
		const error = key === "place" ? undefined : errors[key];
		return (
			<FormField htmlFor={`${id}-${key}`} label={label} error={error}>
				<InputBase
					id={`${id}-${key}`}
					value={form[key]}
					autoComplete="off"
					data-autofocus={key === "company" ? true : undefined}
					onChange={(e) => {
						setForm({ ...form, [key]: e.target.value });
						if (key !== "place") clear(key);
					}}
					className={fieldClass}
					{...invalidProps(`${id}-${key}`, error)}
				/>
			</FormField>
		);
	};
	return (
		<form
			ref={formRef}
			className="flex flex-col gap-4"
			onSubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			{field("company", "Company")}
			<QuietNotice company={form.company.trim()} quiet={quiet} />
			<AlreadyNotice already={already} />
			{field("title", "Job")}
			{field("url", "Its link")}
			{field("place", "Where")}
			<PayFields
				id={id}
				typed={form}
				currency={currency}
				error={errors.pay}
				onChange={(pay) => {
					setForm({ ...form, ...pay });
					clear("pay");
				}}
			/>
			<FormField
				htmlFor={`${id}-text`}
				label="What they wrote"
				hint="Paste it: a page of an offer closes one day, the texts are written from it, and the pay is read in it when you typed none."
			>
				<TextareaBase
					id={`${id}-text`}
					value={form.text}
					onChange={(e) => setForm({ ...form, text: e.target.value })}
					className={areaClass}
				/>
			</FormField>
			<HiddenSubmit />
			<SheetFoot>
				<SheetActions
					primary={
						<Button size="lg" disabled={busy} onClick={() => void save()}>
							Add
						</Button>
					}
				/>
			</SheetFoot>
		</form>
	);
}
