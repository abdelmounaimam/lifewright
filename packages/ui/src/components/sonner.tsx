"use client";

import {
	createToaster,
	ToastAction,
	type ToastData,
	Toast as ToastPart,
	ToastRegion,
} from "@ui-sdk/react/toast";
import {
	CircleCheckIcon,
	InfoIcon,
	Loader2Icon,
	OctagonXIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import * as React from "react";

import "./sonner.css";

// The toasts run on ui-sdk's toast region, drawn with sonner's markup and stylesheet (sonner.css), so
// they look and stack as sonner's do. `toast()` has the part of sonner's API the apps call.

type Action = {
	label: React.ReactNode;
	onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
};

type ExternalToast = {
	id?: string | number;
	description?: React.ReactNode;
	action?: Action;
	duration?: number;
	icon?: React.ReactNode;
	onDismiss?: (toast: { id: string | number }) => void;
	/** as sonner: the toast closed by itself when its time ran out */
	onAutoClose?: (toast: { id: string | number }) => void;
};

type Kind = "success" | "info" | "warning" | "error" | "loading";

type Extra = { jsx?: React.ReactNode; kind?: Kind; icon?: React.ReactNode };

// sonner's lifetime, not ui-sdk's 5 s
const queue = createToaster<React.ReactNode>({ duration: 4000 });

function show(
	title: React.ReactNode,
	options: ExternalToast = {},
	extra: Extra = {},
): string | number {
	const { id, description, action, duration, icon, onDismiss, onAutoClose } =
		options;
	const key = id === undefined ? undefined : String(id);
	const shown = queue({
		id: key,
		title,
		description,
		duration,
		type: extra.kind ?? "default",
		data: { ...extra, icon: icon ?? extra.icon } satisfies Extra,
		action: action && {
			label: action.label,
			onAction: (event) =>
				action.onClick(event as unknown as React.MouseEvent<HTMLButtonElement>),
		},
		onDismiss:
			onDismiss || onAutoClose
				? (details) => {
						if (details.reason === "timeout")
							onAutoClose?.({ id: id ?? shown });
						// as sonner: a swipe, a close or toast.dismiss(), never the timeout or an action
						else if (details.reason !== "action")
							onDismiss?.({ id: id ?? shown });
					}
				: undefined,
	});
	return id ?? shown;
}

const toast = Object.assign(
	(message: React.ReactNode, options?: ExternalToast) => show(message, options),
	{
		success: (message: React.ReactNode, options?: ExternalToast) =>
			show(message, options, { kind: "success" }),
		info: (message: React.ReactNode, options?: ExternalToast) =>
			show(message, options, { kind: "info" }),
		warning: (message: React.ReactNode, options?: ExternalToast) =>
			show(message, options, { kind: "warning" }),
		error: (message: React.ReactNode, options?: ExternalToast) =>
			show(message, options, { kind: "error" }),
		loading: (message: React.ReactNode, options?: ExternalToast) =>
			show(message, options, { kind: "loading" }),
		custom: (
			render: (id: string | number) => React.ReactElement,
			options: ExternalToast = {},
		) => {
			const id = options.id ?? `custom-${Math.random().toString(36).slice(2)}`;
			return show(null, { ...options, id }, { jsx: render(id) });
		},
		dismiss: (id?: string | number) => {
			queue.dismiss(id === undefined ? undefined : String(id));
			return id;
		},
	},
);

const ICONS: Record<Kind, React.ReactNode> = {
	success: <CircleCheckIcon className="size-4" />,
	info: <InfoIcon className="size-4" />,
	warning: <TriangleAlertIcon className="size-4" />,
	error: <OctagonXIcon className="size-4" />,
	loading: <Loader2Icon className="size-4 animate-spin" />,
};

type Offset =
	| string
	| number
	| {
			top?: string | number;
			right?: string | number;
			bottom?: string | number;
			left?: string | number;
	  };

// sonner's assignOffset: every side defaults to 24px, 16px on phones
function offsets(offset: Offset | undefined, mobileOffset: Offset | undefined) {
	const style: Record<string, string> = {};
	for (const [value, prefix, fallback] of [
		[offset, "--offset", "24px"],
		[mobileOffset, "--mobile-offset", "16px"],
	] as const) {
		for (const side of ["top", "right", "bottom", "left"] as const) {
			const v = typeof value === "object" ? value[side] : value;
			style[`${prefix}-${side}`] =
				v === undefined ? fallback : typeof v === "number" ? `${v}px` : v;
		}
	}
	return style;
}

function useResolvedTheme() {
	const { theme = "system" } = useTheme();
	const [system, setSystem] = React.useState<"light" | "dark">("light");
	React.useEffect(() => {
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const update = () => setSystem(media.matches ? "dark" : "light");
		update();
		media.addEventListener("change", update);
		return () => media.removeEventListener("change", update);
	}, []);
	return theme === "system" ? system : theme;
}

function Toaster({
	position = "bottom-right",
	offset,
	mobileOffset,
}: {
	position?: `${"top" | "bottom"}-${"left" | "center" | "right"}`;
	offset?: Offset;
	mobileOffset?: Offset;
}) {
	const theme = useResolvedTheme();
	const [y, x] = position.split("-") as [
		"top" | "bottom",
		"left" | "center" | "right",
	];
	return (
		<ToastRegion
			toaster={queue}
			side={y}
			align={x === "left" ? "start" : x === "right" ? "end" : "center"}
			// sonner keeps every toast in the page and hides those past the third (data-visible below)
			maxVisible={100}
			shortcut="alt+t"
			aria-label="Notifications alt+T"
			tabIndex={-1}
			// ui-sdk centers the region with translate, which makes it the containing block of sonner's fixed
			// list: here it spans the viewport, unmoved, and lets presses through around the toasts
			className="pointer-events-none inset-0 size-full translate-none [&_[data-sonner-toast]]:pointer-events-auto"
			render={(props, state) => (
				// ui-sdk leaves the empty region unnamed and without its role; as in sonner, it stays a named
				// landmark
				<section {...props} role="region" aria-label="Notifications alt+T">
					{state.toasts.length > 0 ? (
						// sonner's list element, with its attributes and variables. ui-sdk renders the list itself
						// inside it, so this wrapper is a div and the page keeps a single list.
						<div
							dir="ltr"
							tabIndex={-1}
							data-sonner-toaster="true"
							data-sonner-theme={theme}
							data-y-position={y}
							data-x-position={x}
							style={
								{
									"--front-toast-height": "var(--toast-front-height, 0px)",
									"--width": "356px",
									"--gap": "14px",
									"--normal-bg": "var(--popover)",
									"--normal-text": "var(--popover-foreground)",
									"--normal-border": "var(--border)",
									"--border-radius": "var(--radius)",
									...offsets(offset, mobileOffset),
								} as React.CSSProperties
							}
						>
							{props.children}
						</div>
					) : null}
				</section>
			)}
		>
			{(item: ToastData<React.ReactNode>) => (
				<SonnerToast item={item} y={y} x={x} />
			)}
		</ToastRegion>
	);
}

function SonnerToast({
	item,
	y,
	x,
}: {
	item: ToastData<React.ReactNode>;
	y: string;
	x: string;
}) {
	const extra = (item.data ?? {}) as Extra;
	const kind = extra.kind;
	const icon = extra.icon ?? (kind ? ICONS[kind] : null);
	return (
		<ToastPart
			render={(props, state) => {
				const swipe = props["data-swipe-direction"] as string | undefined;
				return (
					<li
						{...props}
						// sonner's toasts take focus, so do these
						tabIndex={0}
						data-sonner-toast=""
						data-styled={String(!extra.jsx)}
						data-mounted={String(props["data-starting-style"] === undefined)}
						data-promise="false"
						data-swiped={String(props["data-swiping"] !== undefined)}
						data-removed={String(state.leaving)}
						data-visible={String(state.index < 3)}
						data-y-position={y}
						data-x-position={x}
						data-index={state.index}
						data-front={String(state.front)}
						data-swiping={String(props["data-swiping"] !== undefined)}
						data-dismissible="true"
						data-type={kind}
						data-swipe-out={String(swipe !== undefined)}
						data-swipe-direction={swipe}
						data-expanded={String(state.expanded)}
						style={
							{
								...(props.style as React.CSSProperties),
								"--index": state.index,
								"--toasts-before": state.index,
								"--z-index": `calc(var(--toast-count, 1) - ${state.index})`,
								"--offset": `calc(var(--toast-offset, 0px) + ${state.index} * 14px)`,
								"--initial-height": "var(--toast-height)",
								"--swipe-amount-x": "var(--toast-swipe-x, 0px)",
								"--swipe-amount-y": "var(--toast-swipe-y, 0px)",
							} as React.CSSProperties
						}
					/>
				);
			}}
		>
			{kind || extra.icon ? <div data-icon="">{icon}</div> : null}
			<div data-content="">
				<div data-title="">{extra.jsx ?? item.title}</div>
				{item.description ? (
					<div data-description="">{item.description}</div>
				) : null}
			</div>
			{item.action ? (
				<ToastAction
					render={
						<button type="button" data-button="true" data-action="true" />
					}
				/>
			) : null}
		</ToastPart>
	);
}

export { Toaster, toast };
