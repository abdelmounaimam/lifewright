import {
	MenuCheckboxItem,
	MenuContent,
	MenuGroup,
	MenuGroupLabel,
	MenuItem,
	MenuItemIndicator,
	Menu as MenuPrimitive,
	MenuRadioGroup,
	MenuRadioItem,
	MenuSeparator,
	MenuSub,
	MenuSubContent,
	MenuSubTrigger,
	MenuTrigger,
} from "@ui-sdk/react/menu";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";
import type { PlainProps } from "./plain-props";
import { COLLISION_PADDING, useBodyContainer } from "./portal";

// ui-sdk does not move DOM focus onto the highlighted item, it marks it with data-highlighted: a style
// written for :focus would never apply here.

// fully modal by default (ui-sdk's own default only closes on an outside press): scroll locked, the rest of the page inert while it is open
function DropdownMenu({
	modal = true,
	...props
}: React.ComponentProps<typeof MenuPrimitive>) {
	return (
		<MenuPrimitive modal={modal} container={useBodyContainer()} {...props} />
	);
}

function DropdownMenuPortal({ children }: { children?: React.ReactNode }) {
	return <>{children}</>;
}

function DropdownMenuTrigger(props: React.ComponentProps<typeof MenuTrigger>) {
	return <MenuTrigger {...props} />;
}

function DropdownMenuContent({
	align = "start",
	alignOffset = 0,
	side = "bottom",
	sideOffset = 4,
	collisionPadding = COLLISION_PADDING,
	className,
	...props
}: PlainProps<React.ComponentProps<typeof MenuContent>>) {
	return (
		<MenuContent
			collisionPadding={collisionPadding}
			align={align}
			alignOffset={alignOffset}
			side={side}
			sideOffset={sideOffset}
			className={cn(
				"z-50 max-h-(--available-height) w-(--anchor-width) min-w-32 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95",
				className,
			)}
			{...props}
		/>
	);
}

function DropdownMenuGroup(props: React.ComponentProps<typeof MenuGroup>) {
	return <MenuGroup {...props} />;
}

function DropdownMenuLabel({
	className,
	inset,
	...props
}: PlainProps<React.ComponentProps<typeof MenuGroupLabel>> & {
	inset?: boolean;
}) {
	return (
		<MenuGroupLabel
			data-inset={inset}
			className={cn(
				"px-1.5 py-1 text-xs font-medium text-muted-foreground data-inset:pl-7",
				className,
			)}
			{...props}
		/>
	);
}

function DropdownMenuItem({
	className,
	inset,
	variant = "default",
	onClick,
	onSelect,
	...props
}: PlainProps<React.ComponentProps<typeof MenuItem>> & {
	inset?: boolean;
	variant?: "default" | "destructive";
	onClick?: React.MouseEventHandler<HTMLDivElement>;
}) {
	// ui-sdk calls onSelect for every way of choosing an item (pointer, keyboard, agent):
	// the app's onClick runs there, so no way of choosing is missed.
	const select = React.useCallback(
		(event: Event) => {
			onClick?.(event as unknown as React.MouseEvent<HTMLDivElement>);
			return onSelect?.(event);
		},
		[onClick, onSelect],
	);
	return (
		<MenuItem
			data-inset={inset}
			data-variant={variant}
			onSelect={onClick || onSelect ? select : undefined}
			className={cn(
				"group/dropdown-menu-item relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm pointer-coarse:min-h-11 pointer-coarse:px-2.5 outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-inset:pl-7 data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:bg-destructive/10 data-[variant=destructive]:data-highlighted:text-destructive dark:data-[variant=destructive]:data-highlighted:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:*:[svg]:text-destructive",
				className,
			)}
			{...props}
		/>
	);
}

function DropdownMenuSub(props: React.ComponentProps<typeof MenuSub>) {
	return <MenuSub {...props} />;
}

function DropdownMenuSubTrigger({
	className,
	inset,
	children,
	...props
}: PlainProps<React.ComponentProps<typeof MenuSubTrigger>> & {
	inset?: boolean;
}) {
	return (
		<MenuSubTrigger
			data-inset={inset}
			className={cn(
				"flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-inset:pl-7 data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
				className,
			)}
			{...props}
		>
			{children}
			<ChevronRightIcon className="ml-auto" />
		</MenuSubTrigger>
	);
}

function DropdownMenuSubContent({
	align = "start",
	alignOffset = -3,
	side = "right",
	sideOffset = 0,
	className,
	...props
}: PlainProps<React.ComponentProps<typeof MenuSubContent>>) {
	return (
		<MenuSubContent
			align={align}
			alignOffset={alignOffset}
			side={side}
			sideOffset={sideOffset}
			className={cn(
				"z-50 max-h-(--available-height) w-auto min-w-[96px] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95",
				className,
			)}
			{...props}
		/>
	);
}

function DropdownMenuCheckboxItem({
	className,
	children,
	checked,
	inset,
	value,
	...props
}: Omit<PlainProps<React.ComponentProps<typeof MenuCheckboxItem>>, "value"> & {
	inset?: boolean;
	// ui-sdk needs a name for every checkbox item: a generated one when the app gives none
	value?: string;
}) {
	const id = React.useId();
	return (
		<MenuCheckboxItem
			value={value ?? id}
			data-inset={inset}
			className={cn(
				"relative flex cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-highlighted:**:text-accent-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
				className,
			)}
			checked={checked}
			{...props}
		>
			<span
				className="pointer-events-none absolute right-2 flex items-center justify-center"
				data-name="dropdown-menu-checkbox-item-indicator"
			>
				<MenuItemIndicator>
					<CheckIcon />
				</MenuItemIndicator>
			</span>
			{children}
		</MenuCheckboxItem>
	);
}

function DropdownMenuRadioGroup(
	props: React.ComponentProps<typeof MenuRadioGroup>,
) {
	return <MenuRadioGroup {...props} />;
}

function DropdownMenuRadioItem({
	className,
	children,
	inset,
	...props
}: PlainProps<React.ComponentProps<typeof MenuRadioItem>> & {
	inset?: boolean;
}) {
	return (
		<MenuRadioItem
			data-inset={inset}
			className={cn(
				"relative flex cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm pointer-coarse:min-h-11 pointer-coarse:pl-2.5 outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-highlighted:**:text-accent-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
				className,
			)}
			{...props}
		>
			<span
				className="pointer-events-none absolute right-2 flex items-center justify-center"
				data-name="dropdown-menu-radio-item-indicator"
			>
				<MenuItemIndicator>
					<CheckIcon />
				</MenuItemIndicator>
			</span>
			{children}
		</MenuRadioItem>
	);
}

function DropdownMenuSeparator({
	className,
	...props
}: PlainProps<React.ComponentProps<typeof MenuSeparator>>) {
	return (
		<MenuSeparator
			className={cn("-mx-1 my-1 h-px bg-border", className)}
			{...props}
		/>
	);
}

function DropdownMenuShortcut({
	className,
	...props
}: React.ComponentProps<"span">) {
	return (
		<span
			data-slot="dropdown-menu-shortcut"
			className={cn(
				"ml-auto text-xs tracking-widest text-muted-foreground group-data-highlighted/dropdown-menu-item:text-accent-foreground",
				className,
			)}
			{...props}
		/>
	);
}

export {
	DropdownMenu,
	DropdownMenuPortal,
	DropdownMenuTrigger,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuItem,
	DropdownMenuCheckboxItem,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuSub,
	DropdownMenuSubTrigger,
	DropdownMenuSubContent,
};
