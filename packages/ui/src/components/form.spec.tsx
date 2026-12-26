// A form: the first field to correct is found, marked and said, and Enter submits though the button that
// is seen is elsewhere.

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { settle } from "@ui-sdk/core/testing";
import { useState } from "react";
import { expect, test, vi } from "vite-plus/test";

import {
	areaClass,
	fieldClass,
	FormField,
	HiddenSubmit,
	invalidProps,
	useFieldErrors,
} from "./form";
import { InputBase } from "./input";
import { NumberInput } from "./number-input";
import { SelectField } from "./select-field";

function Form({ onSave }: { onSave: () => void }) {
	const { formRef, errors, check, clear } = useFieldErrors<"name" | "size">();
	const [name, setName] = useState("");
	const [size, setSize] = useState("");
	return (
		<form
			ref={formRef}
			onSubmit={(e) => {
				e.preventDefault();
				if (check({ size: !size && "How big?", name: !name && "A name" }))
					onSave();
			}}
		>
			<FormField htmlFor="name" label="Name" error={errors.name}>
				<InputBase
					id="name"
					value={name}
					onChange={(e) => {
						setName(e.target.value);
						clear("name");
					}}
					{...invalidProps("name", errors.name)}
				/>
			</FormField>
			<FormField htmlFor="size" label="Size" error={errors.size} hint="Whole">
				<NumberInput
					id="size"
					unit="g"
					value={size}
					onChange={setSize}
					invalid={!!errors.size}
				/>
			</FormField>
			<HiddenSubmit />
		</form>
	);
}

test("goes to the first wrong field of the page, and Enter submits", async () => {
	const user = userEvent.setup();
	const onSave = vi.fn();
	render(<Form onSave={onSave} />);
	await user.type(screen.getByLabelText("Size"), "{Enter}");
	await vi.waitFor(() =>
		expect(document.activeElement).toBe(screen.getByLabelText("Name")),
	);
	const name = screen.getByLabelText("Name");
	expect(name.getAttribute("aria-invalid")).toBe("true");
	expect(name.getAttribute("aria-describedby")).toBe("name-error");
	expect(document.getElementById("name-error")?.textContent).toBe("A name");
	// the error took the place of the hint
	expect(screen.queryByText("Whole")).toBeNull();

	await user.type(name, "Rice");
	expect(name.getAttribute("aria-invalid")).toBeNull();
	await user.type(screen.getByLabelText("Size"), "12a{Enter}");
	expect(onSave).toHaveBeenCalledTimes(1);
});

test("a finger never gets a field that zooms", () => {
	for (const look of [fieldClass, areaClass]) {
		expect(look).toContain("text-base");
		expect(look).toContain("lg:pointer-fine:text-body");
	}
});

function Amount(props: Partial<React.ComponentProps<typeof NumberInput>>) {
	const [value, setValue] = useState(props.value ?? "");
	return (
		<NumberInput
			id="amount"
			aria-label="Amount"
			{...props}
			value={value}
			onChange={setValue}
		/>
	);
}

test("a number takes no letter, and a zero is typed over", async () => {
	const user = userEvent.setup();
	render(<Amount value="0" unit="€" />);
	const field = screen.getByLabelText<HTMLInputElement>("Amount");
	await user.click(field);
	await vi.waitFor(() => expect(field.selectionStart).toBe(0));
	expect(field.selectionEnd).toBe(1);
	await user.clear(field);
	await user.type(field, "€1 2e50,5kg");
	expect(field.value).toBe("€1 250,5");
});

test("the unit gives its place to a word, until there is a number", async () => {
	const user = userEvent.setup();
	render(<Amount unit="kcal" placeholder="Unknown" />);
	expect(screen.queryByText("kcal")).toBeNull();
	await user.type(screen.getByLabelText("Amount"), "5");
	expect(screen.getByText("kcal")).toBeTruthy();
});

test("a choice reads as a select, in groups when it has some", async () => {
	const user = userEvent.setup();
	const onChange = vi.fn();
	render(
		<SelectField
			aria-label="Where"
			value="a"
			onChange={onChange}
			options={[
				{ value: "", label: "Anywhere" },
				{ label: "Shelves", options: [{ value: "a", label: "Top shelf" }] },
				{ label: "Boxes", options: [{ value: "b", label: "Blue box" }] },
			]}
		/>,
	);
	const trigger = screen.getByRole("combobox", { name: "Where" });
	expect(trigger.textContent).toBe("Top shelf");
	await user.click(trigger);
	await act(settle);
	expect(screen.getByRole("group", { name: "Boxes" })).toBeTruthy();
	await user.click(screen.getByRole("option", { name: "Blue box" }));
	await act(settle);
	expect(onChange).toHaveBeenCalledWith("b");
});
