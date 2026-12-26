// The tests that tap on a screen (src/**/*.spec.tsx): the rest runs with node --test.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [react()],
	test: {
		environment: "jsdom",
		include: ["src/**/*.spec.tsx"],
		// the log in memory, as under node --test
		env: { DATA_DIR: ":memory:", FOOD_SOURCE: "mock" },
		setupFiles: ["../../packages/app/tests/setup.ts"],
	},
});
