/** Errors meant for the person (shown as is by the screens and the MCP tools). */
export class FinanceError extends Error {
	readonly code: "not_found" | "invalid" | "bank" | "rate_limited";
	constructor(code: FinanceError["code"], message: string) {
		super(message);
		this.name = "FinanceError";
		this.code = code;
	}
}
