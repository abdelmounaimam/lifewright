// The door: an access code (ACCESS_CODES on the server) sets a signed cookie for 60 days. A link with
// ?invite=CODE signs in by itself.
// With Google sign-in on (the server says so), "Continue with Google" gives the same session to the
// label of an invited Google account (@lifewright/platform/google).

import { Button } from "@lifewright/ui/button";
import {
	Field,
	FieldDescription,
	FieldError,
	FieldGroup,
	FieldLabel,
} from "@lifewright/ui/field";
import { GoogleLogo } from "@lifewright/ui/google-logo";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
} from "@lifewright/ui/input-group";
import { ButtonAnchor } from "@lifewright/ui/link";
import { Spinner } from "@lifewright/ui/spinner";
import { ArrowRightIcon, KeyRoundIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { APP } from "../identity";
import { Logo } from "./logo";

export function AccessGate({
	onGranted,
	google = null,
	googleError = null,
	here = false,
}: {
	onGranted: () => void;
	/** Google sign-in, when the server has it on: a plain navigation to the flow */
	google?: { href: string } | null;
	/** why the last Google sign-in failed, from the address */
	googleError?: string | null;
	/** the app runs on this very computer */
	here?: boolean;
}) {
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const input = useRef<HTMLInputElement>(null);

	const submit = async (value: string) => {
		if (!value.trim()) return;
		setBusy(true);
		setError(null);
		const res = await fetch("/api/access", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ code: value.trim() }),
		}).catch(() => null);
		setBusy(false);
		if (res?.ok) {
			const url = new URL(window.location.href);
			url.searchParams.delete("invite");
			window.history.replaceState(
				null,
				"",
				url.pathname + url.search + url.hash,
			);
			onGranted();
		} else {
			const body = (await res?.json().catch(() => ({}))) as
				| { error?: string }
				| undefined;
			setError(body?.error ?? "Network error. Try again.");
		}
	};

	useEffect(() => {
		const invite = new URL(window.location.href).searchParams.get("invite");
		if (invite) {
			setCode(invite);
			void submit(invite);
		} else {
			// autoFocus does not survive hydration: focus once the page is interactive (not on a phone,
			// where it would throw the keyboard over the page)
			if (!window.matchMedia("(pointer: coarse)").matches)
				input.current?.focus();
		}
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount: the invite link is read a single time
	}, []);

	return (
		<main className="grid min-h-dvh place-items-center bg-background px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
			<div className="fade-in flex w-full max-w-sm flex-col gap-8">
				<div className="flex flex-col items-center gap-4 text-center">
					<Logo className="size-12" />
					<div className="flex flex-col gap-1.5">
						<h1 className="font-semibold text-2xl tracking-tight">
							{APP.name}
						</h1>
						<p className="text-balance text-muted-foreground text-sm leading-relaxed">
							{APP.tagline}
						</p>
					</div>
				</div>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void submit(code);
					}}
				>
					<FieldGroup>
						<Field>
							<FieldLabel htmlFor="access-code">Access code</FieldLabel>
							<InputGroup className="h-11">
								<InputGroupAddon>
									<KeyRoundIcon />
								</InputGroupAddon>
								<InputGroupInput
									ref={input}
									id="access-code"
									type="password"
									aria-describedby="access-help"
									value={code}
									onChange={(e) => setCode(e.target.value)}
									placeholder="Enter your code"
									autoComplete="current-password"
									aria-invalid={Boolean(error) || undefined}
									className="text-foreground"
								/>
							</InputGroup>
							{error ? (
								<FieldError id="access-help">{error}</FieldError>
							) : (
								<FieldDescription id="access-help">
									The code you were given for {APP.name}.
								</FieldDescription>
							)}
						</Field>
						<Button
							type="submit"
							size="lg"
							disabled={busy || !code.trim()}
							className="h-11 w-full"
						>
							{busy ? <Spinner data-icon="inline-start" /> : null}
							Continue
							{!busy ? <ArrowRightIcon data-icon="inline-end" /> : null}
						</Button>
					</FieldGroup>
				</form>
				{google ? (
					<div className="flex flex-col gap-6">
						<div className="flex items-center gap-3 text-muted-foreground text-sm">
							<span aria-hidden="true" className="h-px flex-1 bg-border" />
							or
							<span aria-hidden="true" className="h-px flex-1 bg-border" />
						</div>
						{/* a link, not a button: it navigates (with the Button's look) */}
						<ButtonAnchor
							href={google.href}
							variant="outline"
							size="lg"
							className="h-11 w-full"
						>
							<GoogleLogo />
							Continue with Google
						</ButtonAnchor>
					</div>
				) : null}
				{googleError ? (
					<p
						role="alert"
						className="text-balance text-center text-destructive text-sm"
					>
						{googleError}
					</p>
				) : null}
				<p className="text-balance text-center text-muted-foreground text-xs leading-relaxed">
					{here
						? "Private app. What you write in it is kept on this computer."
						: "Private app. What you write in it is kept on the server of its owner."}
				</p>
			</div>
		</main>
	);
}
