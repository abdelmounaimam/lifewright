# @lifewright/ui, the guide for an agent

Every interface component of the apps, built on ui-sdk (`@ui-sdk/react`, beta). Apps write no control of their own and never import ui-sdk or recharts: they import from here, and the lint refuses the rest. Read this before changing the package or building a screen.

The package is consumed as source: no build. The file name is the import path (`src/components/button.tsx` is `@lifewright/ui/button`).

## Map
| Path | What it is | Import |
|---|---|---|
| `src/components/<name>.tsx` | one component family per file | `@lifewright/ui/<name>` |
| `src/lib/utils.ts` | `cn()`, merges Tailwind classes | `/utils` |
| `src/theme.css` | the base theme: every shared token, light and dark, and its Tailwind mapping | by `styles.css` |
| `src/styles.css` | ui-sdk's CSS layer, the theme, the package's Tailwind sources | `/styles.css` |
| `src/shell.css` | measures and surfaces of the frame (`--tabbar-space`, `--sidebar-w`, `glass`, `veil`, `pressable`) | `/shell.css`, right after Tailwind |
| `src/keyboard.ts` | `watchKeyboard`: the phone's keyboard in `--vv-top`, `--vv-h` and `data-keyboard` (the `kb:` variant) | `/keyboard` |
| `src/hooks.ts` | `useMedia`, `useDesktop`, `useIsApple`, `useLast` (what was shown, while its sheet slides away), `useContentHeight` | `/hooks` |
| `src/agent-bridge.ts` | ui-sdk's agent bridge (`window.agent`, WebMCP) | `/agent-bridge` |
| `vite.ts` | `uiOptimizeDeps`, for an app's `vite.config.ts` | `/vite` |
| `src/**/*.spec.tsx`, `src/test/setup.ts` | the tests | none |

`plain-props.ts` and `portal.ts` are internal.

## Theme and accent
- An app sets one variable, `--accent-hue` in `:root`: the primary colour, its shades, the focus ring and the first charts follow, in light and dark.
- An accent that does not follow the formula redefines `--primary` and `--primary-strong` **in `:root` and in `.dark`**. The app's `:root` comes after the theme's `.dark`: a value set only in `:root` also wins in dark.
- Green, amber and red mean a state (on track, close to a limit, over), never decoration.
- A token only one app needs is declared in that app's stylesheet. No component here uses one.

## What there is
Search here first; the head of each file says how to use it.

- **Controls**: `button` (`Button`, with a `quiet` variant for bar actions, and `ButtonBase` without style), `link` (`Link`, `Anchor`, `ButtonLink`, `ButtonAnchor`), `input`, `textarea`, `input-group`, `field`, `label`, `select`, `checkbox`, `radio-group`, `switch` (`SwitchControl` is the styled one), `toggle`, `file-input`, `button-group`.
- **A form**: `form` (`FormField`, the look of a field in `fieldClass` and `areaClass`, `useFieldErrors` for the first field to correct, `HiddenSubmit`), `number-input` (a number with its unit, on the decimal keypad), `select-field` (one of many, drawn like a field).
- **Choosing**: `segmented` (one of a few, always one chosen), `toggle-group` (`ToggleGroup`: pressing the chosen one clears it; `ToggleGroupMultiple`: several at once).
- **Tabs**: `screen-tabs` (the views of a screen, kept in the address), `nav-tabs` (tabs that are pages), `tabs` (the views of one block).
- **Over the page**: `responsive-sheet` (a drawer from the bottom on a phone, a panel on the right from 1024 px; `dirty` asks before closing; a form inside it gives its button with `SheetFoot` and says `useUnsaved` when something typed would be lost, with nothing to hand down), `sheet-skeleton`, `dialog`, `alert-dialog`, `dropdown-menu`, `tooltip`, `hover-card`, `command`, `sonner` (`toast`, `Toaster`).
- **Data**: `data-table` (sort, search, facets, pages), `chart` (`ChartContainer` and recharts' parts, colours from `--chart-1` to `--chart-5`), `meter` (a measure in a known range), `progress` (work moving forward), `steps` (how many reached each named step, and the part of the one before), `figure-map` (a drawing whose regions are real buttons), `pace-meter` (what is used of a plan, with where the pace leads), `figure` (a number with its name), `status-pill` (a state in a word, an icon and its colour; `StatusDot`, and `STATUS` for a drawing of its own), `badge` (a plain fact), `kbd`.
- **Blocks**: `page` (`PageBody`, `Grid`, `MainAside`, `Section`), `card`, `rows` (`RowsCard`, `RowList`, `OpenRow`, `RowTile`: the lists of every screen), `well` (`Well`, `Part`, `Line`: what a sheet is made of inside), `disclosure` (a title that opens), `alert` (`caution` and `negative` are a note in the page), `empty-state`, `skeleton`, `spinner`, `separator`, `collapsible`, `scroll-area`, `aspect-ratio`, `carousel`, `message-scroller` (a conversation that follows its end), `message` (one turn of it), `composer` (its message box; `ComposerProvider` holds the text), `google-logo`.
- **Frame**: `app-shell`, `page-header`, `page-skeleton`, `app-router`, `section-prefetch`, `live-refresh`.

## The frame
`AppShell` draws the sidebar from 1024 px and a floating tab bar below, scrolls the page inside `#page-scroll`, handles the safe areas, moves focus to the title of each new screen, loads the sections ahead and follows live changes. The app gives it everything: sections (`nav`, written as `NAV` in `src/routes/_app.tsx`), name, logo, signed in label, time zone. The props are documented in `app-shell.tsx`.

- **Whatever stands above the tab bar uses `--tabbar-space`**, never the height of the bar plus the safe area: that is counted already.
- `dock` holds content above the tab bar (its height is in `--dock-h`); `fill` gives a screen the whole height to scroll its own boxes, as a conversation does; `after` takes a bridge without interface.
- `ShellNavItem.to` has the router's own type, so each app's sections are checked against its routes. Do not widen it to `string`.
- `PageHeader` titles use `text-title` under 380 px and `text-page` above, so a title like "September 2026" fits next to three 44 px buttons. `page-header.spec.tsx` checks it.
- The return link of `PageHeader` is read only after hydration, since the server does not know the history.

### Instant navigation
A tap on a tab shows the next page at once: its content when it is loaded, its skeleton otherwise.

- The router spreads `routerDefaults` and goes through `instantNavigation(router)`. A page that only changes its search params keeps its screen: a skeleton would blank what is being read.
- **Each section has a `pendingComponent` shaped like its page** (`PageSkeleton`, with `kind`, or its own shape as `children`).
- **No route sets `pendingMs` or `pendingMinMs`**: the wait would come back.
- **No route file keeps a `let` or `var` of its own**: the router splits a route in several bundles, and each gets its own copy.
- Data read outside the route loaders is given to `AppShell` as `prefetch`. `prefetchAfter` holds it back until the first screen has its data.
- `tools/instant-tabs/instant-tabs.test.mjs` checks the router, the skeletons, the route files and the prefetch in the sources of every app. It finds the sections in the app's `src/routes/_app.tsx`.

### Live refresh
`AppShell live={{ url, refresh?, onRefused? }}`, a constant object, reads the screen's data again when the server says it changed (`packages/platform/AGENTS.md`, Live screens). Without `refresh`, it runs the route loaders again. `onRefused` is where the app checks that someone is still signed in.

## Rules
- **Nothing that belongs to one app**: no app name, route, storage key or product text.
- **No data access and no network call**: a component receives everything through its props. The frame's prefetch and live stream use only the addresses the app gives.
- **Every control has an accessible name**: visible text, a label or `aria-label`. Screen readers, the agent bridge and the interaction scripts find it by that name. A destructive action carries `data-agent-confirm="what it does"`.
- Colours, radii and type come from the theme (`bg-primary`, `rounded-lg`, `text-meta`), never from a literal value.
- A change of exports, props or classes reaches every app: check each one that uses the component.

## Add or change a component
1. Look for one that exists; a variant is often enough.
2. Build on the matching ui-sdk component. Its documentation is local: `node_modules/@ui-sdk/react/docs/` (`llms.txt` first, then `components/<name>.md`).
3. One file in `src/components/`, lower case with hyphens, named exports only. Variants with `class-variance-authority`, classes through `cn()`.
4. A new ui-sdk entry (`@ui-sdk/react/<entry>`) joins the list in `vite.ts`. Otherwise the dev server bundles it against a second copy of React and fails with "Invalid hook call".
5. A test in `<name>.spec.tsx` with ui-sdk's kit: `checkPattern` covers the ARIA pattern and the keyboard. Test imports come from `vite-plus/test`.

## Pitfalls
- **ui-sdk parts keep their own `data-slot`.** A CSS selector on the wrapper's `data-slot` breaks without a word.
- **Read states on data attributes**: `data-highlighted`, `data-open`, `data-selected`, `data-checked`, `data-disabled`. Radios and checkboxes have no hidden `<input>` and no `disabled` attribute, so `has-[:checked]` and `disabled:` never match.
- A popup rendered in place inherits the typography around it; give it a `container`.
- `cn()` knows the theme's type scale. A new text size goes in `src/lib/utils.ts` too, or tailwind-merge takes `text-meta` for a colour and drops it.
- `Segmented` is a radio group: its role is `radiogroup`, not `group`.
- `ScreenTabPanel` with `desktop="grid"` puts no gap between its cards: the screen passes `flex min-w-0 flex-col gap-4`.
- Tabs under a title stick through `pinned-band`. Do not make the track itself sticky: its fill is almost transparent in dark, and the content shows through.
- `Carousel` keeps its own page and follows `page` after the render. Passing `page` straight to ui-sdk made each swipe spring back a little, since it takes a change for refused until React answers.
- A sheet mounted already open appears without sliding. Mount it closed, then open it.
- `Label` sets its text size; a size class of the app that tailwind-merge does not know may lose against it.
- To hide a `Progress` from the eye, wrap it in `<span className="sr-only">`: its own `relative` wins over `sr-only`.
- A chart is drawn in the browser only: the server sends its empty box, so give it a height.
- recharts draws nothing under jsdom, which has no layout: `chart.spec.tsx` shows how to replace `ResponsiveContainer`.
- **Never drive a page that has a `ResponsiveSheet` under Playwright's fake clock** (`page.clock`). It fakes `performance.now()` but not the animation timeline, so the sheet waits below the screen for seconds while the accessibility tree says it is there. Use `tools/screens/browser-clock.mjs`, and `opens()` of `tools/interactions` to prove a sheet comes on time.

## Test
- This package: `pnpm --filter @lifewright/ui test` and `typecheck`. The whole workspace: `pnpm verify`.
- jsdom sees names, roles and keys, not layout. A visible change is proven in a browser, on an app: captures before and after (`tools/screens/README.md`), and what a person does (`tools/interactions/README.md`).
