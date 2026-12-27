// A person using the app, for its services: `server.as(owner)` gives one.

import type { Caller } from "@lifewright/app/server";

import type { tables } from "#/db/schema";

export type Me = Caller<typeof tables>;
