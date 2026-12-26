import { Terms, pageHead } from "@lifewright/app/legal";
import { Anchor } from "@lifewright/ui/link";
import { createFileRoute } from "@tanstack/react-router";

import { ATTRIBUTION } from "#/food/sources/attribution";

const link = "underline underline-offset-2";

export const Route = createFileRoute("/terms")({
	head: pageHead("Terms"),
	component: () => (
		<Terms>
			<p>
				Nutrition figures are estimates computed from what you log and from the
				food databases below. Labels and portions vary. They are guidance, not
				medical or dietary advice, and they do not cover illness, pregnancy or
				an eating disorder: ask a doctor or a dietitian.
			</p>
			<p>
				Packaged products come from{" "}
				<Anchor className={link} href={ATTRIBUTION.off.url}>
					{ATTRIBUTION.off.name}
				</Anchor>
				, available under the{" "}
				<Anchor className={link} href={ATTRIBUTION.off.licenseUrl}>
					Open Database License (ODbL)
				</Anchor>
				. Generic foods come from {ATTRIBUTION.ciqual.citation} (
				<Anchor className={link} href={ATTRIBUTION.ciqual.url}>
					source
				</Anchor>
				, DOI {ATTRIBUTION.ciqual.doi}, version of {ATTRIBUTION.ciqual.revision}
				), available under{" "}
				<Anchor className={link} href={ATTRIBUTION.ciqual.licenseUrl}>
					{ATTRIBUTION.ciqual.license}
				</Anchor>
				. The app keeps its names in French and English, its state and its main
				values.
			</p>
		</Terms>
	),
});
