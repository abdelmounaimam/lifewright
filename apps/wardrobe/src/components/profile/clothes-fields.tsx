import { InputBase } from "@lifewright/ui/input";
import { TextareaBase } from "@lifewright/ui/textarea";

import { Choice, Field, INPUT } from "#/components/profile/profile-fields";
import { linesOf } from "#/lib/answers";
import type { Choices } from "#/lib/contract";

/** What they look at, dress for and refuse, as typed. */
export type ClothesDraft = {
	side: Choices["side"];
	occasions: string;
	refuses: string;
	follows: string;
};
export const clothesDraftOf = (c: Choices): ClothesDraft => ({
	side: c.side,
	occasions: c.occasions?.join("\n") ?? "",
	refuses: c.refuses?.join("\n") ?? "",
	follows: c.follows ?? "",
});
export const clothesOf = (d: ClothesDraft) => ({
	side: d.side,
	occasions: linesOf(d.occasions),
	refuses: linesOf(d.refuses),
	follows: d.follows.trim() || null,
});

export const SIDE_LABEL = {
	women: "Women’s",
	men: "Men’s",
	both: "Both",
} as const;

export function ClothesFields({
	draft,
	set,
	withFollows,
}: {
	draft: ClothesDraft;
	set: (change: Partial<ClothesDraft>) => void;
	/** only to correct it: the first visit does not ask it */
	withFollows: boolean;
}) {
	return (
		<div className="flex flex-col gap-9">
			<Field label="The clothes you look at">
				<div className="grid grid-cols-3 gap-2">
					{(["women", "men", "both"] as const).map((side) => (
						<Choice
							key={side}
							on={draft.side === side}
							onClick={() => set({ side: draft.side === side ? null : side })}
						>
							{SIDE_LABEL[side]}
						</Choice>
					))}
				</div>
			</Field>
			<Lines
				id="dress-for"
				label="You dress for"
				hint="One a line. The outfits proposed are for these days."
				placeholder={"Work\nA dinner"}
				value={draft.occasions}
				onChange={(occasions) => set({ occasions })}
			/>
			<Lines
				id="refuse"
				label="You refuse to wear"
				hint="One a line: a colour, a cut, a material. It is never proposed."
				value={draft.refuses}
				onChange={(refuses) => set({ refuses })}
			/>
			{withFollows && (
				<label className="flex flex-col gap-1.5">
					<span className="caps">You follow for clothes</span>
					<InputBase
						autoComplete="off"
						maxLength={200}
						value={draft.follows}
						onChange={(e) => set({ follows: e.target.value })}
						className={INPUT}
					/>
				</label>
			)}
		</div>
	);
}

function Lines({
	id,
	label,
	hint,
	value,
	placeholder,
	onChange,
}: {
	id: string;
	label: string;
	hint: string;
	value: string;
	placeholder?: string;
	onChange: (typed: string) => void;
}) {
	return (
		<div className="flex flex-col gap-1.5">
			<label htmlFor={id} className="caps">
				{label}
			</label>
			<span id={`${id}-hint`} className="text-xs text-muted-foreground">
				{hint}
			</span>
			<TextareaBase
				id={id}
				aria-describedby={`${id}-hint`}
				rows={2}
				value={value}
				placeholder={placeholder}
				onChange={(e) => onChange(e.target.value)}
				className={`${INPUT} field-sizing-content resize-none`}
			/>
		</div>
	);
}
