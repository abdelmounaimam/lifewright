import { useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { PageHeader } from "@lifewright/ui/page-header";
import { type ComponentType, useState } from "react";

import {
	AboutFields,
	BodyFields,
	changeFor,
	type Draft,
	draftOf,
	type FieldsProps,
	type Group,
	groupValid,
	PhotoMode,
	PhotoRoles,
	PhotoSlots,
	PhotoTips,
	SizeFields,
	StyleFields,
	useBodyUnits,
} from "#/components/profile/profile-fields";
import { RemovePhotosDialog } from "#/components/profile/remove-photos";
import { StylistNotes } from "#/components/profile/stylist-notes";
import { changed } from "#/lib/answers";
import { REFERENCE_SLOTS } from "#/lib/contract";
import { useProfile } from "#/lib/data";
import { changeProfile, removeMyPhotos } from "#/profile/profile.functions";

/**
 * The profile page (from the fitting room and Settings): the fields of the first visit, editable at any time, and the
 * reference photos (any of the four, or none), added, removed or replaced with the same check.
 */
export function ProfilePage() {
	const profile = useProfile();
	const units = useBodyUnits();
	const [draft, setDraft] = useState<Draft>(() => draftOf(profile, units));
	const set = (change: Partial<Draft>) =>
		setDraft((d) => ({ ...d, ...change }));

	return (
		<>
			<PageHeader title="Profile" back />
			<div className="flex max-w-3xl flex-col gap-16">
				<Section
					group="about"
					title="About you"
					draft={draft}
					set={set}
					fields={AboutFields}
				/>

				<section className="flex flex-col gap-6">
					<div>
						<h2 className="caps">Your photos</h2>
						<p className="mt-1 max-w-prose text-sm text-muted-foreground">
							Optional, but they help the model. Add or remove any of the four
							whenever you like, and retake one when you change (haircut,
							weight); each new photo is checked again. Only you can see them.
						</p>
					</div>
					<PhotoRoles />
					<PhotoTips />
					<PhotoSlots profile={profile} />
					<PhotoMode profile={profile} />
					<RemovePhotos />
				</section>

				<Section
					group="body"
					title="Your shape"
					draft={draft}
					set={set}
					fields={BodyFields}
				/>
				<Section
					group="sizes"
					title="Your sizes"
					lead="The sizes of each piece are read for yours."
					draft={draft}
					set={set}
					fields={SizeFields}
				/>
				<Section
					group="style"
					title="Your style"
					draft={draft}
					set={set}
					fields={StyleFields}
				/>

				<StylistNotes />
			</div>
		</>
	);
}

/** All of them at once, the files too. */
function RemovePhotos() {
	const { photos } = useProfile();
	const [asking, setAsking] = useState(false);
	const n = photos.filter((p) => p.picture).length;
	// the dialog leaves after the photos do
	if (!n && !asking) return null;
	const what = `${n === REFERENCE_SLOTS.length ? "four " : ""}photo${n === 1 ? "" : "s"}`;
	return (
		<div className="flex flex-col items-start gap-1.5">
			<Button variant="outline" onClick={() => setAsking(true)}>
				Remove my {what}
			</Button>
			<p className="text-xs text-muted-foreground">
				The pictures already made with them stay.
			</p>
			<RemovePhotosDialog
				open={asking}
				onOpenChange={setAsking}
				title={`Remove your ${what}?`}
				remove={() => removeMyPhotos()}
			/>
		</div>
	);
}

/** One group of fields with its own Save, which says "Saved" for that group only. */
function Section({
	group,
	title,
	lead,
	draft,
	set,
	fields: Fields,
}: FieldsProps & {
	group: Group;
	title: string;
	lead?: string;
	fields: ComponentType<FieldsProps>;
}) {
	const profile = useProfile();
	const { run, busy } = useWrite();
	const [saved, setSaved] = useState(false);
	const valid = groupValid(group, draft);
	return (
		<form
			className="flex flex-col gap-7"
			onSubmit={(e) => {
				e.preventDefault();
				if (!valid) return;
				const { sizes, ...rest } = changeFor(group, draft);
				const data = sizes
					? { ...rest, sizes: changed(sizes, profile.sizes) }
					: rest;
				void run(() => changeProfile({ data })).then((done) =>
					setSaved(Boolean(done)),
				);
			}}
		>
			<div>
				<h2 className="caps">{title}</h2>
				{lead && <p className="mt-1 text-sm text-muted-foreground">{lead}</p>}
			</div>
			{/* Any edit makes the label "Save" again. */}
			<Fields
				draft={draft}
				set={(change) => {
					setSaved(false);
					set(change);
				}}
			/>
			<Button
				type="submit"
				size="lg"
				disabled={!valid || busy}
				className="self-start px-10"
			>
				{busy || saved ? "Saved" : "Save"}
			</Button>
		</form>
	);
}
