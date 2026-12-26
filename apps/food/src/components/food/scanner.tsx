// The scanner, inside the add sheet: the rear camera (getUserMedia), a frame read every 200 ms by the
// barcode reader (scan-engine.ts, loaded on open), a short vibration on the first valid code, then the
// product. The camera stops when the sheet closes, when the app goes to the background and after a
// read: no stream ever runs behind the user's back (an iOS PWA may refuse the next one otherwise).
// Fallbacks always on screen: type the number, or take a photo (decoded by the same reader). Codes
// that are not a food GTIN are ignored while scanning,
// with a hint saying why; an in-store code (a weighed item) stops and offers search by name. A typed
// number that fails says why under its own field, never in the camera box.

import { APP } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { FileInput, FileInputTrigger } from "@lifewright/ui/file-input";
import { InputBase } from "@lifewright/ui/input";
import { Spinner } from "@lifewright/ui/spinner";
import { Toggle } from "@lifewright/ui/toggle";
import { cn } from "@lifewright/ui/utils";
import { CameraIcon, FlashlightIcon, RotateCcwIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { parseScan } from "#/food/barcode";
import type { BarcodeResult } from "#/food/contract";

import { readErrorText, useFood, useOffline } from "./actions";
import { STORE_CODE_TEXT, scanFailureText } from "./ops";

/** The photo picker holds nothing: each choice is read once and dropped. */
const NO_FILES: File[] = [];

type Phase =
	| { k: "starting" }
	| { k: "live"; torch: boolean | null }
	| { k: "denied" }
	| { k: "nocamera" }
	| { k: "looking"; code: string }
	| {
			k: "message";
			text: string;
			code: string | null;
			retry: boolean;
			/** Open Food Facts down: add it another way (from the label, quick add) */
			down?: boolean;
	  };

/** A typed number that failed: what to say, and the code when Open Food Facts is down. */
type ManualFail = { text: string; downCode: string | null };

const READ_EVERY_MS = 200;

export function Scanner({
	onResult,
	onSearch,
	onLabel,
	onQuick,
}: {
	/** a product found, incomplete or unknown: the sheet opens the product or the label form */
	onResult: (r: BarcodeResult) => void;
	/** a store code: back to search by name */
	onSearch: () => void;
	/** Open Food Facts down: type it from the label */
	onLabel: (barcode: string | null) => void;
	/** Open Food Facts down: log the kcal by hand */
	onQuick: () => void;
}) {
	const svc = useFood();
	const offline = useOffline();
	const video = useRef<HTMLVideoElement>(null);
	const stream = useRef<MediaStream | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const alive = useRef(true);
	const [phase, setPhase] = useState<Phase>({ k: "starting" });
	const phaseRef = useRef(phase);
	phaseRef.current = phase;
	const [hint, setHint] = useState<string | null>(null);
	const [manual, setManual] = useState("");
	const [manualFail, setManualFail] = useState<ManualFail | null>(null);
	const manualError = manualFail?.text ?? null;
	// a store code or Open Food Facts down is guidance, not a typing mistake: neutral ink
	const manualNeutral =
		manualError === STORE_CODE_TEXT || Boolean(manualFail?.downCode);
	const setManualError = (text: string | null) =>
		setManualFail(text === null ? null : { text, downCode: null });
	const [manualBusy, setManualBusy] = useState(false);
	const manualId = useId();
	const manualErrorId = useId();

	const stop = useCallback(() => {
		clearTimeout(timer.current);
		for (const t of stream.current?.getTracks() ?? []) t.stop();
		stream.current = null;
		if (video.current) video.current.srcObject = null;
	}, []);

	/** What a lookup that cannot open a product says, and whether scanning again makes sense. */
	const failure = useCallback(
		(
			r: Exclude<
				BarcodeResult,
				{ status: "found" | "incomplete" | "not_found" }
			>,
		) => {
			switch (r.status) {
				case "store_code":
					return {
						text: STORE_CODE_TEXT,
						code: r.barcode,
						retry: false,
						down: false,
					};
				case "invalid":
					return {
						text: "Not a product barcode.",
						code: null,
						retry: true,
						down: false,
					};
				case "unavailable":
					return {
						text: navigator.onLine
							? "Open Food Facts is not answering. Try again or add it from the label."
							: "Offline, and this product wasn’t scanned on this device before.",
						code: r.barcode,
						retry: true,
						down: true,
					};
			}
		},
		[],
	);

	/** A code read by the camera or a photo: the answer shows in the camera box. */
	const lookup = useCallback(
		async (raw: string, format?: string) => {
			const parsed = parseScan(raw, format);
			if (!parsed.ok) {
				stop();
				setPhase({
					k: "message",
					text: scanFailureText(parsed.reason),
					code: parsed.reason === "store_code" ? parsed.gtin : null,
					retry: parsed.reason !== "store_code",
				});
				return;
			}
			stop();
			setPhase({ k: "looking", code: parsed.gtin });
			try {
				const r = await svc.lookupBarcode(raw);
				if (!alive.current) return;
				if (
					r.status === "found" ||
					r.status === "incomplete" ||
					r.status === "not_found"
				) {
					onResult(r);
					return;
				}
				setPhase({ k: "message", ...failure(r) });
			} catch (e) {
				if (!alive.current) return;
				setPhase({
					k: "message",
					text: readErrorText(e),
					code: parsed.gtin,
					retry: true,
				});
			}
		},
		[svc, onResult, stop, failure],
	);

	/** A typed number: the camera keeps running, and a failure says why under the field. */
	const lookupTyped = async (raw: string) => {
		const parsed = parseScan(raw);
		if (!parsed.ok) {
			setManualError(scanFailureText(parsed.reason));
			return;
		}
		setManualError(null);
		setManualBusy(true);
		try {
			const r = await svc.lookupBarcode(raw);
			if (!alive.current) return;
			if (
				r.status === "found" ||
				r.status === "incomplete" ||
				r.status === "not_found"
			) {
				onResult(r);
				return;
			}
			const f = failure(r);
			setManualFail({ text: f.text, downCode: f.down ? f.code : null });
		} catch (e) {
			if (alive.current) setManualError(readErrorText(e));
		} finally {
			if (alive.current) setManualBusy(false);
		}
	};

	const start = useCallback(async () => {
		stop();
		setHint(null);
		if (!navigator.mediaDevices?.getUserMedia) {
			setPhase({ k: "nocamera" });
			return;
		}
		setPhase({ k: "starting" });
		let s: MediaStream;
		try {
			s = await navigator.mediaDevices.getUserMedia({
				video: {
					facingMode: { ideal: "environment" },
					width: { ideal: 1280 },
					height: { ideal: 720 },
				},
				audio: false,
			});
		} catch (e) {
			if (!alive.current) return;
			const name = e instanceof DOMException ? e.name : "";
			setPhase({
				k:
					name === "NotAllowedError" || name === "SecurityError"
						? "denied"
						: "nocamera",
			});
			return;
		}
		if (!alive.current || document.visibilityState === "hidden") {
			for (const t of s.getTracks()) t.stop();
			return;
		}
		stream.current = s;
		const v = video.current;
		if (v) {
			v.srcObject = s;
			await v.play().catch(() => {});
		}
		const track = s.getVideoTracks()[0];
		const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
		setPhase({ k: "live", torch: caps.torch ? false : null });
		let reader: Awaited<ReturnType<typeof import("./scan-engine").detector>>;
		try {
			reader = await (await import("./scan-engine")).detector();
		} catch {
			if (!alive.current) return;
			stop();
			setPhase({
				k: "message",
				text: "The scanner couldn’t start. Type the number instead.",
				code: null,
				retry: true,
			});
			return;
		}
		const tick = async () => {
			if (!alive.current || stream.current !== s) return;
			const el = video.current;
			if (el && el.readyState >= 2) {
				try {
					const found = await reader.detect(el);
					for (const b of found) {
						const parsed = parseScan(b.rawValue, b.format);
						// a product, or an in-store code (stop and say to search by name)
						if (parsed.ok || parsed.reason === "store_code") {
							navigator.vibrate?.(40);
							void lookup(b.rawValue, b.format);
							return;
						}
						setHint(
							parsed.reason === "not_food" ||
								parsed.reason === "not_consumer_unit"
								? scanFailureText(parsed.reason)
								: "Not a product barcode. Aim at the EAN under the pack.",
						);
					}
				} catch {}
			}
			timer.current = setTimeout(tick, READ_EVERY_MS);
		};
		timer.current = setTimeout(tick, READ_EVERY_MS);
	}, [stop, lookup]);

	useEffect(() => {
		alive.current = true;
		void start();
		const onVis = () => {
			if (document.visibilityState === "hidden") stop();
			else if (
				stream.current === null &&
				(phaseRef.current.k === "live" || phaseRef.current.k === "starting")
			)
				void start();
		};
		document.addEventListener("visibilitychange", onVis);
		return () => {
			alive.current = false;
			document.removeEventListener("visibilitychange", onVis);
			stop();
		};
	}, [start, stop]);

	const toggleTorch = async () => {
		if (phase.k !== "live" || phase.torch === null) return;
		const track = stream.current?.getVideoTracks()[0];
		const on = !phase.torch;
		try {
			await track?.applyConstraints({
				advanced: [{ torch: on } as MediaTrackConstraintSet],
			});
			setPhase({ k: "live", torch: on });
		} catch {}
	};

	const fromPhoto = async (file: File | undefined) => {
		if (!file) return;
		stop();
		setPhase({ k: "looking", code: "" });
		try {
			const reader = await (await import("./scan-engine")).detector();
			const bitmap = await createImageBitmap(file);
			const found = await reader.detect(bitmap);
			bitmap.close?.();
			const hit = found.find((b) => {
				const p = parseScan(b.rawValue, b.format);
				return p.ok || p.reason === "store_code";
			});
			if (hit) {
				navigator.vibrate?.(40);
				await lookup(hit.rawValue, hit.format);
				return;
			}
			setPhase({
				k: "message",
				text: "No barcode found in the photo. Try closer, or type the number.",
				code: null,
				retry: true,
			});
		} catch {
			setPhase({
				k: "message",
				text: "That photo couldn’t be read. Type the number instead.",
				code: null,
				retry: true,
			});
		}
	};

	const showVideo = phase.k === "live" || phase.k === "starting";
	return (
		<div className="flex flex-col gap-4">
			<div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-black">
				<video
					ref={video}
					playsInline
					muted
					autoPlay
					aria-label="Camera"
					className={cn(
						"absolute inset-0 size-full object-cover",
						!showVideo && "invisible",
					)}
				/>
				{showVideo ? (
					<>
						{/* the aiming frame: a wide box, the barcode's shape */}
						<div
							aria-hidden="true"
							className="absolute inset-x-[12%] top-1/2 h-[38%] -translate-y-1/2 rounded-2xl shadow-[0_0_0_100vmax_rgb(0_0_0/0.35)] ring-2 ring-white/90"
						/>
						{phase.k === "starting" ? (
							<div className="absolute inset-0 grid place-items-center text-white">
								<Spinner />
							</div>
						) : null}
						{phase.k === "live" && phase.torch !== null ? (
							<Toggle
								aria-label={phase.torch ? "Torch off" : "Torch on"}
								pressed={phase.torch}
								onPressedChange={() => void toggleTorch()}
								className={cn(
									"absolute right-2 bottom-2 grid size-11 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white",
									phase.torch
										? "bg-white text-black"
										: "bg-black/50 text-white",
								)}
							>
								<FlashlightIcon className="size-5" aria-hidden="true" />
							</Toggle>
						) : null}
					</>
				) : (
					<div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-white">
						{phase.k === "looking" ? (
							<>
								<Spinner />
								<p className="amount text-body">
									{phase.code
										? `Looking up ${phase.code}`
										: "Reading the photo"}
								</p>
							</>
						) : phase.k === "denied" ? (
							<p className="text-balance text-body">
								Camera access is off. Allow the camera for {APP.name} in your
								settings, or type the number below.
							</p>
						) : phase.k === "nocamera" ? (
							<p className="text-balance text-body">
								No camera available here. Type the number or use a photo.
							</p>
						) : phase.k === "message" ? (
							<p className="text-balance text-body">{phase.text}</p>
						) : null}
					</div>
				)}
			</div>

			<p aria-live="polite" className="min-h-5 text-meta text-muted-foreground">
				{phase.k === "live"
					? (hint ?? "Aim at the barcode. It reads by itself.")
					: offline && phase.k !== "looking"
						? "Offline: only products scanned before can open."
						: ""}
			</p>

			{phase.k === "message" && phase.down ? (
				// Open Food Facts down: the ways that still work first, scanning again last
				<div className="flex flex-wrap gap-2">
					<Button
						variant="outline"
						size="lg"
						onClick={() => onLabel(phase.code)}
					>
						Add from the label
					</Button>
					<Button variant="outline" size="lg" onClick={onQuick}>
						Quick add
					</Button>
					<Button variant="quiet" size="lg" onClick={() => void start()}>
						<RotateCcwIcon data-icon="inline-start" />
						Scan again
					</Button>
				</div>
			) : phase.k === "message" ? (
				<div className="flex flex-wrap gap-2">
					{phase.retry ? (
						<Button variant="outline" size="lg" onClick={() => void start()}>
							<RotateCcwIcon data-icon="inline-start" />
							Scan again
						</Button>
					) : (
						<Button variant="outline" size="lg" onClick={onSearch}>
							Search by name
						</Button>
					)}
					{phase.code && phase.retry ? (
						<Button
							variant="quiet"
							size="lg"
							onClick={() => onLabel(phase.code)}
						>
							Add from the label
						</Button>
					) : null}
				</div>
			) : phase.k === "denied" || phase.k === "nocamera" ? (
				<Button
					variant="outline"
					size="lg"
					className="self-start"
					onClick={() => void start()}
				>
					<RotateCcwIcon data-icon="inline-start" />
					Try the camera again
				</Button>
			) : null}

			<form
				className="flex flex-col gap-1.5"
				onSubmit={(e) => {
					e.preventDefault();
					if (manual.trim()) void lookupTyped(manual.trim());
				}}
			>
				<label htmlFor={manualId} className="font-medium text-body">
					Or type the number
				</label>
				<div className="flex gap-2">
					<InputBase
						id={manualId}
						type="text"
						inputMode="numeric"
						autoComplete="off"
						enterKeyHint="search"
						placeholder="13 digits"
						value={manual}
						onChange={(e) => {
							setManual(e.target.value.replace(/[^\d\s]/g, ""));
							setManualError(null);
						}}
						aria-invalid={manualError && !manualNeutral ? true : undefined}
						aria-describedby={manualError ? manualErrorId : undefined}
						className="amount h-11 min-w-0 flex-1 rounded-xl border border-input bg-card px-3 text-base outline-none placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 dark:bg-input/30 aria-invalid:border-negative"
					/>
					<Button
						type="submit"
						variant="outline"
						size="lg"
						className="h-11"
						disabled={
							manual.replace(/\D/g, "").length < 8 ||
							phase.k === "looking" ||
							manualBusy
						}
					>
						{manualBusy ? <Spinner className="size-4" /> : null}
						Look up
					</Button>
				</div>
				{manualError ? (
					<p
						id={manualErrorId}
						role={manualNeutral ? "status" : "alert"}
						className={cn(
							"text-pretty text-meta",
							manualNeutral ? "text-muted-foreground" : "text-negative",
						)}
					>
						{manualError}
					</p>
				) : null}
				{manualFail?.downCode ? (
					// Open Food Facts down: the number typed goes with them to the label form
					<div className="flex flex-wrap items-center gap-x-1">
						<Button
							type="button"
							variant="quiet"
							size="sm"
							className="-ml-2.5 min-h-11 pointer-coarse:-ml-3.5"
							onClick={() => onLabel(manualFail.downCode)}
						>
							Add from the label
						</Button>
						<Button
							type="button"
							variant="quiet"
							size="sm"
							className="min-h-11"
							onClick={onQuick}
						>
							Quick add
						</Button>
					</div>
				) : null}
				{manualError === STORE_CODE_TEXT ? (
					<Button
						type="button"
						variant="quiet"
						size="sm"
						className="-ml-2.5 self-start pointer-coarse:-ml-3.5"
						onClick={onSearch}
					>
						Search by name
					</Button>
				) : null}
			</form>

			<div>
				{/* unnamed, it empties its native input after each choice: the same photo can be picked again */}
				<FileInput
					accept="image/*"
					capture="environment"
					value={NO_FILES}
					onValueChange={(files) => void fromPhoto(files[0])}
				>
					<FileInputTrigger className="pressable -ml-3 inline-flex h-11 cursor-pointer items-center gap-2 rounded-full px-3 font-medium text-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-primary-strong">
						<CameraIcon className="size-4" aria-hidden="true" />
						Use a photo instead
					</FileInputTrigger>
				</FileInput>
			</div>
		</div>
	);
}
