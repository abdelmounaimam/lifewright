// The app's own environment variables, next to the ones every app has. The one file that reads the
// environment. Example: DAILY_LIMIT: numberOr(100), then appEnv.get("DAILY_LIMIT") is a number.

import { defineEnv } from "@lifewright/app/env";

export const appEnv = defineEnv({});
