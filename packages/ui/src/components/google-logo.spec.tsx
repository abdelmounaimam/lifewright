// The Google mark inside a link styled as a button: the link keeps its text as its accessible name,
// the mark stays out of the accessibility tree.

import { render, screen } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import { GoogleLogo } from "./google-logo";
import { ButtonAnchor } from "./link";

test("the mark is decorative: the link is named by its text", () => {
	render(
		<ButtonAnchor href="/api/auth/google" variant="outline">
			<GoogleLogo />
			Continue with Google
		</ButtonAnchor>,
	);
	const link = screen.getByRole("link", { name: "Continue with Google" });
	expect(link.getAttribute("href")).toBe("/api/auth/google");
	const svg = link.querySelector("svg");
	expect(svg?.getAttribute("aria-hidden")).toBe("true");
	expect(svg?.getAttribute("class")).toContain("size-4");
});
