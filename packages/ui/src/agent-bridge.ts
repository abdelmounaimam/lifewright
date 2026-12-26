// The ui-sdk agent bridge (https://ui-sdk.dev/docs/agents): an agent reads the app's ui-sdk components
// and calls their actions instead of clicking through the page. In production as well, for trying it:
// `window.agent.snapshot()`, `window.agent.act({ steps })` and `window.agent.query({ text })` in the
// console, and the same three tools in a browser that has WebMCP (document.modelContext).
// A step on anything marked data-agent-confirm asks the person first.

import {
	type AgentAction,
	createAgent,
	registerTools,
} from "@ui-sdk/react/agent";
import { useEffect } from "react";

type Bridge = ReturnType<typeof createAgent>;

declare global {
	interface Window {
		agent?: Bridge;
	}
}

const ask = (step: AgentAction) =>
	!step.confirm ||
	window.confirm(
		`An agent wants to ${step.action} “${step.label ?? step.ref}”: ${step.confirm}. Allow it?`,
	);

let bridge: Bridge | null = null;

export function AgentBridge() {
	useEffect(() => {
		bridge ??= createAgent({ allow: ask });
		window.agent = bridge;
		// the bridge already asked for marked steps: the browser's agent needs no second question
		return registerTools(bridge, { allow: () => true });
	}, []);
	return null;
}
