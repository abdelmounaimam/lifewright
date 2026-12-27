// The app's own tabs of Settings: what they look for, the papers of their file, and the sites that are
// read on their computer.

import { ComputerCard } from "@lifewright/app/screen";
import { SettingsCard, SettingsRow, useDraft } from "@lifewright/app/settings";
import type { LastRun } from "@lifewright/app/worker";
import { Button } from "@lifewright/ui/button";
import { Input } from "@lifewright/ui/input";
import { SwitchControl } from "@lifewright/ui/switch";
import { FileTextIcon, GlobeIcon, LinkIcon, XIcon } from "lucide-react";
import { useState } from "react";

import type { Paper, Search, SearchPatch, SourceRow } from "#/housing/contract";

import { useActions } from "./actions";
import { useTexts } from "./bits";
import { type FieldSpec, Fields, useFields } from "./fields";

const SEARCH: readonly FieldSpec[] = [
	{ key: "moveBy", label: "In your home by", kind: "day", half: true },
	{
		key: "rentMax",
		label: "Rent, with charges",
		kind: "amount",
		half: true,
		hint: "A month, at most",
	},
	{ key: "surfaceMin", label: "Smallest surface", kind: "area", half: true },
	{
		key: "furnished",
		label: "Furnished",
		kind: "choice",
		half: true,
		options: [
			{ value: "any", label: "Any" },
			{ value: "yes", label: "Yes" },
			{ value: "no", label: "No" },
		],
	},
	{
		key: "places",
		label: "Where",
		kind: "list",
		hint: "Towns or districts, with a comma between them",
	},
	{
		key: "mustHave",
		label: "You will not live without",
		kind: "list",
		placeholder: "lift, balcony",
	},
	{
		key: "giveUpFirst",
		label: "You would give up first",
		kind: "choice",
		options: [
			{ value: "", label: "Nothing" },
			{ value: "rent", label: "Rent" },
			{ value: "surface", label: "Surface" },
			{ value: "distance", label: "Distance" },
		],
	},
	{ key: "dailyPlace", label: "Where you go every day", kind: "text" },
	{
		key: "dailyLat",
		label: "Its latitude",
		kind: "number",
		half: true,
		hint: "Ask your assistant for these two: they give how far each home is",
	},
	{ key: "dailyLng", label: "Its longitude", kind: "number", half: true },
];

export function SearchCard({ search }: { search: Search }) {
	const { saveSearch, busy } = useActions();
	const form = useFields(SEARCH, search);
	useDraft("search", {
		tab: "search",
		label: "What you look for",
		dirty: form.dirty,
		busy,
		save: () => {
			const typed = form.read();
			if (!typed) return false;
			void saveSearch(typed as SearchPatch).then((r) => r && form.reset());
			return true;
		},
		discard: form.reset,
	});
	return (
		<SettingsCard
			title="What you look for"
			footer="Each home is compared with this. Nothing is hidden for it."
		>
			<div className="p-4">
				<Fields form={form} />
			</div>
		</SettingsCard>
	);
}

export function PapersCard({ papers }: { papers: Paper[] }) {
	const { addPaper, updatePaper, removePaper, busy } = useActions();
	const [name, setName] = useState("");
	const ready = papers.filter((p) => p.ready).length;
	return (
		<SettingsCard
			title="Your file"
			footer={
				papers.length
					? `${ready} of ${papers.length} ready. The app keeps the names, never the papers.`
					: "The app keeps the names, never the papers. Your assistant can read the official list of your country."
			}
		>
			{papers.map((p) => (
				<SettingsRow
					key={p.id}
					icon={FileTextIcon}
					label={p.name}
					detail={p.note ?? undefined}
					htmlFor={`paper-${p.id}`}
					control={
						<>
							<SwitchControl
								id={`paper-${p.id}`}
								aria-label={`${p.name} is ready`}
								checked={p.ready}
								disabled={busy}
								onCheckedChange={(on) => void updatePaper(p.id, { ready: on })}
							/>
							<Button
								variant="ghost"
								size="icon"
								className="pointer-coarse:size-11"
								aria-label={`Remove ${p.name}`}
								disabled={busy}
								onClick={() => void removePaper(p.id)}
							>
								<XIcon aria-hidden="true" />
							</Button>
						</>
					}
				/>
			))}
			<form
				className="flex items-center gap-2 p-4"
				onSubmit={(e) => {
					e.preventDefault();
					if (name.trim())
						void addPaper(name.trim()).then((r) => r && setName(""));
				}}
			>
				<Input
					aria-label="A paper to add"
					placeholder="A paper they will ask for"
					maxLength={120}
					value={name}
					onChange={(e) => setName(e.target.value)}
					className="h-10 pointer-coarse:h-11"
				/>
				<Button
					type="submit"
					size="lg"
					variant="outline"
					className="px-4"
					disabled={busy || !name.trim()}
				>
					Add
				</Button>
			</form>
		</SettingsCard>
	);
}

export function SitesCard({
	sources,
	run,
}: {
	sources: SourceRow[];
	run: LastRun | null;
}) {
	const { dayShort } = useTexts();
	return (
		<>
			<SettingsCard
				title="Sites your computer reads"
				footer={
					sources.length
						? undefined
						: "The app comes with none. Ask your assistant to follow a site you use: it looks at the official ways first."
				}
			>
				{sources.length ? (
					sources.map((s) => (
						<SettingsRow
							key={s.name}
							icon={GlobeIcon}
							label={s.name}
							detail={
								s.answeredAt
									? `Last answered ${dayShort(s.answeredAt.slice(0, 10))}`
									: "Never answered yet"
							}
							control={
								s.ok ? undefined : (
									<span className="text-caution text-meta">Silent</span>
								)
							}
						/>
					))
				) : (
					<SettingsRow
						icon={LinkIcon}
						label="Links you paste"
						detail="They work from the first day"
					/>
				)}
			</SettingsCard>
			{run ? <ComputerCard run={run} /> : null}
		</>
	);
}
