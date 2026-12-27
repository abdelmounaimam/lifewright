import { APP } from "@lifewright/app/screen";
import { type ReactNode, useEffect, useState } from "react";

import { HangerMark } from "#/components/generating-loader";

/** One short introduction per page load. The app is already there underneath it. */
export function LaunchScreen({ children }: { children: ReactNode }) {
	const [visible, setVisible] = useState(true);
	const [leaving, setLeaving] = useState(false);

	useEffect(() => {
		const reducedMotion = window.matchMedia(
			"(prefers-reduced-motion: reduce)",
		).matches;
		const reveal = window.setTimeout(
			() => setLeaving(true),
			reducedMotion ? 160 : 900,
		);
		// On its own clock: a slow answer never holds it.
		const finish = window.setTimeout(
			() => setVisible(false),
			reducedMotion ? 240 : 1100,
		);
		return () => {
			window.clearTimeout(reveal);
			window.clearTimeout(finish);
		};
	}, []);

	return (
		<>
			<div
				className="launch-content"
				inert={visible}
				aria-hidden={visible || undefined}
			>
				{children}
			</div>
			{visible && (
				<div
					className="launch-screen"
					data-leaving={leaving}
					role="status"
					aria-label={`Opening ${APP.name}`}
				>
					<div className="launch-lockup" aria-hidden="true">
						<div className="launch-symbol">
							<HangerMark className="size-34" />
						</div>
						<div className="launch-wordmark-window">
							<div className="launch-wordmark">
								<p className="wordmark text-center text-4xl whitespace-nowrap">
									{APP.name}
								</p>
							</div>
						</div>
					</div>
				</div>
			)}
		</>
	);
}
