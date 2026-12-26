// What git runs before a push, from the copy that installGuard made: <remote name> <remote address>.

import { guardPush } from "./guard.ts";

let lines = "";
for await (const chunk of process.stdin) lines += String(chunk);
try {
	await guardPush(process.argv[3] ?? "", lines, process.cwd());
} catch (e) {
	console.error(e instanceof Error ? e.message : e);
	process.exitCode = 1;
}
