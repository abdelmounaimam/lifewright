import { storageKey } from "@lifewright/app/screen";

import { useKept } from "#/lib/stored";

const KEY = storageKey("friends-name");

/** The name friends see on a link, typed once and kept on this device. Empty: none is shown. */
export function useFriendsName() {
	const [name, setName] = useKept(() => {
		try {
			return localStorage.getItem(KEY) ?? "";
		} catch {
			return "";
		}
	}, "");
	const change = (next: string) => {
		setName(next);
		try {
			localStorage.setItem(KEY, next);
		} catch {
			// private mode: it lasts for this link
		}
	};
	return [name, change] as const;
}
