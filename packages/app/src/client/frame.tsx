// The signed-in part of an app: the session check, the shell (sidebar on a desktop, tab bar on a phone),
// live screens, notifications. An app's src/routes/_app.tsx, around every screen under src/routes/_app/:
//
//   export const Route = createFileRoute("/_app")({
//     beforeLoad: requireViewer,
//     component: Layout, // <AppFrame viewer={Route.useRouteContext().viewer} nav={NAV} />
//     errorComponent: AppError,
//   });
//
// The check runs in beforeLoad, before the screens' loaders: signed out, they never run, and the person
// lands on /signin.

import { AppShell, type ShellNavItem } from "@lifewright/ui/app-shell";
import {
	Outlet,
	type ParsedLocation,
	redirect,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";
import { useEffect, useMemo } from "react";

import { wordsIn } from "../dates";
import { APP } from "../identity";
import { type Viewer } from "../viewer";
import {
	claimDevice,
	forgetViewer,
	knownViewer,
	lastViewer,
	rememberViewer,
} from "./device";
import { Logo } from "./logo";
import { listenForOpen } from "./push";
import { clearPageCaches, OWNER_MARK_KEY } from "./reads";
import { getViewer } from "./session";
import { SIGNED_OUT_EVENT } from "./states";
import { ViewerProvider } from "./viewer";

export { AppError } from "./root";

/** beforeLoad of the /_app route: who is signed in, or the way to /signin. */
export async function requireViewer({
	location,
}: {
	location: ParsedLocation;
}): Promise<{ viewer: Viewer }> {
	const inBrowser = typeof window !== "undefined";
	const known = inBrowser ? knownViewer() : null;
	if (known) return { viewer: known };
	let viewer: Viewer | null;
	try {
		viewer = await getViewer();
	} catch (err) {
		if (!inBrowser) throw err;
		// offline (opened from the Home Screen with no signal): the cached shell opens, and the screens
		// show what this device kept or say they are offline
		return { viewer: lastViewer() };
	}
	if (!viewer) {
		// an invite link (?invite=CODE) keeps working: the door reads it and signs in by itself
		const invite = (location.search as Record<string, unknown>).invite;
		// the rest of the query comes back after sign-in (the code itself stays out of the address)
		const query = new URLSearchParams(location.searchStr);
		query.delete("invite");
		const search = query.size ? `?${query}` : "";
		throw redirect({
			to: "/signin",
			search: {
				// the hash too: known in the browser only, the server never sees it (a redirect from the
				// server keeps it on the page, and /signin carries it over)
				redirect: `${location.pathname}${search}${location.hash ? `#${location.hash}` : ""}`,
				invite: typeof invite === "string" ? invite : undefined,
			},
		});
	}
	if (inBrowser && viewer.label) {
		// before any screen reads: another person's copies on this device go first
		await claimDevice(viewer.label);
		rememberViewer(viewer);
	}
	return { viewer };
}

/** The assistant writes something, another device does: the screen follows. */
const LIVE_URL = "/api/live";

/**
 * The live stream is refused: signed out elsewhere, maybe ("Sign out everywhere", a new code), and nobody may
 * touch this screen for hours. A lost phone left open must not keep what it shows.
 */
async function leaveIfSignedOut() {
	const viewer = await getViewer().catch(() => undefined);
	// undefined: the server did not answer, which says nothing
	if (viewer === null) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
}

const SETTINGS: ShellNavItem = {
	to: "/settings",
	label: "Settings",
	icon: SettingsIcon,
	description: "Alerts, appearance, account",
};

/** A tap on a notification while the app is open: the service worker asks this window to open the
 * notification's page, and the router goes there without a reload. */
function PushBridge() {
	const router = useRouter();
	useEffect(() => listenForOpen((url) => router.history.push(url)), [router]);
	return null;
}

type ShellProps = React.ComponentProps<typeof AppShell>;

/** Everything the shell can take that the frame does not already decide. */
type ShellSlots = Pick<
	ShellProps,
	| "tabBarEnd"
	| "dock"
	| "fill"
	| "retapNavigates"
	| "onSectionClick"
	| "prefetch"
	| "prefetchAfter"
>;

export function AppFrame({
	viewer,
	nav,
	children = <Outlet />,
	refresh,
	after,
	...slots
}: ShellSlots & {
	viewer: Viewer;
	/** the app's sections, in order; Settings is added by the frame */
	nav: readonly ShellNavItem[];
	children?: React.ReactNode;
	/** reads the data again after a change, for screens fed by a store on the device; without it the
	 * route loaders run again. A function that never changes */
	refresh?: () => unknown;
	/** what draws nothing in the page and lives as long as the shell (an announcement, a listener) */
	after?: React.ReactNode;
}) {
	const { label } = viewer;
	const live = useMemo(
		() => ({ url: LIVE_URL, refresh, onRefused: leaveIfSignedOut }),
		[refresh],
	);
	const navigate = useNavigate();
	// a page drawn by the server: the access check may not run again while it hydrates, so the device is
	// claimed here too (nothing happens when the check already did), and the check is not asked again
	useEffect(() => {
		if (label) void claimDevice(label).then(() => rememberViewer(viewer));
	}, [label, viewer]);
	// another tab signed someone else in: this tab shows the previous person's screens from memory, so
	// it starts over (the access check then sees who is signed in now)
	useEffect(() => {
		const onStorage = (e: StorageEvent) => {
			if (e.key !== OWNER_MARK_KEY || !e.newValue || !label) return;
			if (e.newValue !== label) window.location.reload();
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, [label]);
	// Back to a page that the browser kept whole in its memory: whoever was signed in then may not be now, so
	// it starts over too, hidden meanwhile
	useEffect(() => {
		const onShow = (e: PageTransitionEvent) => {
			if (!e.persisted) return;
			document.documentElement.style.visibility = "hidden";
			window.location.reload();
		};
		window.addEventListener("pageshow", onShow);
		return () => window.removeEventListener("pageshow", onShow);
	}, []);
	// a session that ends mid use (a server function answers "Sign in again"): the pages kept on this
	// device go, the access check is forgotten, and the door replaces the page, without a tap
	useEffect(() => {
		let going = false;
		const onSignedOut = () => {
			if (going) return;
			going = true;
			forgetViewer();
			const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			void clearPageCaches().finally(
				() =>
					void navigate({
						to: "/signin",
						search: { redirect: here },
						replace: true,
					}),
			);
		};
		window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
		return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
	}, [navigate]);
	return (
		<ViewerProvider value={viewer}>
			<AppShell
				{...slots}
				nav={nav}
				settings={SETTINGS}
				name={APP.name}
				logo={<Logo className="size-7" />}
				label={label}
				timeZone={viewer.timeZone}
				words={wordsIn(viewer.locale)}
				live={live}
				after={
					<>
						<PushBridge />
						{after}
					</>
				}
			>
				{children}
			</AppShell>
		</ViewerProvider>
	);
}
