// Component tests of the ui package (src/**/*.spec.tsx), with ui-sdk's testing kit: `vp test run`.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [react()],
	test: {
		environment: "jsdom",
		include: ["src/**/*.spec.tsx"],
		setupFiles: ["./src/test/setup.ts"],
		// a busy computer draws slowly: a test is late there, not wrong
		testTimeout: 30_000,
		// CSS is not processed, except the theme read as text by page-header.spec.tsx (?raw)
		css: { include: [/theme\.css/] },
	},
});
