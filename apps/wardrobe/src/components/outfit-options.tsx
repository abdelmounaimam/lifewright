import { Segmented } from "@lifewright/ui/segmented";
import { Textarea } from "@lifewright/ui/textarea";

import { QUALITY_LABEL } from "#/lib/contract";
import { useMoney } from "#/lib/data";
import type { Draft } from "#/lib/draft";

/** One choice among a few, with its caps heading above. */
export function Choice<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: [T, string][];
	onChange: (v: T) => void;
}) {
	return (
		<div className="flex flex-col gap-2">
			<span aria-hidden className="caps">
				{label}
			</span>
			<Segmented
				label={label}
				value={value}
				options={options.map(([v, text]) => ({ value: v, label: text }))}
				onChange={onChange}
			/>
		</div>
	);
}

/** Outerwear open or closed, setting, quality and the styling note, all saved in the draft. */
export function OutfitOptions({
	draft,
	setDraft,
}: {
	draft: Draft;
	setDraft: (u: (d: Draft) => Draft) => void;
}) {
	// laid flat, there is no light and no finish to choose
	const { on } = useMoney();
	return (
		<>
			{draft.outer && (
				<Choice
					label="Outerwear"
					value={draft.outerOpen ? "open" : "closed"}
					options={[
						["open", "Open"],
						["closed", "Closed"],
					]}
					onChange={(v) => setDraft((d) => ({ ...d, outerOpen: v === "open" }))}
				/>
			)}
			{on && (
				<>
					<Choice
						label="Setting"
						value={draft.setting}
						options={[
							["studio", "Studio"],
							["street", "Street"],
						]}
						onChange={(v) => setDraft((d) => ({ ...d, setting: v }))}
					/>
					<Choice
						label="Quality"
						value={draft.quality}
						options={[
							["low", QUALITY_LABEL.low.label],
							["medium", QUALITY_LABEL.medium.label],
							["high", QUALITY_LABEL.high.label],
						]}
						onChange={(v) => setDraft((d) => ({ ...d, quality: v }))}
					/>
				</>
			)}
			<label className="flex flex-col gap-2">
				<span className="caps">
					{on ? "Styling note · optional" : "Note · optional"}
				</span>
				<Textarea
					value={draft.note}
					onChange={(e) => {
						const note = e.target.value;
						setDraft((d) => ({ ...d, note }));
					}}
					maxLength={400}
					rows={2}
					placeholder="Shirt untucked, sleeves rolled up…"
					className="resize-none"
				/>
			</label>
		</>
	);
}
