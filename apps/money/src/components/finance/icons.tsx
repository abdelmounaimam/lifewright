// The envelope and category icons named in the contract and the categoriser ("shopping-cart"), as
// lucide components. An unknown name falls back to a question mark, never to nothing.

import { cn } from "@lifewright/ui/utils";
import {
	ArrowLeftRightIcon,
	BanknoteIcon,
	CircleHelpIcon,
	GiftIcon,
	HandHeartIcon,
	HandshakeIcon,
	HeartPulseIcon,
	HouseIcon,
	LifeBuoyIcon,
	type LucideIcon,
	PiggyBankIcon,
	PlaneIcon,
	RepeatIcon,
	ScaleIcon,
	ShoppingBagIcon,
	ShoppingCartIcon,
	TicketIcon,
	TrainFrontIcon,
	UsersIcon,
	UtensilsIcon,
	WalletIcon,
} from "lucide-react";

import type { EnvelopeId } from "#/finance/contract";
import { categoryIcon, ENVELOPE_BY_ID } from "#/lib/categories";

const ICONS: Record<string, LucideIcon> = {
	house: HouseIcon,
	repeat: RepeatIcon,
	"train-front": TrainFrontIcon,
	"shopping-cart": ShoppingCartIcon,
	utensils: UtensilsIcon,
	"shopping-bag": ShoppingBagIcon,
	plane: PlaneIcon,
	"life-buoy": LifeBuoyIcon,
	"hand-heart": HandHeartIcon,
	banknote: BanknoteIcon,
	"circle-help": CircleHelpIcon,
	"heart-pulse": HeartPulseIcon,
	users: UsersIcon,
	scale: ScaleIcon,
	ticket: TicketIcon,
	gift: GiftIcon,
	wallet: WalletIcon,
	"piggy-bank": PiggyBankIcon,
	handshake: HandshakeIcon,
	"arrow-left-right": ArrowLeftRightIcon,
};

export function iconFor(name: string): LucideIcon {
	return ICONS[name] ?? CircleHelpIcon;
}

/**
 * The one glyph tile of the app: a soft circle (no ring) with a lucide icon. `sm` (36 px) is the
 * leading slot of every list row (Month, Goals, Activity, Settings, Categorize), so the row's text
 * column and RowList's separators (inset 64 px: 16 px padding, the tile, a 12 px gap) line up
 * everywhere; `md` (40 px) heads a detail sheet.
 *
 *   <GlyphTile icon={BellIcon} />
 */
export function GlyphTile({
	icon: Icon,
	className,
	size = "sm",
}: {
	icon: LucideIcon;
	className?: string;
	size?: "sm" | "md";
}) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"grid shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground",
				size === "sm" ? "size-9 [&_svg]:size-4" : "size-10 [&_svg]:size-4.5",
				className,
			)}
		>
			<Icon />
		</span>
	);
}

/**
 * GlyphTile for an envelope, a category or a named icon: `icon` (a name from ICONS) when given, else
 * the category's, else the envelope's.
 */
export function EnvelopeGlyph({
	envelope,
	category,
	icon,
	className,
	size = "md",
}: {
	envelope?: EnvelopeId | null;
	category?: string;
	/** an icon name (an envelope's or a goal's own `icon`), first over category and envelope */
	icon?: string;
	className?: string;
	size?: "sm" | "md";
}) {
	const name =
		icon ??
		(category
			? categoryIcon(category)
			: envelope
				? ENVELOPE_BY_ID[envelope]?.icon
				: "arrow-left-right");
	return (
		<GlyphTile
			icon={iconFor(name ?? "circle-help")}
			size={size}
			className={className}
		/>
	);
}
