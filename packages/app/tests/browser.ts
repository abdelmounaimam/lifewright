// What a browser keeps, faked: Cache Storage and localStorage, set on globalThis for a test.

type Stored = { body: string; headers: [string, string][] };

const g = globalThis as Record<string, unknown>;
const pathOf = (r: string | { url: string }) =>
	new URL(typeof r === "string" ? r : r.url, "http://x").pathname;

export function fakeCaches() {
	const named = new Map<string, Map<string, Stored>>();
	const open = async (name: string) => {
		const store = named.get(name) ?? new Map<string, Stored>();
		named.set(name, store);
		return {
			put: async (r: string | { url: string }, res: Response) => {
				store.set(pathOf(r), {
					body: await res.text(),
					headers: [...res.headers],
				});
			},
			match: async (r: string | { url: string }) => {
				const hit = store.get(pathOf(r));
				return hit && new Response(hit.body, { headers: hit.headers });
			},
			keys: async () =>
				[...store.keys()].map((path) => ({ url: `http://x${path}` })),
			delete: async (r: string | { url: string }) => store.delete(pathOf(r)),
		};
	};
	return {
		named,
		/** the paths kept under a name */
		paths: (name: string) => [...(named.get(name)?.keys() ?? [])].sort(),
		text: (name: string, path: string) => named.get(name)?.get(path)?.body,
		api: {
			open,
			keys: async () => [...named.keys()],
			delete: async (name: string) => named.delete(name),
			match: async () => undefined,
		},
	};
}

export function fakeBrowser() {
	const caches = fakeCaches();
	const storage = new Map<string, string>();
	g.window = g;
	g.caches = caches.api;
	g.localStorage = {
		getItem: (k: string) => storage.get(k) ?? null,
		setItem: (k: string, v: string) => void storage.set(k, String(v)),
		removeItem: (k: string) => void storage.delete(k),
	};
	return {
		caches,
		storage,
		close: () => {
			delete g.window;
			delete g.caches;
			delete g.localStorage;
		},
	};
}

/** Lets the copies a read keeps in the background be written. */
export const settle = async () => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

export const offline = async (): Promise<never> => {
	throw new TypeError("Failed to fetch");
};
