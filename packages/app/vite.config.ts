// The component tests of the frame (tests/**/*.spec.tsx): `vp test run`. The rest runs with node --test.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [react()],
	test: {
		environment: "jsdom",
		include: ["tests/**/*.spec.tsx"],
		setupFiles: ["./tests/setup.ts"],
	},
});
