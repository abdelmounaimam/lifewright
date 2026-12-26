// What the card says of the computer's work: quiet when all is well, plain when it is not.

import type { LastRun } from "@lifewright/core/worker";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import { ComputerCard, computerSays } from "../src/client/computer-card";

const NOW = Date.parse("2026-04-09T12:00:00Z");
const run = (more: Partial<LastRun> = {}): LastRun => ({
	id: "1",
	lookedAt: "2026-04-09T09:00:00Z",
	endedAt: "2026-04-09T09:01:00Z",
	ok: true,
	problem: null,
	sources: [{ name: "Homes", ok: true, found: 214, problem: null }],
	counts: { seen: 214, before: 200, kept: 6, waiting: 0, leftOut: {} },
	lastGoodAt: "2026-04-09T09:00:00Z",
	staleAfterHours: 24,
	...more,
});

test("all is well, a silent source, an old run, a failed one, none", () => {
	expect(computerSays(run(), NOW)).toEqual({
		text: "Looked 3 hours ago. 214 seen, 6 new.",
		wrong: false,
	});
	const quiet = run({ counts: { ...run().counts, kept: 0 } });
	expect(computerSays(quiet, NOW).text).toContain("214 seen, nothing new.");
	const silent = computerSays(
		run({ sources: [{ name: "Flats", ok: false, found: 0, problem: "503" }] }),
		NOW,
	);
	expect(silent.text).toContain("Flats did not answer.");
	expect(silent.wrong).toBe(true);
	const old = computerSays(run(), NOW + 3 * 86_400_000);
	expect(old.text).toMatch(/^Looked 3 days ago\..*is your computer on\?$/);
	expect(old.wrong).toBe(true);
	const failed = computerSays(run({ ok: false, problem: "secret" }), NOW);
	expect(failed.text).toBe(
		"The last look failed, 2 hours ago. What is here is from 3 hours ago. Your assistant can say why.",
	);
	expect(computerSays(null, NOW).wrong).toBe(false);
});

test("the card shows it", () => {
	render(<ComputerCard run={null} />);
	expect(screen.getByText("Your computer has not looked yet.")).toBeTruthy();
});
