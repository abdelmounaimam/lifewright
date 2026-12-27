import { existsSync } from "node:fs";
import { join } from "node:path";

import { appConfig } from "@lifewright/app/vite";

// `pnpm dev` in a copy that is nobody's runs on the demo: there is a life to look at. A copy with a profile
// never gets it by default, here nor anywhere else. No effect on what a build writes.
const somebodys =
	process.env.LIFEWRIGHT_PROFILE ||
	existsSync(join(import.meta.dirname, "../../profile/profile.json"));
if (!somebodys && !process.env.ENABLE_BANKING_APP_ID)
	process.env.BANK_PROVIDER ??= "mock";

export default appConfig(import.meta.dirname);
