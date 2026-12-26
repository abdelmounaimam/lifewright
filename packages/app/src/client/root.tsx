// The document around every page: metadata, theme, toasts, the keyboard, updates. An app's
// src/routes/__root.tsx:
//
//   import appCss from "../styles.css?url";
//   export const Route = createRootRoute(rootRoute(appCss));

import { AgentBridge } from "@lifewright/ui/agent-bridge";
import { Button } from "@lifewright/ui/button";
import { watchKeyboard } from "@lifewright/ui/keyboard";
import { ButtonLink } from "@lifewright/ui/link";
import { TooltipProvider } from "@lifewright/ui/tooltip";
import {
	type ErrorComponentProps,
	HeadContent,
	Scripts,
	useRouter,
} from "@tanstack/react-router";
import { ThemeProvider, useTheme } from "next-themes";
import { useEffect } from "react";

import { CHROME } from "../chrome";
import { APP } from "../identity";
import { Logo } from "./logo";
import { AppToaster } from "./toaster";
import { UpdatePrompt } from "./update-prompt";

/** A page's title, as every tab shows it: `head: pageHead("Settings")`. */
export const pageHead = (title: string) => () => ({
	meta: [{ title: `${title} · ${APP.name}` }],
});

/** The options of the root route. `stylesheet` is the address of the app's own styles.css. */
export const rootRoute = (stylesheet: string) => ({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ title: APP.name },
			{
				name: "viewport",
				// viewport-fit=cover: the app draws under the notch and the home indicator and pads itself
				// (env(safe-area-inset-*)). interactive-widget=resizes-content: Android shrinks the layout
				// for the keyboard instead of covering it (@lifewright/ui/keyboard reads both behaviours)
				content:
					"width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
			},
			{ name: "robots", content: "noindex, nofollow" },
			{ name: "description", content: APP.tagline },
			{ name: "application-name", content: APP.name },
			// iOS Home Screen app: its own window, its name under the icon, the status bar in the theme
			// colour with dark text ("default": black-translucent would put white text over a light page)
			{ name: "mobile-web-app-capable", content: "yes" },
			{ name: "apple-mobile-web-app-capable", content: "yes" },
			{ name: "apple-mobile-web-app-title", content: APP.name },
			{ name: "apple-mobile-web-app-status-bar-style", content: "default" },
			// no phone numbers or figures turned into links by iOS
			{
				name: "format-detection",
				content: "telephone=no, date=no, email=no, address=no",
			},
		],
		links: [
			{ rel: "stylesheet", href: stylesheet },
			{ rel: "icon", href: "/favicon.ico", sizes: "32x32" },
			{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
			{
				rel: "apple-touch-icon",
				href: "/apple-touch-icon.png",
				sizes: "180x180",
			},
			{ rel: "manifest", href: "/manifest.webmanifest" },
		],
	}),
	shellComponent: RootDocument,
	notFoundComponent: NotFound,
	errorComponent: AppError,
});

function Message({
	title,
	body,
	children,
}: {
	title: string;
	body: string;
	children: React.ReactNode;
}) {
	return (
		<main className="grid min-h-dvh place-items-center bg-background px-4">
			<title>{`${title} · ${APP.name}`}</title>
			<div
				role="alert"
				className="fade-in flex max-w-sm flex-col items-center gap-5 text-center"
			>
				<Logo className="size-11" />
				<div className="flex flex-col gap-1.5">
					<h1 className="font-semibold text-2xl tracking-tight">{title}</h1>
					<p className="text-balance text-muted-foreground text-sm leading-relaxed">
						{body}
					</p>
				</div>
				<div className="flex flex-wrap justify-center gap-2">{children}</div>
			</div>
		</main>
	);
}

/** Any error while drawing a page: what happened and a way back, never the router's own crash screen. */
export function AppError({ error, reset }: ErrorComponentProps) {
	const router = useRouter();
	useEffect(() => {
		console.error(error);
	}, [error]);
	return (
		<Message
			title="Something went wrong"
			body="Sorry, this page hit an error. Your data is safe."
		>
			<Button
				type="button"
				size="lg"
				onClick={() => {
					reset();
					void router.invalidate();
				}}
			>
				Try again
			</Button>
			<ButtonLink to="/" size="lg" variant="outline" onClick={() => reset()}>
				Back to the start
			</ButtonLink>
		</Message>
	);
}

function NotFound() {
	return (
		<Message title="Page not found" body="This link doesn’t lead anywhere.">
			<ButtonLink to="/" size="lg">
				Back to the start
			</ButtonLink>
		</Message>
	);
}

function KeyboardWatch() {
	useEffect(watchKeyboard, []);
	return null;
}

// Browser chrome follows the in-app theme (not only the system one).
function ThemeColor() {
	const { resolvedTheme } = useTheme();
	useEffect(() => {
		if (!resolvedTheme) return;
		const color = resolvedTheme === "dark" ? CHROME.dark : CHROME.light;
		for (const m of document.querySelectorAll<HTMLMetaElement>(
			'meta[name="theme-color"]',
		))
			m.content = color;
	}, [resolvedTheme]);
	return null;
}

function RootDocument({ children }: { children: React.ReactNode }) {
	// the CSP nonce of this page: next-themes writes an inline script (the theme, before first paint)
	const nonce = useRouter().options.ssr?.nonce;
	return (
		// the words on screen are English; dates and amounts follow the person's own locale (useViewer)
		<html
			lang="en"
			// the accent of module.json: the whole palette derives from this one hue
			style={{ "--accent-hue": APP.accent } as React.CSSProperties}
			suppressHydrationWarning
		>
			<head>
				<HeadContent />
				{/* by hand: HeadContent keeps one meta per name. ThemeColor sets both to the in-app theme */}
				<meta
					name="theme-color"
					content={CHROME.dark}
					media="(prefers-color-scheme: dark)"
				/>
				<meta
					name="theme-color"
					content={CHROME.light}
					media="(prefers-color-scheme: light)"
				/>
			</head>
			<body>
				<ThemeProvider
					attribute="class"
					defaultTheme="system"
					enableSystem
					disableTransitionOnChange
					nonce={nonce}
				>
					<TooltipProvider delay={400}>{children}</TooltipProvider>
					<AppToaster />
					{/* an assistant reads and drives the controls of the page */}
					<AgentBridge />
					<ThemeColor />
					<KeyboardWatch />
					{/* the offline shell (service worker) and new versions, production only */}
					<UpdatePrompt />
				</ThemeProvider>
				<Scripts />
			</body>
		</html>
	);
}
