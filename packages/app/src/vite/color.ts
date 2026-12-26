// The accent as the icons need it: a hex colour, from the hue of module.json. The lightness and the
// chroma are those of --primary in the light theme (@lifewright/ui/theme.css), so an icon and the app's
// buttons have the same colour.

const LIGHTNESS = 0.47;
const CHROMA = 0.1;

const channel = (linear: number) => {
	const c = Math.min(1, Math.max(0, linear));
	const encoded = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
	return Math.round(encoded * 255)
		.toString(16)
		.padStart(2, "0");
};

/** oklch(47% 0.1 <hue>) as #rrggbb. */
export function accentHex(hue: number): string {
	const angle = (hue * Math.PI) / 180;
	const a = CHROMA * Math.cos(angle);
	const b = CHROMA * Math.sin(angle);
	// OKLab to linear sRGB (Björn Ottosson's matrices)
	const l = (LIGHTNESS + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (LIGHTNESS - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (LIGHTNESS - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return `#${[
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	]
		.map(channel)
		.join("")}`;
}
