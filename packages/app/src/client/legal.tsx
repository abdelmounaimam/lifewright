// The two public notices. Assistants that connect to an app ask for their addresses. An app that sends
// something to an outside service says so: <Privacy>one more paragraph</Privacy>.

import { APP } from "../identity";

export { pageHead } from "./root";

function LegalPage({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}) {
	return (
		<main className="mx-auto max-w-2xl px-4 py-12 text-sm leading-relaxed">
			<p className="mb-2 font-semibold text-muted-foreground">{APP.name}</p>
			<h1 className="mb-6 text-2xl font-semibold">{title}</h1>
			<div className="space-y-4">{children}</div>
		</main>
	);
}

export function Privacy({ children }: { children?: React.ReactNode }) {
	return (
		<LegalPage title="Privacy">
			<p>
				{APP.name} is a private app. Only the people its owner gave access to
				can open it.
			</p>
			<p>
				What you enter is kept in a private database that belongs to the owner
				of this copy. Nothing is sold, shared or used for advertising, and there
				is no tracking.
			</p>
			<p>
				If you connect your assistant, it reads and writes your data with your
				permission. What it reads here goes to the company behind it (Anthropic
				for Claude, OpenAI for Codex and ChatGPT), as in any conversation with
				it. Removing your access code cuts it off.
			</p>
			{children}
		</LegalPage>
	);
}

export function Terms({ children }: { children?: React.ReactNode }) {
	return (
		<LegalPage title="Terms">
			<p>
				{APP.name} is a private tool, not a public service. Access is by
				invitation only.
			</p>
			<p>
				What it shows is computed from what you enter. It is information, not
				professional advice.
			</p>
			{children}
		</LegalPage>
	);
}
