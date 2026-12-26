// The chart (shadcn's chart on recharts): its config becomes per theme colour variables on the chart's
// box, the legend names each series by its config label, and the tooltip shows a series' label and
// value.

import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, test, vi } from "vite-plus/test";

import {
	Bar,
	BarChart,
	type ChartConfig,
	ChartContainer,
	ChartLegendContent,
	ChartTooltipContent,
} from "./chart";

// jsdom lays nothing out, so recharts' responsive box never gets a size and draws nothing: here it
// simply renders what it holds
vi.mock("recharts", async (importOriginal) => {
	const recharts = await importOriginal<typeof import("recharts")>();
	return {
		...recharts,
		ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
			<>{children}</>
		),
	};
});

const config = {
	saved: { label: "Saved", color: "var(--chart-1)" },
	spent: {
		label: "Spent",
		theme: { light: "var(--chart-4)", dark: "var(--chart-5)" },
	},
} satisfies ChartConfig;

const data = [
	{ month: "Oct", saved: 300, spent: 1200 },
	{ month: "Nov", saved: 250, spent: 1400 },
];

describe("chart", () => {
	test("is an empty box on the server, which has no size to draw it in", () => {
		const html = renderToString(
			<ChartContainer id="flow" config={config} className="h-52">
				<BarChart data={data}>
					<Bar dataKey="saved" />
				</BarChart>
			</ChartContainer>,
		);
		expect(html).toContain("h-52");
		expect(html).not.toContain("<svg");
	});

	test("writes each series' colour as a variable, for the light and the dark theme", () => {
		const { container } = render(
			<ChartContainer id="flow" config={config}>
				<BarChart data={data}>
					<Bar dataKey="saved" fill="var(--color-saved)" />
				</BarChart>
			</ChartContainer>,
		);
		const box = container.querySelector("[data-chart]");
		expect(box?.getAttribute("data-chart")).toBe("chart-flow");
		const css = container.querySelector("style")?.textContent ?? "";
		expect(css).toContain(
			" [data-chart=chart-flow] {\n  --color-saved: var(--chart-1);",
		);
		expect(css).toContain(
			".dark [data-chart=chart-flow] {\n  --color-saved: var(--chart-1);\n  --color-spent: var(--chart-5);",
		);
		expect(css).toContain("--color-spent: var(--chart-4);");
	});

	test("names each series of the legend by its label", () => {
		// the legend content alone, with the payload recharts gives it, inside the chart's config
		render(
			<ChartContainer config={config}>
				<ChartLegendContent
					payload={[
						{ value: "saved", dataKey: "saved", color: "var(--color-saved)" },
						{ value: "spent", dataKey: "spent", color: "var(--color-spent)" },
					]}
				/>
			</ChartContainer>,
		);
		expect(screen.getByText("Saved")).toBeTruthy();
		expect(screen.getByText("Spent")).toBeTruthy();
	});

	test("the tooltip shows the hovered series by label, with its value", () => {
		// the tooltip content alone, as recharts renders it for a hovered bar
		render(
			<ChartContainer config={config}>
				<ChartTooltipContent
					active
					label="Nov"
					payload={[
						{
							dataKey: "saved",
							name: "saved",
							value: 250,
							color: "var(--color-saved)",
							payload: data[1],
							graphicalItemId: "saved",
						},
					]}
				/>
			</ChartContainer>,
		);
		expect(screen.getByText("Nov")).toBeTruthy();
		expect(screen.getByText("Saved")).toBeTruthy();
		expect(screen.getByText((250).toLocaleString())).toBeTruthy();
	});
});
