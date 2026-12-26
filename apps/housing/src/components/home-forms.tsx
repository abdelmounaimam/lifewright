// The sheets where a home is added or completed. A link is enough: the assistant reads it later.

import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { Segmented } from "@lifewright/ui/segmented";
import { useState } from "react";

import type { FactsPatch, HomeDetail, NewHome } from "#/housing/contract";

import { useActions } from "./actions";
import type { FieldSpec } from "./fields";
import { OneForm } from "./forms";

const MAIN: readonly FieldSpec[] = [
	{
		key: "title",
		label: "Name",
		kind: "text",
		placeholder: "Two rooms by the park",
	},
	{ key: "place", label: "Town or district", kind: "text", half: true },
	{ key: "surface", label: "Surface", kind: "area", half: true },
	{
		key: "rent",
		label: "Rent a month",
		kind: "amount",
		half: true,
		hint: "Without charges",
	},
	{ key: "charges", label: "Charges a month", kind: "amount", half: true },
	{ key: "rentAll", label: "Or both together", kind: "amount", half: true },
	{
		key: "bills",
		label: "Bills a month",
		kind: "amount",
		half: true,
		hint: "Energy, internet",
	},
	{ key: "deposit", label: "Deposit", kind: "amount", half: true },
	{ key: "fee", label: "Agency fee", kind: "amount", half: true },
];
const MORE: readonly FieldSpec[] = [
	{ key: "address", label: "Address", kind: "text", hint: "As it was given" },
	{ key: "rooms", label: "Rooms", kind: "number", half: true },
	{ key: "floor", label: "Floor", kind: "text", half: true },
	{ key: "furnished", label: "Furnished", kind: "yesno" },
	{ key: "availableOn", label: "Free from", kind: "day", half: true },
	{ key: "energy", label: "Energy", kind: "text", half: true },
	{
		key: "landlord",
		label: "Who lets it",
		kind: "choice",
		options: [
			{ value: "", label: "Not said" },
			{ value: "private", label: "Private" },
			{ value: "agency", label: "Agency" },
		],
	},
	{ key: "has", label: "It has", kind: "list", placeholder: "lift, balcony" },
	{ key: "hasNot", label: "It does not have", kind: "list" },
	{
		key: "moneyAsked",
		label: "Money asked before a visit",
		kind: "text",
		hint: "What they asked for, when they did",
	},
	{ key: "lat", label: "Latitude", kind: "number", half: true },
	{ key: "lng", label: "Longitude", kind: "number", half: true },
	{ key: "description", label: "Text of the advert", kind: "long" },
];

const LINK: readonly FieldSpec[] = [
	{
		key: "link",
		label: "Link of the advert",
		kind: "text",
		placeholder: "https://",
		required: true,
		focus: true,
		hint: "Paste it, or the message it came in, with every link it has. Your assistant reads the page and fills the rest.",
	},
];
const TYPED: readonly FieldSpec[] = [
	...MAIN,
	{ key: "url", label: "Link", kind: "url", placeholder: "https://" },
];

export function AddHomeSheet({
	open,
	onOpenChange,
	onAdded,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** the home to open, when there is something to read about it already */
	onAdded: (show: string | null) => void;
}) {
	const [way, setWay] = useState<"link" | "typed">("link");
	return (
		<ResponsiveSheet open={open} onOpenChange={onOpenChange} title="Add a home">
			<div className="flex flex-col gap-5">
				<Segmented
					label="How"
					value={way}
					onChange={setWay}
					options={[
						{ value: "link", label: "Paste a link" },
						{ value: "typed", label: "Type it" },
					]}
				/>
				<AddForm
					key={way}
					way={way}
					onAdded={(show) => {
						onOpenChange(false);
						onAdded(show);
					}}
				/>
			</div>
		</ResponsiveSheet>
	);
}

function AddForm({
	way,
	onAdded,
}: {
	way: "link" | "typed";
	onAdded: (show: string | null) => void;
}) {
	const { pasteLinks, addHome, busy } = useActions();
	const save = async (typed: Record<string, unknown>) => {
		if (way === "typed") {
			const added = await addHome(typed as NewHome);
			if (added) onAdded(added.id);
			return;
		}
		const kept = await pasteLinks(String(typed.link));
		if (!kept) return;
		// a new link has nothing to read yet; one they had does
		const [only] = kept.known;
		onAdded(kept.added.length ? null : (only ?? null));
	};
	return (
		<OneForm
			specs={way === "link" ? LINK : TYPED}
			label={way === "link" ? "Keep this link" : "Add this home"}
			busy={busy}
			asIs
			save={save}
		/>
	);
}

/** Every fact of a home, in a view of its sheet. */
export function FactsForm({
	home,
	done,
}: {
	home: HomeDetail;
	done: (id: string) => void;
}) {
	const { updateHome, busy } = useActions();
	return (
		<OneForm
			specs={[...MAIN, ...MORE]}
			had={{ ...home.facts, description: home.description }}
			label="Save"
			busy={busy}
			save={async (typed) => {
				const saved = await updateHome(home.id, typed as FactsPatch);
				if (saved) done(saved.id);
			}}
		/>
	);
}
