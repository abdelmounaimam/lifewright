// Every signed-in screen: the files under _app/. A new section is a file there and one line here.
//
// The app's + (add food) is the round button right of the tab bar's capsule, in the bar's gutter: it
// never covers a row's figures. On Today it opens the add flow there (ADD_EVENT); from another screen it
// goes to Today with the add flow open (?add=1).

import { AppError, AppFrame, requireViewer } from "@lifewright/app/frame";
import { ButtonBase } from "@lifewright/ui/button";
import {
	createFileRoute,
	useNavigate,
	useRouterState,
} from "@tanstack/react-router";
import {
	BookOpenIcon,
	ChartLineIcon,
	ChefHatIcon,
	PlusIcon,
	UtensilsIcon,
} from "lucide-react";

import { ADD_EVENT } from "#/lib/add-event";

const NAV = [
	{
		to: "/",
		label: "Today",
		icon: UtensilsIcon,
		description: "What you ate, and what is left",
	},
	{
		to: "/foods",
		label: "Foods",
		icon: BookOpenIcon,
		description: "Your saved meals, your foods, the ones you log most",
	},
	{
		to: "/recipes",
		label: "Recipes",
		icon: ChefHatIcon,
		description: "The recipe book: what you can cook, and logging a portion",
	},
	{
		to: "/progress",
		label: "Progress",
		icon: ChartLineIcon,
		description: "Weekly averages, weight trend, is my target right",
	},
] as const;

export const Route = createFileRoute("/_app")({
	beforeLoad: requireViewer,
	component: Layout,
	errorComponent: AppError,
});

/** Today showing another day (/?day=…): its tab goes back to today, a plain navigation. */
const awayFromRoot = (to: string) =>
	to === "/" && new URLSearchParams(window.location.search).has("day");

function Layout() {
	const { viewer } = Route.useRouteContext();
	return (
		<AppFrame
			viewer={viewer}
			nav={NAV}
			tabBarEnd={<AddButton />}
			retapNavigates={awayFromRoot}
		/>
	);
}

function AddButton() {
	const path = useRouterState({ select: (s) => s.location.pathname });
	const navigate = useNavigate();
	const add = () => {
		if (path === "/") window.dispatchEvent(new Event(ADD_EVENT));
		else void navigate({ to: "/", search: { add: 1 } });
	};
	return (
		<ButtonBase
			type="button"
			aria-label="Add food"
			aria-keyshortcuts="N"
			onClick={add}
			className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_4px_14px_-4px_color-mix(in_oklab,var(--primary)_55%,transparent)] outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-95 motion-reduce:transition-none"
		>
			<PlusIcon className="size-6" strokeWidth={2.25} aria-hidden="true" />
		</ButtonBase>
	);
}
