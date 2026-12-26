// The pieces of the Settings screen: a card (its title inside, as its header row), rows inside
// it (icon, label, a line of detail, a control on the right), an "All 7 ›" row. The save bar
// of the forms is the screen's own (unsaved.tsx).

import { ButtonBase } from "@lifewright/ui/button";
import { SURFACE } from "@lifewright/ui/page";
import { RowList, RowTile } from "@lifewright/ui/rows";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon, type LucideIcon } from "lucide-react";

export function SettingsCard({
	title,
	label,
	description,
	footer,
	footerTone,
	children,
	className,
	action,
	total,
	inset = 64,
}: {
	/** the card's header row, inside the card; leave it out when the active tab already says it */
	title?: string;
	/** the section's accessible name when there is no title */
	label?: string;
	/** a muted line under the title, inside the header */
	description?: React.ReactNode;
	footer?: React.ReactNode;
	footerTone?: "caution";
	children: React.ReactNode;
	className?: string;
	/** on the right of the title: a quiet "Add" */
	action?: React.ReactNode;
	/** on the right of the title: the list's total, muted */
	total?: React.ReactNode;
	/** where the separators start: 64 (the text column after a row's tile), 16 for rows without one */
	inset?: number;
}) {
	// one header for every card, as on the other screens: inside the card, the title left, the
	// total or a quiet action right. 16 px between cards (the column's gap), the same at every width,
	// so the two columns of a desktop tab start level
	const header = title || description;
	return (
		<section
			className={cn("flex flex-col gap-2", className)}
			aria-label={title ?? label}
		>
			<div className={cn(SURFACE, "@container overflow-hidden")}>
				{header ? (
					<div className="flex flex-col gap-0.5 px-4 pt-4 pb-1">
						{title ? (
							<div className="flex min-h-5.5 items-center justify-between gap-3">
								<h2 className="min-w-0 font-semibold text-body tracking-tight">
									{title}
								</h2>
								{action ? (
									<div className="-my-3 -mr-2.5 shrink-0 pointer-coarse:-mr-3.5">
										{action}
									</div>
								) : total !== undefined && total !== null ? (
									<span className="amount shrink-0 text-body text-muted-foreground">
										{total}
									</span>
								) : null}
							</div>
						) : null}
						{description ? (
							<p className="text-pretty text-meta text-muted-foreground">
								{description}
							</p>
						) : null}
					</div>
				) : null}
				<RowList as="div" inset={inset}>
					{children}
				</RowList>
			</div>
			{footer ? (
				<p
					className={cn(
						"text-pretty px-1 text-meta",
						footerTone === "caution" ? "text-caution" : "text-muted-foreground",
					)}
				>
					{footer}
				</p>
			) : null}
		</section>
	);
}

export function SettingsRow({
	icon: Icon,
	label,
	detail,
	control,
	htmlFor,
	onClick,
}: {
	icon: LucideIcon;
	label: React.ReactNode;
	detail?: React.ReactNode;
	/** a switch, a quiet button, a status… on the right */
	control?: React.ReactNode;
	/** the id of the control the label names */
	htmlFor?: string;
	/** the whole row opens something (a sheet): a chevron at the end, no control */
	onClick?: () => void;
}) {
	const text = (
		<>
			<span className="text-body">{label}</span>
			{detail ? (
				<span className="text-meta text-muted-foreground">{detail}</span>
			) : null}
		</>
	);
	if (onClick)
		return (
			<ButtonBase
				type="button"
				onClick={onClick}
				className="pressable flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-muted"
			>
				<RowTile icon={Icon} />
				<span className="flex min-w-0 flex-1 flex-col gap-0.5">{text}</span>
				<ChevronRightIcon
					className="size-4 shrink-0 text-subtle-foreground"
					aria-hidden="true"
				/>
			</ButtonBase>
		);
	const Label = htmlFor ? "label" : "div";
	return (
		<div className="flex min-h-14 items-center gap-3 px-4 py-3">
			<RowTile icon={Icon} />
			<Label htmlFor={htmlFor} className="flex min-w-0 flex-1 flex-col gap-0.5">
				{text}
			</Label>
			{control ? (
				<div className="-my-2 flex shrink-0 items-center gap-2">{control}</div>
			) : null}
		</div>
	);
}
