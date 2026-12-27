import { cn } from "@lifewright/ui/utils";
import type { ReactNode, SVGProps } from "react";

/*
 * The app's own icons: 24 grid, 1.5 stroke, square caps, mitred joins, no curves, corners at 45 degrees only. Every
 * centreline sits on a .25 or .75 coordinate, so the 1.5 stroke lands on whole device pixels at 2x.
 *
 * Each draws in the current text colour and is sized by class (size-4, size-5…), 24 px by default. Lucide stays for
 * what this set does not draw (external link arrow, ellipsis, zoom, rotate, download, the garments of the places).
 */

export type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

function icon(name: string, body: ReactNode) {
	function Icon({ className, strokeWidth = 1.5, ...props }: IconProps) {
		return (
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth={strokeWidth}
				strokeLinecap="square"
				strokeLinejoin="miter"
				aria-hidden={props["aria-label"] ? undefined : true}
				className={cn("size-6 shrink-0", className)}
				{...props}
			>
				{body}
			</svg>
		);
	}
	Icon.displayName = name;
	return Icon;
}

/** A square head over chamfered shoulders: the person cut like the cabin. */
export const AccountIcon = icon(
	"AccountIcon",
	<>
		<rect x="8.25" y="3.75" width="7.5" height="7.5" />
		<path d="M4.75 20.25v-3.5l2.5-2.5h9.5l2.5 2.5v3.5" />
	</>,
);

/** Two rails, two square sliders. */
export const FiltersIcon = icon(
	"FiltersIcon",
	<>
		<path d="M3.75 7.25h4.5M12.25 7.25h8M3.75 16.75h8.5M16.25 16.75h4" />
		<rect x="8.25" y="5.25" width="4" height="4" />
		<rect x="12.25" y="14.75" width="4" height="4" />
	</>,
);

/** A square lens, the handle off its corner. */
export const SearchIcon = icon(
	"SearchIcon",
	<>
		<rect x="3.75" y="3.75" width="11" height="11" />
		<path d="M14.75 14.75l5.5 5.5" />
	</>,
);

/** Add a piece. */
export const AddIcon = icon(
	"AddIcon",
	<path d="M11.75 4.25v15M4.25 11.75h15" />,
);

export const CloseIcon = icon(
	"CloseIcon",
	<path d="M5.75 5.75l12.5 12.5M18.25 5.75l-12.5 12.5" />,
);
export const ChevronDownIcon = icon(
	"ChevronDownIcon",
	<path d="M5.75 9.25l6 6 6-6" />,
);
export const ChevronLeftIcon = icon(
	"ChevronLeftIcon",
	<path d="M14.75 5.75l-6 6 6 6" />,
);
/** The back chevron mirrored, for the photo carousels' "next". */
export const ChevronRightIcon = icon(
	"ChevronRightIcon",
	<path d="M8.75 5.75l6 6-6 6" />,
);
export const ArrowRightIcon = icon(
	"ArrowRightIcon",
	<path d="M3.75 11.75h15.5M13.75 6.25l5.5 5.5-5.5 5.5" />,
);
/** The continue arrow mirrored, for Back buttons. */
export const ArrowLeftIcon = icon(
	"ArrowLeftIcon",
	<path d="M20.25 11.75H4.75M10.25 6.25l-5.5 5.5 5.5 5.5" />,
);
export const CheckIcon = icon(
	"CheckIcon",
	<path d="M4.75 12.25l4.5 4.5 10-10" />,
);
/** Install the app: into the tray. */
export const InstallIcon = icon(
	"InstallIcon",
	<path d="M11.75 3.75v10.5M7.25 9.75l4.5 4.5 4.5-4.5M3.75 16.25v4h16v-4" />,
);

/** Share: out of the tray, the install arrow turned up. */
export const ShareIcon = icon(
	"ShareIcon",
	<path d="M11.75 15.25V3.75M7.25 8.25l4.5-4.5 4.5 4.5M3.75 11.25v9h16v-9" />,
);
/** The share folder: a square envelope, flap open at 45 degrees. */
export const FolderIcon = icon(
	"FolderIcon",
	<>
		<path d="M3.75 8.75h16.5v11.5H3.75z" />
		<path d="M3.75 8.75l8 6 8.5-6" />
		<path d="M7.25 8.75v-5h9.5v5" />
	</>,
);
/** Like: the heart cut square, chamfers at 45 degrees. */
export const HeartIcon = icon(
	"HeartIcon",
	<path d="M11.75 20.25l-8-8v-5.5l3-3h2.5l2.5 2.5 2.5-2.5h2.5l3 3v5.5z" />,
);
/** Results: three steps, gold in the middle. */
export const PodiumIcon = icon(
	"PodiumIcon",
	<path d="M3.75 20.25v-8h5v-6.5h6.5v9.5h5v5z" />,
);
/** Copy the link: two sheets, one over the other. */
export const CopyIcon = icon(
	"CopyIcon",
	<>
		<rect x="8.75" y="8.75" width="11.5" height="11.5" />
		<path d="M15.25 8.75v-5h-11.5v11.5h5" />
	</>,
);
/** Select outfits: a square with the check inside. */
export const SelectIcon = icon(
	"SelectIcon",
	<>
		<rect x="3.75" y="3.75" width="16.5" height="16.5" />
		<path d="M7.75 12.25l3 3 5.5-5.5" />
	</>,
);

/** Tab bar. Fitting room: the cabin, curtain half drawn. */
export const FittingIcon = icon(
	"FittingIcon",
	<>
		<path d="M3.75 3.75h16.5" />
		<path d="M5.25 6.75h13.5v13.5H5.25z" />
		<path d="M12.25 6.75v10l6.5 3.5" strokeLinecap="butt" />
	</>,
);
/** Outfits: two portrait prints, one behind the other. */
export const OutfitsIcon = icon(
	"OutfitsIcon",
	<>
		<rect x="8.75" y="3.75" width="11.5" height="13.5" />
		<path d="M5.25 6.75v13.5h11.5" />
	</>,
);
/**
 * Friends: two people cut like the account icon, one in front of the other. The square heads overlap; the one behind
 * shows only what the front one leaves, its shoulder stepping out on the right.
 */
export const FriendsIcon = icon(
	"FriendsIcon",
	<>
		<rect x="5.75" y="6.75" width="6" height="6" />
		<path d="M10.25 6.75v-3h6v6h-4.5" />
		<path d="M2.75 20.25v-2.5l2.5-2.5h7l2.5 2.5v2.5" />
		<path d="M11.75 12.25h5.5l2.5 2.5v3.5" />
	</>,
);
/**
 * Stylist: a square and two sparkles, the one figure off the 45 degree rule (four point stars cut from straight lines,
 * filled so they stay crisp at tab size). `stylist-spark` and `stylist-body` carry the press animation in styles.css.
 */
export const StylistIcon = icon(
	"StylistIcon",
	<>
		<rect
			className="stylist-body"
			x="3.75"
			y="7.75"
			width="12.5"
			height="12.5"
		/>
		<path
			className="stylist-spark"
			fill="currentColor"
			stroke="none"
			d="M18.5 1L19.75 4.25L23 5.5L19.75 6.75L18.5 10L17.25 6.75L14 5.5L17.25 4.25Z"
		/>
		<path
			className="stylist-spark stylist-spark-2"
			fill="currentColor"
			stroke="none"
			d="M21 12.25L21.65 13.85L23.25 14.5L21.65 15.15L21 16.75L20.35 15.15L18.75 14.5L20.35 13.85Z"
		/>
	</>,
);
/** The list to buy: a square bag with a square handle. */
export const ShoppingIcon = icon(
	"ShoppingIcon",
	<>
		<rect x="4.25" y="7.75" width="15.5" height="12.5" />
		<path d="M8.75 7.75v-4h6.5v4" />
	</>,
);
