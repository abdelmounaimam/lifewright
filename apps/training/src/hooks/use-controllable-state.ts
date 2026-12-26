import { useCallback, useRef, useState } from "react";

// Radix's useControllableState, which the AI Elements parts were written against: the prop wins when
// given, else local state, and onChange hears every change of value.
export function useControllableState<T>({
	prop,
	defaultProp,
	onChange,
}: {
	prop?: T;
	defaultProp: T;
	onChange?: (value: T) => void;
}) {
	const [local, setLocal] = useState(defaultProp);
	const controlled = prop !== undefined;
	const value = controlled ? prop : local;
	const latest = useRef({ value, onChange, controlled });
	latest.current = { value, onChange, controlled };
	const setValue = useCallback((next: T | ((prev: T) => T)) => {
		const {
			value: prev,
			onChange: notify,
			controlled: isControlled,
		} = latest.current;
		const resolved =
			typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
		if (Object.is(resolved, prev)) return;
		if (!isControlled) setLocal(resolved);
		notify?.(resolved);
	}, []);
	return [value, setValue] as const;
}
