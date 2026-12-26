// What an app's vite.config.ts needs from the ui package.
//
// ui-sdk ships one entry per component. Vite must pre-bundle them all when the dev server starts, or
// an entry first met while the app runs is bundled against another copy of React (dev only,
// "Invalid hook call"). Add an entry here when a component of this package imports a new one.
const entries = [
	"agent",
	"alert-dialog",
	"button",
	"carousel",
	"checkbox",
	"collapsible",
	"command",
	"dialog",
	"drawer",
	"file-input",
	"hover-card",
	"input",
	"label",
	"menu",
	"meter",
	"overlays",
	"primitive",
	"progress",
	"radio",
	"scroll-area",
	"select",
	"separator",
	"switch",
	"tabs",
	"textarea",
	"toast",
	"toggle",
	"tooltip",
];

/** Spread into `optimizeDeps.include` of the app's Vite config. */
export const uiOptimizeDeps: string[] = [
	"@lifewright/ui > @ui-sdk/core",
	...entries.map((entry) => `@lifewright/ui > @ui-sdk/react/${entry}`),
	// the conversation scroller's primitive (message-scroller.tsx)
	"@lifewright/ui > @shadcn/react/message-scroller",
];
