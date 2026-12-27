import { pageHead, Privacy } from "@lifewright/app/legal";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
	head: pageHead("Privacy"),
	component: () => (
		<Privacy>
			<p>
				Food searches and barcodes are sent to Open Food Facts to find packaged
				products. Nothing that identifies you goes with them. The photo of a
				barcode stays on your device: only its digits are used.
			</p>
		</Privacy>
	),
});
