import { parseNumber } from "@lifewright/app/numbers";
import { useViewer } from "@lifewright/app/screen";
import { Disclosure } from "@lifewright/ui/disclosure";
import {
	areaClass,
	fieldClass,
	FormField,
	HiddenSubmit,
	invalidProps,
	useFieldErrors,
} from "@lifewright/ui/form";
import { InputBase } from "@lifewright/ui/input";
import { NumberInput } from "@lifewright/ui/number-input";
import { SwitchControl } from "@lifewright/ui/switch";
import { TextareaBase } from "@lifewright/ui/textarea";
import { Toggle } from "@lifewright/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@lifewright/ui/toggle-group";
import { cn } from "@lifewright/ui/utils";
import { CheckIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";

import { PieceImage } from "#/components/piece-image";
import { SizeRow } from "#/components/size-row";
import {
	CATEGORY_IDS,
	CATEGORY_LABEL,
	type NewPiece,
	type PieceFields,
	type PiecePhoto,
	STYLES,
} from "#/lib/contract";
import { useMySizes } from "#/lib/data";

/** A one-choice grid of buttons: a ToggleGroup laid out as a grid instead of a joined bar. */
const GRID_GROUP = "grid w-full grid-cols-3 gap-1 shadow-none sm:grid-cols-4";
const GRID_ITEM =
	"caps not-first:ml-0 h-10 rounded-lg px-1 first:rounded-lg last:rounded-lg";

const EMPTY_COLOUR = {
	code: "one",
	name: "",
	hex: null,
	price: null,
	url: null,
	photos: [],
	sizes: [],
};

/**
 * Everything a piece says, to be corrected before it is kept or later: what was read is in the fields, what was not
 * found is empty. `form` is the id its button uses, which sits in the foot of the sheet.
 */
export function PieceForm({
	form,
	start,
	photos,
	onSave,
	onChanged,
	children,
}: {
	form: string;
	start: Partial<PieceFields>;
	/** the pictures read with it, when some can still be left out */
	photos?: PiecePhoto[];
	onSave: (piece: NewPiece) => void;
	/** something was typed: closing would lose it */
	onChanged: () => void;
	/** over the fields: what could not be read */
	children?: ReactNode;
}) {
	const id = useId();
	const { currency: theirs, locale } = useViewer();
	const mySizes = useMySizes();
	const [f, setF] = useState(() => ({
		name: start.name ?? "",
		brand: start.brand ?? "",
		category: start.category ?? null,
		group: start.group ?? "",
		price: start.price == null ? "" : String(start.price),
		currency: start.currency ?? theirs,
		url: start.url ?? "",
		material: start.material ?? "",
		fit: start.fit ?? "",
		visual: start.visual ?? "",
		style: start.style ?? ("casual" as const),
		owned: start.owned ?? false,
		note: start.note ?? "",
	}));
	const [colours, setColours] = useState(() =>
		start.colours?.length ? start.colours : [EMPTY_COLOUR],
	);
	const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
	const [at, setAt] = useState(0);
	const { formRef, errors, check, clear } = useFieldErrors<
		"name" | "category" | "price" | "currency" | "url" | "colour"
	>();
	const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) => {
		setF((old) => ({ ...old, [key]: value }));
		onChanged();
		if (key in errors) clear(key as keyof typeof errors);
	};
	const colour = colours[at] ?? EMPTY_COLOUR;
	const shownPhotos = photos ?? colour.photos;

	const save = (e: FormEvent) => {
		e.preventDefault();
		const price = f.price.trim()
			? parseNumber(f.price, { locale, decimals: 2 })
			: null;
		const url = f.url.trim();
		if (
			!check({
				name: !f.name.trim() && "Give it a name.",
				category: !f.category && "Choose what it is.",
				price:
					f.price.trim() !== "" && price === null && "This is not an amount.",
				currency:
					!/^[A-Za-z]{3}$/.test(f.currency.trim()) &&
					"Three letters, such as EUR.",
				url:
					url !== "" &&
					!/^https?:\/\/\S+$/i.test(url) &&
					"A link starts with https://",
				colour: colours.some((c) => !c.name.trim()) && "Name the colour.",
			}) ||
			!f.category
		)
			return;
		onSave({
			...f,
			category: f.category,
			price,
			currency: f.currency.trim().toUpperCase(),
			url: url || null,
			colours: colours.map((c) => ({
				...c,
				name: c.name.trim(),
				photos: c.photos.filter((p) => !dropped.has(p.id)),
			})),
		});
	};

	return (
		<form
			id={form}
			ref={formRef}
			onSubmit={save}
			noValidate
			className="flex flex-col gap-5"
		>
			{children}
			{shownPhotos.length > 0 && (
				<div className="flex flex-col gap-2">
					<div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
						{shownPhotos.map((photo, i) => {
							const kept = !dropped.has(photo.id);
							return (
								<Toggle
									key={photo.id}
									pressed={kept}
									aria-label={`Photo ${i + 1}, ${kept ? "kept" : "left out"}`}
									onPressedChange={() => {
										setDropped((old) => {
											const next = new Set(old);
											if (!next.delete(photo.id)) next.add(photo.id);
											return next;
										});
										onChanged();
									}}
									className={cn(
										"relative aspect-[3/4] w-[30%] max-w-40 shrink-0 snap-start overflow-hidden bg-tile outline-offset-2 focus-visible:outline-2 focus-visible:outline-foreground",
										kept ? "ring-1 ring-foreground" : "opacity-45",
									)}
								>
									<PieceImage
										photo={photo}
										sizes="160px"
										className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
									/>
									<span
										aria-hidden
										className={cn(
											"absolute top-1.5 right-1.5 grid size-5 place-items-center",
											kept
												? "bg-primary text-primary-foreground"
												: "bg-card ring-1 ring-border",
										)}
									>
										{kept && <CheckIcon className="size-3.5" />}
									</span>
								</Toggle>
							);
						})}
					</div>
					<p className="text-meta text-muted-foreground">
						Tap a photo to leave it out. The clothes alone, on a plain
						background, give the best picture.
					</p>
				</div>
			)}

			<FormField htmlFor={`${id}-name`} label="Name" error={errors.name}>
				<InputBase
					id={`${id}-name`}
					className={fieldClass}
					autoComplete="off"
					maxLength={160}
					value={f.name}
					placeholder="Straight jeans"
					onChange={(e) => set("name", e.target.value)}
					{...invalidProps(`${id}-name`, errors.name)}
				/>
			</FormField>

			<div className="flex flex-col gap-2">
				<span aria-hidden className="font-medium text-body">
					What it is
				</span>
				<ToggleGroup
					label="What it is"
					value={f.category}
					onChange={(v) => v && set("category", v)}
					deselectable={false}
					className={GRID_GROUP}
				>
					{CATEGORY_IDS.map((c) => (
						<ToggleGroupItem key={c} value={c} className={GRID_ITEM}>
							{CATEGORY_LABEL[c]}
						</ToggleGroupItem>
					))}
				</ToggleGroup>
				{errors.category && (
					<p role="alert" className="text-meta text-negative">
						{errors.category}
					</p>
				)}
			</div>

			<div className="flex flex-col gap-2">
				{colours.length > 1 && (
					<div className="flex flex-wrap gap-1.5">
						{colours.map((c, i) => (
							<Toggle
								key={c.code}
								aria-label={c.name || `Colour ${i + 1}`}
								title={c.name}
								pressed={i === at}
								onPressedChange={() => setAt(i)}
								className={cn(
									"relative size-7 overflow-hidden bg-tile ring-offset-2 ring-offset-popover transition",
									i === at
										? "ring-1 ring-foreground"
										: "hover:ring-1 hover:ring-foreground/30",
								)}
							>
								{c.hex ? (
									<span
										className="absolute inset-0.5"
										style={{ background: c.hex }}
									/>
								) : c.photos[0] ? (
									<PieceImage
										photo={c.photos[0]}
										sizes="28px"
										className="size-full object-cover"
									/>
								) : null}
							</Toggle>
						))}
					</div>
				)}
				<FormField
					htmlFor={`${id}-colour`}
					label={
						colours.length > 1
							? `Colour ${at + 1} of ${colours.length}`
							: "Colour"
					}
					error={errors.colour}
				>
					<InputBase
						id={`${id}-colour`}
						className={fieldClass}
						autoComplete="off"
						maxLength={60}
						value={colour.name}
						placeholder="Navy"
						onChange={(e) => {
							const name = e.target.value;
							setColours((old) =>
								old.map((c, i) => (i === at ? { ...c, name } : c)),
							);
							clear("colour");
							onChanged();
						}}
						{...invalidProps(`${id}-colour`, errors.colour)}
					/>
				</FormField>
				{f.category && (
					<SizeRow category={f.category} sizes={colour.sizes} mine={mySizes} />
				)}
			</div>

			<div className="grid grid-cols-[1fr_6.5rem] gap-3">
				<FormField htmlFor={`${id}-price`} label="Price" error={errors.price}>
					<NumberInput
						id={`${id}-price`}
						value={f.price}
						placeholder="Not known"
						onChange={(v) => set("price", v)}
						invalid={Boolean(errors.price)}
					/>
				</FormField>
				<FormField
					htmlFor={`${id}-currency`}
					label="Currency"
					error={errors.currency}
				>
					<InputBase
						id={`${id}-currency`}
						className={cn(fieldClass, "uppercase")}
						autoComplete="off"
						maxLength={3}
						value={f.currency}
						onChange={(e) => set("currency", e.target.value)}
						{...invalidProps(`${id}-currency`, errors.currency)}
					/>
				</FormField>
			</div>

			<label className="flex min-h-11 items-center justify-between gap-4">
				<span className="flex flex-col">
					<span className="font-medium text-body">I own it already</span>
					<span className="text-meta text-muted-foreground">
						It never enters the list to buy.
					</span>
				</span>
				<SwitchControl
					checked={f.owned}
					onCheckedChange={(v) => set("owned", v)}
				/>
			</label>

			<Disclosure label="More about it">
				<div className="flex flex-col gap-5 pt-2">
					<FormField htmlFor={`${id}-brand`} label="Brand">
						<InputBase
							id={`${id}-brand`}
							className={fieldClass}
							autoComplete="off"
							maxLength={80}
							value={f.brand}
							onChange={(e) => set("brand", e.target.value)}
						/>
					</FormField>
					<FormField
						htmlFor={`${id}-group`}
						label="Kind"
						hint="Its tab in the fitting room: sneakers, jeans, linen shirts."
					>
						<InputBase
							id={`${id}-group`}
							className={fieldClass}
							autoComplete="off"
							maxLength={60}
							value={f.group}
							onChange={(e) => set("group", e.target.value)}
						/>
					</FormField>
					<div className="flex flex-col gap-2">
						<span aria-hidden className="font-medium text-body">
							For
						</span>
						<ToggleGroup
							label="For"
							value={f.style}
							onChange={(v) => v && set("style", v)}
							deselectable={false}
							className={cn(GRID_GROUP, "grid-cols-2 sm:grid-cols-2")}
						>
							{STYLES.map((s) => (
								<ToggleGroupItem key={s} value={s} className={GRID_ITEM}>
									{s === "gym" ? "Gym" : "Casual"}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
					</div>
					<FormField htmlFor={`${id}-url`} label="Link" error={errors.url}>
						<InputBase
							id={`${id}-url`}
							type="url"
							inputMode="url"
							className={fieldClass}
							autoComplete="off"
							value={f.url}
							onChange={(e) => set("url", e.target.value)}
							{...invalidProps(`${id}-url`, errors.url)}
						/>
					</FormField>
					<FormField htmlFor={`${id}-fit`} label="Cut">
						<InputBase
							id={`${id}-fit`}
							className={fieldClass}
							autoComplete="off"
							maxLength={120}
							value={f.fit}
							placeholder="Relaxed, cropped"
							onChange={(e) => set("fit", e.target.value)}
						/>
					</FormField>
					<FormField htmlFor={`${id}-material`} label="Material">
						<InputBase
							id={`${id}-material`}
							className={fieldClass}
							autoComplete="off"
							maxLength={200}
							value={f.material}
							onChange={(e) => set("material", e.target.value)}
						/>
					</FormField>
					<FormField
						htmlFor={`${id}-visual`}
						label="What the picture has to show"
						hint="Collar, pockets, seams, how it falls. It goes to the image service with the photos."
					>
						<TextareaBase
							id={`${id}-visual`}
							className={areaClass}
							maxLength={1200}
							value={f.visual}
							onChange={(e) => set("visual", e.target.value)}
						/>
					</FormField>
					<FormField htmlFor={`${id}-note`} label="A note for yourself">
						<TextareaBase
							id={`${id}-note`}
							className={areaClass}
							maxLength={500}
							value={f.note}
							onChange={(e) => set("note", e.target.value)}
						/>
					</FormField>
				</div>
			</Disclosure>
			<HiddenSubmit />
		</form>
	);
}
