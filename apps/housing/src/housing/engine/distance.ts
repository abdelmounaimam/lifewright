// The distance between two points, in a straight line, and said as such everywhere. A travel time is
// never worked out from it: only someone who looked it up can give one.

type Point = { lat: number | null; lng: number | null };

const EARTH_KM = 6371;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Kilometres in a straight line; null when one of the points is not known. */
export function straightKm(a: Point, b: Point): number | null {
	if (a.lat === null || a.lng === null || b.lat === null || b.lng === null)
		return null;
	const h =
		Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
		Math.cos(rad(a.lat)) *
			Math.cos(rad(b.lat)) *
			Math.sin(rad(b.lng - a.lng) / 2) ** 2;
	return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}
