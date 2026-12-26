// The Coach's New chat. On a phone, a round glass button right of the tab bar, on the Coach's screens
// only (the shell keeps its gutter on the others, so the tab bar never moves); on a desktop, where the
// sidebar replaces the tab bar, a button of the page header of the Coach's home and of a chat.

import { tabBarButton } from "@lifewright/ui/app-shell";
import { Link } from "@lifewright/ui/link";
import { headerButton } from "@lifewright/ui/page-header";
import { cn } from "@lifewright/ui/utils";
import { useRouterState } from "@tanstack/react-router";
import { SquarePenIcon } from "lucide-react";

import { useCoach } from "#/lib/coach";
import { isCoachPath } from "#/lib/composer-focus";

import { requestComposerFocus } from "./coach-nav";

/** In a page header, from 1024 px. */
export function NewChatButton() {
	return (
		<Link
			to="/coach/new"
			aria-label="New chat"
			title="New chat"
			data-new-chat
			onClick={requestComposerFocus}
			className={cn(headerButton, "max-lg:hidden")}
		>
			<SquarePenIcon aria-hidden="true" />
		</Link>
	);
}

/** The shell's `tabBarEnd`: beside the tab bar on the Coach, nothing on the other sections. */
export function TabBarNewChat() {
	const path = useRouterState({ select: (s) => s.location.pathname });
	const { chat } = useCoach();
	if (!chat || !isCoachPath(path)) return null;
	return (
		<Link
			to="/coach/new"
			aria-label="New chat"
			title="New chat"
			data-new-chat
			onClick={requestComposerFocus}
			className={tabBarButton}
		>
			<SquarePenIcon aria-hidden="true" />
		</Link>
	);
}
