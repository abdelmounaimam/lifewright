// The envelope and category icons named in the contract and the categoriser ("shopping-cart"), as
// lucide components. An unknown name falls back to a question mark, never to nothing.

import { RowTile } from "@lifewright/ui/rows";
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
 * The tile of an envelope, a category or a named icon: `icon` (a name from ICONS) when given, else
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
		<RowTile
			icon={iconFor(name ?? "circle-help")}
			size={size}
			className={className}
		/>
	);
}
