// What `pnpm install` runs in the root folder: the guard is there before the first push, whether or not a
// conversation or a command of lw came before it. An install never fails because of it.

import { guardAnyway } from "./guard.ts";

// a machine that builds has nothing personal, and is thrown away
if (!process.env.CI) {
	const problem = guardAnyway();
	if (problem) console.error(problem);
}
