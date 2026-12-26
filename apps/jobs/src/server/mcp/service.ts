// The service as the tools call it. parity.test.ts listens to what each tool calls on it.

import type { JobsService } from "#/jobs/contract";

import { jobsOf, type Me } from "../jobs.server";

let listener: ((method: string) => void) | null = null;
export const listenToCalls = (l: typeof listener) => {
	listener = l;
};

export function jobsFor(me: Me): JobsService {
	const jobs = jobsOf(me);
	const heard = listener;
	return heard
		? new Proxy(jobs, {
				get(target, key, receiver) {
					heard(String(key));
					return Reflect.get(target, key, receiver) as unknown;
				},
			})
		: jobs;
}
