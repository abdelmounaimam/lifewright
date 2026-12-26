// What the address of a screen may hold. Anything else in it is ignored.

export const text = (value: unknown, max = 100) =>
	typeof value === "string" && value.length > 0 && value.length <= max
		? value
		: undefined;
