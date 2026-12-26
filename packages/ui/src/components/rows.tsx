// A list of rows, as every screen and Settings draw them: a round tile, the text, a value at the end, and
// a line between two rows that starts at the text.
//
//   <RowsCard title="Homes">
//     {homes.map((h) => (
//       <OpenRow key={h.id} lead={<RowTile icon={HouseIcon} />} title={h.name} onOpen={…} />
//     ))}
//   </RowsCard>

import { ChevronRightIcon, type LucideIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { ButtonBase } from "./button";
import { Card } from "./card";

/**
 * Each line starts at the text column (`inset` px from the edge of the list, after the leading tile) and
 * runs to the edge of the card. Children are the rows; the lines are drawn here, so no screen builds its
 * own `divide-y`.
 */
export function RowList({
	children,
	inset = 64,
	insetSm = inset,
	className,
	as: As = "ul",
}: {
	children: React.ReactNode;
	/** where the line starts, in px: 64 with a 36 px tile, 16 without */
	inset?: number;
	/** the same from 640 px, where a card has 4 px more inside */
	insetSm?: number;
	className?: string;
	as?: "ul" | "div";
}) {
	return (
		<As
			className={cn(
				// focus rings inside the rows are drawn inset: the card clips anything outside
				"flex flex-col [&_:focus-visible]:-outline-offset-2 [&>*+*]:relative [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-0 [&>*+*]:before:left-[var(--row-inset)] sm:[&>*+*]:before:left-[var(--row-inset-sm)] [&>*+*]:before:h-px [&>*+*]:before:bg-border",
				className,
			)}
			style={
				{
					"--row-inset": `${inset}px`,
					"--row-inset-sm": `${insetSm}px`,
				} as React.CSSProperties
			}
		>
			{children}
		</As>
	);
}

/** The round tile with an icon: `sm` (36 px) starts a row, `md` (40 px) heads a sheet. */
export function RowTile({
	icon: Icon,
	size = "sm",
	className,
}: {
	icon: LucideIcon;
	size?: "sm" | "md";
	className?: string;
}) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"grid shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground",
				size === "sm" ? "size-9 [&_svg]:size-4" : "size-10 [&_svg]:size-4.5",
				className,
			)}
		>
			<Icon />
		</span>
	);
}

/** A card whose rows run from edge to edge. */
export function RowsCard({
	inset = 64,
	children,
	...card
}: Omit<React.ComponentProps<typeof Card>, "className" | "bodyClassName"> & {
	inset?: number;
}) {
	return (
		<Card
			{...card}
			className="overflow-hidden"
			bodyClassName="px-0 sm:px-0 pt-0 pb-2 sm:pb-3"
		>
			<RowList inset={inset} insetSm={inset + 4}>
				{children}
			</RowList>
		</Card>
	);
}

/** A row that opens something, inside a RowList. */
export function OpenRow({
	id,
	lead,
	title,
	detail,
	end,
	onOpen,
	label,
	current,
	chevron = true,
}: {
	/** of the row, to scroll to it */
	id?: string;
	lead?: React.ReactNode;
	title: React.ReactNode;
	detail?: React.ReactNode;
	end?: React.ReactNode;
	onOpen: () => void;
	/** what a screen reader says, when the words of the row are not enough */
	label?: string;
	/** it is the one shown beside the list */
	current?: boolean;
	chevron?: boolean;
}) {
	return (
		<li id={id}>
			<ButtonBase
				type="button"
				onClick={onOpen}
				aria-label={label}
				aria-current={current || undefined}
				className={cn(
					"pressable flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted sm:px-5",
					current && "lg:bg-muted",
				)}
			>
				{lead}
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="line-clamp-2 font-medium text-body leading-snug">
						{title}
					</span>
					{detail ? (
						<span className="line-clamp-2 text-meta text-muted-foreground">
							{detail}
						</span>
					) : null}
				</span>
				{end}
				{chevron ? (
					<ChevronRightIcon
						className="size-4 shrink-0 text-subtle-foreground"
						aria-hidden="true"
					/>
				) : null}
			</ButtonBase>
		</li>
	);
}
