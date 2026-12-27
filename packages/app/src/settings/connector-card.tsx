// The MCP connection: the server address to paste in Claude or ChatGPT, Copy, and the steps of both
// assistants folded behind "How to connect". Sign in there with the same access code (OAuth).

import { Button } from "@lifewright/ui/button";
import { Disclosure } from "@lifewright/ui/disclosure";
import { RowTile } from "@lifewright/ui/rows";
import { toast } from "@lifewright/ui/sonner";
import { PlugIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { APP } from "../identity";
import { SettingsCard } from "./card";

function Steps({ name, steps }: { name: string; steps: string[] }) {
	return (
		<div className="flex flex-col gap-1">
			<h3 className="font-medium text-meta">{name}</h3>
			<ol className="list-decimal space-y-0.5 pl-4 text-meta text-muted-foreground">
				{steps.map((step) => (
					<li key={step}>{step}</li>
				))}
			</ol>
		</div>
	);
}

export function ConnectorCard({
	reach = "They read and write the same data as this app, and nothing else.",
}: {
	/** what an assistant can do here, when the app has something more exact to say */
	reach?: string;
}) {
	const [origin, setOrigin] = useState("");
	const [copied, setCopied] = useState(false);
	useEffect(() => setOrigin(window.location.origin), []);
	const url = `${origin}/api/mcp`;
	return (
		<SettingsCard
			title="Connect Claude or ChatGPT"
			footer={`${reach} To cut them off: Sign out everywhere, under Account.`}
		>
			{/* the address to paste, and Copy */}
			<div className="flex min-h-14 items-center gap-3 px-4 py-3">
				<RowTile icon={PlugIcon} />
				<code className="min-w-0 flex-1 truncate font-mono text-meta">
					{origin ? url : "…/api/mcp"}
				</code>
				<Button
					variant="quiet"
					size="sm"
					className="-my-2 -mr-2.5 shrink-0 pointer-coarse:-mr-3.5"
					aria-label="Copy the server address"
					onClick={async () => {
						try {
							await navigator.clipboard.writeText(url);
							setCopied(true);
							toast.success("Address copied");
							setTimeout(() => setCopied(false), 2000);
						} catch {
							toast.error("Couldn’t copy: select the address instead.");
						}
					}}
				>
					{copied ? "Copied" : "Copy"}
				</Button>
			</div>
			{/* the steps of both assistants, folded: on the text column of the row above */}
			<Disclosure label="How to connect" className="py-1 pr-4 pl-16">
				<div className="flex flex-col gap-3 pb-3">
					<Steps
						name="Claude"
						steps={[
							"Settings, Connectors, Add custom connector.",
							`Paste the address, name it ${APP.name}.`,
							"Connect, then type your access code.",
						]}
					/>
					<Steps
						name="ChatGPT"
						steps={[
							"Settings, Apps & Connectors, Create (developer mode).",
							"Paste the address, authentication OAuth.",
							"Connect, then type your access code.",
						]}
					/>
				</div>
			</Disclosure>
		</SettingsCard>
	);
}
