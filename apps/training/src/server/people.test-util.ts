// The people of the server's tests, each with an access code, on the real app and a database in memory:
//
//   const { server, as, call } = await people("alice", "bob");
//   const { error, text } = await call("alice", "log_body", { weight: 58.3 });
//
// Called before the app is imported: the codes are read when it starts.

import { type Logbook, emptyLogbook } from "#/gym/types";

const codeOf = (label: string) => `code-${label}-123456`;

export async function people(...labels: string[]) {
	// oxlint-disable-next-line eslint/no-restricted-properties -- a test sets what the app will read
	process.env.ACCESS_CODES = labels
		.map((label) => `${label}:${codeOf(label)}`)
		.join(",");
	const { connectTools } = await import("@lifewright/app/testing");
	const { server } = await import("./app.server");
	const logbook = await import("./logbook.server");
	const db = await server.getDb();
	const read = (owner: string) => logbook.readLogbook(db, owner);
	const write = (owner: string, book: Logbook) =>
		logbook.writeLogbook(db, owner, book);
	return {
		server,
		db,
		read,
		write,
		/** Starts someone's logbook. */
		start: (owner: string, book: (empty: Logbook) => Logbook) =>
			write(owner, book(emptyLogbook())),
		/** One call of a tool by the assistant of `owner`. */
		call: async (
			owner: string,
			tool: string,
			args: Record<string, unknown> = {},
		) => {
			// the connector is made for each request
			const assistant = await connectTools(server, owner);
			const { error, out } = await assistant.call(tool, args);
			await assistant.close();
			return { error, text: out.join("\n") };
		},
		/** The session cookie of `owner`, as their browser sends it. */
		cookie: (owner: string) => {
			const issued = server.access.issue(codeOf(owner));
			if (!issued) throw new Error(`no code for ${owner}`);
			return issued.cookie.split(";")[0] ?? "";
		},
		close: () => server.closeDb(),
	};
}
