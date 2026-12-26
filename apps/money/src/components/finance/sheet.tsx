// The app's sheet is @lifewright/ui's ResponsiveSheet (a bottom drawer on a phone, a side panel on a
// desktop, built on ui-sdk's Drawer): this module keeps the import path the screens use, and the
// labelled field of the sheets' forms.

import { cn } from "@lifewright/ui/utils";

import { errorId } from "./form";

export { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";

/** A labelled form field for sheets: label, control, optional hint or error. */
export function FormField({
	label,
	htmlFor,
	hint,
	error,
	children,
	className,
}: {
	label: React.ReactNode;
	htmlFor?: string;
	hint?: React.ReactNode;
	error?: string | null;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("flex flex-col gap-1.5", className)}>
			<label htmlFor={htmlFor} className="font-medium text-body">
				{label}
			</label>
			{children}
			{error ? (
				<p
					id={htmlFor ? errorId(htmlFor) : undefined}
					className="text-meta text-negative"
					role="alert"
				>
					{error}
				</p>
			) : hint ? (
				<p className="text-pretty text-meta text-muted-foreground">{hint}</p>
			) : null}
		</div>
	);
}
