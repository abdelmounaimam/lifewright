// What an app's src/env.server.ts needs to declare its own variables, next to the ones every app has.

/** For a variable that is a key: it works again when its line breaks were lost on the way. */
export { tidyPem } from "@lifewright/core/pem";
export { defineEnv, numberOr, text } from "@lifewright/platform/env";
