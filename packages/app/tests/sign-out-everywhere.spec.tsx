// "Sign out everywhere" asks first, says what it did, and says when it did nothing.

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { SignOutEverywhere } from "../src/settings/sign-out-everywhere";

afterEach(() => vi.unstubAllGlobals());

const button = (name: string) => screen.getByRole("button", { name });

test("asked once, then every other device; a failure changes nothing and is said", async () => {
	const ask = vi.fn().mockRejectedValueOnce(new TypeError("offline"));
	ask.mockResolvedValue(new Response("{}"));
	vi.stubGlobal("fetch", ask);
	render(<SignOutEverywhere />);
	fireEvent.click(screen.getByText("Sign out everywhere"));
	expect(ask).not.toHaveBeenCalled();
	await screen.findByText(/ask your assistant for a new code/);

	fireEvent.click(button("Sign out everywhere"));
	await screen.findByText(/It could not be done/);

	fireEvent.click(button("Sign out everywhere"));
	await waitFor(() => expect(screen.queryByText("Cancel")).toBeNull());
	expect(ask).toHaveBeenLastCalledWith(
		"/api/access?everywhere",
		expect.objectContaining({ method: "DELETE" }),
	);
});
