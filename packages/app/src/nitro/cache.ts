// The files that tell a phone a new version exists, and the pages, never come from a stale HTTP cache.

import { cachePlugin } from "@lifewright/platform/nitro";

export default cachePlugin();
