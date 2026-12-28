// Settings: what they look for, the companies their computer reads, and how texts are written for them,
// then the tabs of the frame.

import { dayIn } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { useOffline, useViewer, useWrite } from "@lifewright/app/screen";
import {
	SettingsCard,
	SettingsRow,
	SettingsScreen as Frame,
	useDraft,
} from "@lifewright/app/settings";
import { Button } from "@lifewright/ui/button";
import {
	areaClass,
	fieldClass,
	FormField,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { Segmented } from "@lifewright/ui/segmented";
import { SwitchControl } from "@lifewright/ui/switch";
import { TextareaBase } from "@lifewright/ui/textarea";
import { cn } from "@lifewright/ui/utils";
import {
	BuildingIcon,
	CircleOffIcon,
	HandIcon,
	PlusIcon,
	SparklesIcon,
} from "lucide-react";
import { useEffect, useId, useState } from "react";

import type { Company, Search } from "#/jobs/contract";
import { amountOf } from "#/jobs/engine/amount";
import { BOARD_LABEL, readBoard } from "#/jobs/engine/boards";
import { useFormat } from "#/lib/use-format";
import type { getSettings } from "#/server/api.functions";
import { setSearch, simply } from "#/server/api.functions";

import { linesOf } from "../form";
import { FollowSheet } from "../today/add-offer";

type View = Awaited<ReturnType<typeof getSettings>>;

/** the kinds of the server (notify.server.ts) */
const KIND_ICONS = { waiting: HandIcon };
const ALIASES = {
	companies: "search",
	"never-words": "search",
	notifications: "alerts",
	mcp: "app",
	updates: "app",
};

export function SettingsScreen({ view }: { view: View | null }) {
	return (
		<Frame
			tabs={[
				{
					id: "search",
					label: "Search",
					...(view
						? {
								left: <SearchCard search={view.search} atMost={view.atMost} />,
								right: (
									<>
										<CompaniesCard companies={view.companies} />
										<TextsCard search={view.search} />
									</>
								),
							}
						: {
								left: (
									<p className="text-body text-muted-foreground">
										Your search did not load. It comes back with a connection.
									</p>
								),
							}),
				},
			]}
			kindIcons={KIND_ICONS}
			aliases={ALIASES}
		/>
	);
}

const formOf = (s: Search) => ({
	work: s.work.join("\n"),
	places: s.places.join("\n"),
	remote: s.remote,
	payFloor: s.payFloor?.toString() ?? "",
	refuse: s.refuse.join("\n"),
	silenceDays: String(s.silenceDays),
	quiet: s.quiet.join("\n"),
});

function SearchCard({ search, atMost }: { search: Search; atMost: number }) {
	const id = useId();
	const { currency } = useViewer();
	const { run, busy } = useWrite();
	const saved = formOf(search);
	const key = JSON.stringify(saved);
	const [form, setForm] = useState(saved);
	const { formRef, errors, check, clear, reset } = useFieldErrors<
		"payFloor" | "silenceDays",
		HTMLDivElement
	>();
	// what was saved here, or on another device, is what the form starts from again
	useEffect(() => {
		setForm(JSON.parse(key));
	}, [key]);
	const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });

	const save = () => {
		const payFloor = amountOf(form.payFloor);
		const silenceDays = Number(form.silenceDays);
		if (
			!check({
				payFloor: Number.isNaN(payFloor) && "An amount for a year, like 45000.",
				silenceDays:
					(!Number.isInteger(silenceDays) ||
						silenceDays < 7 ||
						silenceDays > 180) &&
					"Between 7 and 180 days.",
			})
		)
			return false;
		void run(
			() =>
				setSearch({
					data: {
						work: linesOf(form.work),
						places: linesOf(form.places),
						remote: form.remote,
						payFloor,
						refuse: linesOf(form.refuse),
						silenceDays,
						quiet: linesOf(form.quiet),
					},
				}),
			{
				success: "Saved. The next look follows it.",
				undo: (was) => setSearch({ data: was }),
			},
		);
		return true;
	};
	useDraft("search", {
		tab: "search",
		label: "What you look for",
		dirty: JSON.stringify(form) !== key,
		busy,
		save,
		discard: () => {
			setForm(saved);
			reset();
		},
	});

	const list = (
		field: "work" | "places" | "refuse" | "quiet",
		label: string,
		hint: string,
	) => (
		<FormField htmlFor={`${id}-${field}`} label={label} hint={hint}>
			<TextareaBase
				id={`${id}-${field}`}
				value={form[field]}
				onChange={(e) => set({ [field]: e.target.value })}
				className={cn(areaClass, "min-h-11")}
			/>
		</FormField>
	);
	return (
		<SettingsCard
			title="What you look for"
			description="One per line. An offer that does not fit is left out before you see it."
			inset={16}
		>
			<div ref={formRef} className="flex flex-col gap-5 px-4 pt-3 pb-5">
				{list("work", "The work", "Job titles, in your words.")}
				{list(
					"places",
					"Where",
					"Towns, regions or countries, as an offer writes them. Your computer reads the offers that name one first.",
				)}
				<div className="flex flex-col gap-1.5">
					<span className="font-medium text-body">From home</span>
					<Segmented
						label="From home"
						value={form.remote}
						onChange={(remote) => set({ remote })}
						options={[
							{ value: "possible", label: "Possible" },
							{ value: "only", label: "Only that" },
							{ value: "no", label: "No" },
						]}
					/>
				</div>
				<FormField
					htmlFor={`${id}-floor`}
					label={`The pay under which you do not move, in ${currency}`}
					hint="For a year, before tax. An offer that says it pays less is left out."
					error={errors.payFloor}
				>
					<InputBase
						id={`${id}-floor`}
						inputMode="decimal"
						autoComplete="off"
						placeholder="No floor"
						value={form.payFloor}
						onChange={(e) => {
							set({ payFloor: e.target.value });
							clear("payFloor");
						}}
						className={fieldClass}
						{...invalidProps(`${id}-floor`, errors.payFloor)}
					/>
				</FormField>
				{list("refuse", "What you refuse", "Whatever the pay.")}
				{list(
					"quiet",
					"Who must not learn that you are looking",
					"Their offers are left out, and the app asks you before you apply to a company that may be one of them.",
				)}
				<FormField
					htmlFor={`${id}-silence`}
					label="Days without an answer before it is a no"
					error={errors.silenceDays}
				>
					<InputBase
						id={`${id}-silence`}
						inputMode="numeric"
						autoComplete="off"
						value={form.silenceDays}
						onChange={(e) => {
							set({ silenceDays: e.target.value.replaceAll(/\D/g, "") });
							clear("silenceDays");
						}}
						className={fieldClass}
						{...invalidProps(`${id}-silence`, errors.silenceDays)}
					/>
				</FormField>
				<p className="text-pretty text-meta text-muted-foreground">
					After a change to the work, the places, the pay or what you refuse,
					your computer reads again the offers that are still on their pages.
					That uses the subscription of your own assistant: at most {atMost}{" "}
					offers at each look, and each offer once for a change.
				</p>
			</div>
		</SettingsCard>
	);
}

function CompaniesCard({ companies }: { companies: Company[] }) {
	const { shortDay, number } = useFormat();
	const { timeZone } = useViewer();
	const readOn = (at: string) => shortDay(dayIn(timeZone, new Date(at)));
	const { run, busy } = useWrite();
	const [open, setOpen] = useState(false);
	const [follows, setFollows] = useState("");
	const follow = (name = "") => {
		setFollows(name);
		setOpen(true);
	};
	const says = (c: Company) => {
		const board = readBoard(c.board);
		if (!board) return "No board that your computer can read";
		const on = BOARD_LABEL[board.kind];
		if (c.readProblem)
			return `${on}. It did not answer: ${c.readProblem} ${
				c.readAt ? `Last answered ${readOn(c.readAt)}.` : ""
			}`;
		return c.readAt
			? `${on}, ${plural(c.readFound ?? 0, "offer").replace(/^\d+/, number(c.readFound ?? 0))} on ${readOn(c.readAt)}`
			: `${on}, not read yet`;
	};
	return (
		<div id="companies" className="scroll-mt-24">
			<SettingsCard
				title="Companies you follow"
				description={
					companies.length
						? undefined
						: "Your computer reads the boards of the companies here, and nothing else."
				}
				action={
					<Button size="sm" variant="quiet" onClick={() => follow()}>
						<PlusIcon data-icon="inline-start" />
						Add
					</Button>
				}
			>
				{companies.map((c) => (
					<SettingsRow
						key={c.id}
						icon={readBoard(c.board) ? BuildingIcon : CircleOffIcon}
						label={c.name}
						detail={says(c)}
						control={
							<span className="flex shrink-0 items-center">
								{c.readProblem || !readBoard(c.board) ? (
									<Button
										size="sm"
										variant="quiet"
										aria-label={`Give a link for ${c.name}`}
										onClick={() => follow(c.name)}
									>
										Link
									</Button>
								) : null}
								<Button
									size="sm"
									variant="ghost"
									className="text-muted-foreground"
									aria-label={`Stop following ${c.name}`}
									data-agent-confirm="Stops following this company"
									disabled={busy}
									onClick={() =>
										void run(() => simply("unfollow", c.id), {
											success: `${c.name} is not followed any more`,
											undo: () => simply("refollow", c.id),
											undone: `${c.name} is followed again`,
										})
									}
								>
									Stop
								</Button>
							</span>
						}
					/>
				))}
			</SettingsCard>
			<FollowSheet open={open} name={follows} onOpenChange={setOpen} />
		</div>
	);
}

function TextsCard({ search }: { search: Search }) {
	const id = useId();
	const offline = useOffline();
	const { run, busy } = useWrite();
	const saved = search.neverWords.join("\n");
	const [words, setWords] = useState(saved);
	useEffect(() => setWords(saved), [saved]);
	useDraft("never-words", {
		tab: "search",
		label: "Your texts",
		dirty: words !== saved,
		busy,
		save: () => {
			void run(() => setSearch({ data: { neverWords: linesOf(words) } }), {
				success: "Saved",
				undo: () => setSearch({ data: { neverWords: search.neverWords } }),
			});
			return true;
		},
		discard: () => setWords(saved),
	});
	return (
		<div id="never-words" className="scroll-mt-24">
			<SettingsCard title="Your texts">
				<SettingsRow
					icon={SparklesIcon}
					label="Prepare without being asked"
					detail="Your assistant may write a draft for an application on its own. It never sends one."
					htmlFor={`${id}-unasked`}
					control={
						<SwitchControl
							id={`${id}-unasked`}
							checked={search.prepareUnasked}
							disabled={offline}
							readOnly={busy}
							onCheckedChange={(on) =>
								void run(() => setSearch({ data: { prepareUnasked: on } }), {
									success: on
										? "Your assistant may prepare drafts"
										: "Your assistant waits to be asked",
								})
							}
						/>
					}
				/>
				<div className="px-4 pt-3 pb-5">
					<FormField
						htmlFor={`${id}-never`}
						label="Words and signs you never want"
						hint="One per line. A text that has one is flagged before it leaves."
					>
						<TextareaBase
							id={`${id}-never`}
							value={words}
							onChange={(e) => setWords(e.target.value)}
							className={cn(areaClass, "min-h-11")}
						/>
					</FormField>
				</div>
			</SettingsCard>
		</div>
	);
}
