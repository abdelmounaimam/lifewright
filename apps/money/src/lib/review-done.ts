// "Done" for a month's review, remembered on this device (no server field for it): the review shows
// closed. Kept per owner: another person signed in on this device never sees it, and the owner finds it
// again when they sign back in.

import { storageKey } from "@lifewright/app/screen";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const doneKey = (month: string, owner: string) =>
	storageKey(`review-done:${encodeURIComponent(owner)}:${month}`);

function store(s?: Store | null): Store | null {
	if (s) return s;
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

export function readDone(
	month: string,
	owner: string | null,
	s?: Store | null,
): boolean {
	const st = store(s);
	if (!owner || !st) return false;
	try {
		return st.getItem(doneKey(month, owner)) === "1";
	} catch {
		return false;
	}
}

export function writeDone(
	month: string,
	owner: string | null,
	done: boolean,
	s?: Store | null,
) {
	const st = store(s);
	if (!owner || !st) return;
	try {
		if (done) st.setItem(doneKey(month, owner), "1");
		else st.removeItem(doneKey(month, owner));
	} catch {}
}
