// The drawing of the body map (muscle-map.tsx): the body seen from the front and from the back, each
// muscle of the plan as its own shapes. Pure data (SVG path strings), no React.
//
// A muscle may show on both sides (shoulders, grip) and has shapes on both halves of the body. The
// outline is everything no muscle covers (head, neck, hands, feet, the body's silhouette): drawn
// first, under the muscles, never tappable.
//
// Only the left half of the picture is written down (x below the centre line): the right half is
// its mirror image, made by the helpers below, so the body is exactly symmetric. Paths use absolute
// commands that take x,y pairs only (M, L, C, Q, Z), which is what lets a path be mirrored by its
// numbers alone.

import type { Muscle } from "#/gym/program";

export type FigureSide = "front" | "back";

export type BodyFigure = {
	/** the drawing's box, "0 0 width height": the same for both sides */
	viewBox: string;
	/** the silhouette, drawn under the muscles */
	outline: string[];
	/** each muscle's shapes on this side, in reading order (top of the body first) */
	regions: { muscle: Muscle; paths: string[] }[];
};

export const SIDES: readonly FigureSide[] = ["front", "back"];
export const SIDE_LABEL: Record<FigureSide, string> = {
	front: "Front",
	back: "Back",
};

// The box hugs the figure with a margin of 4: the centre line is at x = 80.
const WIDTH = 160;
const HEIGHT = 376;
const VIEW_BOX = `0 0 ${WIDTH} ${HEIGHT}`;

const PAIR = /(-?\d*\.?\d+)[ ,]+(-?\d*\.?\d+)/g;
const flip = (x: string) => Math.round((WIDTH - Number(x)) * 100) / 100;

/** The same path on the other half of the body: every x becomes WIDTH minus x. */
const mirror = (path: string) =>
	path.replace(PAIR, (_, x: string, y: string) => `${flip(x)} ${y}`);

/** A shape of the left half and its twin on the right half. */
const pair = (path: string) => [path, mirror(path)];

/**
 * A shape that sits on the centre line, from its left half. The half starts and ends on the centre
 * line (one M, then C or Q curves, each with its letter) and is closed by its mirror image, walked
 * backwards: each curve again from its end to its start, control points in reverse order.
 */
const whole = (half: string) => {
	const steps = [...mirror(half).matchAll(/([MCQ])([^MCQ]+)/g)].map((step) => ({
		command: step[1],
		points: [...step[2].matchAll(PAIR)].map((point) => point[0]),
	}));
	let path = half;
	for (let i = steps.length - 1; i > 0; i--) {
		const controls = steps[i].points.slice(0, -1).reverse();
		const end = steps[i - 1].points.at(-1);
		path += `${steps[i].command}${[...controls, end].join(" ")}`;
	}
	return `${path}Z`;
};

// The silhouette, from the top of the head down the outside of the arm, back up to the armpit, down
// the flank and the outside of the leg, around the foot and up the inside of the leg to the crotch.
// The two sides differ by the feet only (toes on the front, heels on the back).
const OUTLINE_FRONT =
	"M80 4C76.3 4 73.3 4.9 70.2 6.8C67.3 8.6 65.3 10.7 63.8 13.8C62 17.5 61.5 20.9 61.2 25C61 28.6 61.5 31.5 62.4 35C63.1 37.5 64.3 39.2 65.6 41.5C66.5 43.1 67.9 44 68.6 45.8C69.2 47.4 69.1 48.8 69 50.5C68.9 51.8 68.8 52.9 68.2 54C67.2 56 66.3 57.6 64.5 59C61.4 61.5 58.6 62.9 55 64.5C51.2 66.2 48 67 44 68C39.7 69.1 36.1 68.9 32 70.5C28.2 72 25.2 73.5 22.5 76.5C19.6 79.7 18.3 82.9 17 87C15.6 91.5 15.4 95.3 15 100C14.5 105 14.9 109 14.5 114C14 119.8 13.4 124.3 12.5 130C11.6 135.8 10.7 140.3 9.5 146C8.6 150.3 7.4 153.6 6.8 158C5.9 164.4 5.6 169.5 5.5 176C5.4 182.5 6.2 187.5 6 194C5.9 198.3 4.9 201.7 4.6 206C4.3 210.3 3.9 213.7 4.2 218C4.5 221.7 4.7 224.6 6.2 228C7.3 230.4 8.4 233 11 233.5C13.3 233.9 15.3 232 16.5 230C18.6 226.5 18.8 223 19.5 219C20.2 214.7 20.1 211.3 20.3 207C20.5 202.7 19.8 199.3 20.5 195C21.5 188.8 23.4 184.1 25 178C26.7 171.5 28.1 166.5 29.5 160C30.5 155.4 30.6 151.6 31.5 147C32.6 141.6 33.9 137.4 35 132C36.1 126.3 36.7 121.8 37.5 116C38.5 109.5 39.1 104.5 40 98C40.4 101.6 40.6 104.4 41 108C41.8 114.5 42.5 119.5 43.5 126C44.5 132.5 45.8 137.5 46.5 144C46.8 147.2 46.8 149.8 46.3 153C45.7 157.4 44.5 160.7 43.5 165C42.4 169.7 41.3 173.3 40.5 178C39.7 183 39.4 186.9 39 192C38.5 198.5 37.9 203.5 37.8 210C37.7 217.2 37.9 222.8 38.5 230C39.1 237.2 39.9 242.8 41 250C41.9 255.8 43 260.2 44 266C44.8 270.3 45.6 273.6 46 278C46.4 281.6 46.6 284.4 46.2 288C45.7 292.4 43.9 295.6 43.3 300C42.6 305 42.5 309 42.8 314C43.2 320.5 44.1 325.6 45.5 332C46.7 337.9 48.5 342.2 50 348C50.7 350.8 51.7 353.1 51.5 356C51.3 358.7 50 360.5 49 363C48.2 365 46.6 366.3 46.5 368.5C46.4 369.9 47.2 371.4 48.5 371.8C51.4 372.8 53.9 372.1 57 372C60.2 371.9 62.9 372.5 66 371.5C67.6 371 68.7 369.6 69 368C69.5 365.5 68.4 363.5 68 361C67.6 358.5 67 356.5 67 354C67 349.7 67.3 346.3 68 342C68.9 336.2 70.5 331.8 71.5 326C72.5 320.3 73.3 315.8 73.5 310C73.6 304.9 72.9 301 72.3 296C71.8 291.7 70.6 288.4 70.5 284C70.3 278.9 71 275 71.5 270C72.2 262.8 73.2 257.2 74 250C75 241.4 75.6 234.6 76.5 226C77.2 219.5 77.7 214.5 78.5 208C79 204.4 79.5 201.6 80 198";
const OUTLINE_BACK =
	"M80 4C76.3 4 73.3 4.9 70.2 6.8C67.3 8.6 65.3 10.7 63.8 13.8C62 17.5 61.5 20.9 61.2 25C61 28.6 61.5 31.5 62.4 35C63.1 37.5 64.3 39.2 65.6 41.5C66.5 43.1 67.9 44 68.6 45.8C69.2 47.4 69.1 48.8 69 50.5C68.9 51.8 68.8 52.9 68.2 54C67.2 56 66.3 57.6 64.5 59C61.4 61.5 58.6 62.9 55 64.5C51.2 66.2 48 67 44 68C39.7 69.1 36.1 68.9 32 70.5C28.2 72 25.2 73.5 22.5 76.5C19.6 79.7 18.3 82.9 17 87C15.6 91.5 15.4 95.3 15 100C14.5 105 14.9 109 14.5 114C14 119.8 13.4 124.3 12.5 130C11.6 135.8 10.7 140.3 9.5 146C8.6 150.3 7.4 153.6 6.8 158C5.9 164.4 5.6 169.5 5.5 176C5.4 182.5 6.2 187.5 6 194C5.9 198.3 4.9 201.7 4.6 206C4.3 210.3 3.9 213.7 4.2 218C4.5 221.7 4.7 224.6 6.2 228C7.3 230.4 8.4 233 11 233.5C13.3 233.9 15.3 232 16.5 230C18.6 226.5 18.8 223 19.5 219C20.2 214.7 20.1 211.3 20.3 207C20.5 202.7 19.8 199.3 20.5 195C21.5 188.8 23.4 184.1 25 178C26.7 171.5 28.1 166.5 29.5 160C30.5 155.4 30.6 151.6 31.5 147C32.6 141.6 33.9 137.4 35 132C36.1 126.3 36.7 121.8 37.5 116C38.5 109.5 39.1 104.5 40 98C40.4 101.6 40.6 104.4 41 108C41.8 114.5 42.5 119.5 43.5 126C44.5 132.5 45.8 137.5 46.5 144C46.8 147.2 46.8 149.8 46.3 153C45.7 157.4 44.5 160.7 43.5 165C42.4 169.7 41.3 173.3 40.5 178C39.7 183 39.4 186.9 39 192C38.5 198.5 37.9 203.5 37.8 210C37.7 217.2 37.9 222.8 38.5 230C39.1 237.2 39.9 242.8 41 250C41.9 255.8 43 260.2 44 266C44.8 270.3 45.6 273.6 46 278C46.4 281.6 46.6 284.4 46.2 288C45.7 292.4 43.9 295.6 43.3 300C42.6 305 42.5 309 42.8 314C43.2 320.5 44.1 325.6 45.5 332C46.7 337.9 48.5 342.2 50 348C50.7 350.8 51.3 353.1 51.5 356C51.7 358.5 51.2 360.5 51 363C50.8 365 49.9 366.6 50.3 368.5C50.6 370 51.6 371.3 53 371.8C55.4 372.7 57.5 372.1 60 372C62 372 63.7 372.4 65.5 371.5C66.9 370.8 67.7 369.5 68 368C68.5 365.5 68 363.5 67.8 361C67.6 358.5 67 356.5 67 354C67 349.7 67.3 346.3 68 342C68.9 336.2 70.5 331.8 71.5 326C72.5 320.3 73.3 315.8 73.5 310C73.6 304.9 72.9 301 72.3 296C71.8 291.7 70.6 288.4 70.5 284C70.3 278.9 71 275 71.5 270C72.2 262.8 73.2 257.2 74 250C75 241.4 75.6 234.6 76.5 226C77.2 219.5 77.7 214.5 78.5 208C79 204.4 79.5 201.6 80 198";

// Drawn the same on both sides.
const DELTOID =
	"M44.5 78Q45 72 38 72.5Q31 73 25.8 77.5Q20.5 82 18.9 90Q17.3 98 17.1 104.5Q16.8 111 19.4 114Q22 117 26.3 114.8Q30.5 112.5 33.5 106.8Q36.5 101 40.3 92.5Q44 84 44.5 78Z";
const FOREARM =
	"M8.5 158.9Q8.6 154.8 13.8 154.5Q19 154.2 23.6 154.5Q28.2 154.8 27.3 159.9Q26.3 165 24.4 172.5Q22.5 180 20.6 187.3Q18.6 194.5 15.8 196Q13 197.5 10.3 195.5Q7.6 193.5 7.6 184.8Q7.5 176 7.9 169.5Q8.3 163 8.5 158.9Z";

// Front. The abs are the tiles of the abdominal wall, then the oblique on the flank. The quads are
// two long heads per leg, the inner one ending lower (the teardrop above the knee).
const PEC =
	"M78.8 77.8Q78.8 71 75.4 70.6L70.4 70Q62 69 55.5 70.3Q49 71.5 47.7 77.3Q46.3 83 44.7 90.3Q43 97.5 45.5 101.8Q48 106 54 109.3Q60 112.5 66.5 112.3Q73 112 75.9 108.5L77.4 106.8Q78.8 105 78.8 96.5Z";
const BICEPS =
	"M14.9 126.8Q15.8 119.5 18.9 120Q22 120.5 26 118.3Q30 116 32.8 115.3Q35.5 114.5 34.9 120.3Q34.3 126 32.6 134Q30.8 142 29.7 146Q28.5 150 24.3 151.2Q20 152.3 15.8 150.7Q11.5 149 12.8 141.5Q14 134 14.9 126.8Z";
const ABS = [
	"M62.5 118.5Q62.5 115 66 115L75.3 115Q78.8 115 78.8 118.5L78.8 125Q78.8 128.5 75.3 128.5L66 128.5Q62.5 128.5 62.5 125Z",
	"M62.5 134.4Q62.5 130.9 66 130.9L75.3 130.9Q78.8 130.9 78.8 134.4L78.8 140.9Q78.8 144.4 75.3 144.4L66 144.4Q62.5 144.4 62.5 140.9Z",
	"M63 150.3Q63 146.8 66.5 146.8L75.3 146.8Q78.8 146.8 78.8 150.3L78.8 156.8Q78.8 160.3 75.3 160.3L66.5 160.3Q63 160.3 63 156.8Z",
	"M64 166.2Q63.5 162.7 67 162.7L75.3 162.7Q78.8 162.7 78.8 166.2L78.8 183.5Q78.8 187 76 184.9L74.8 184.1Q72 182 69.9 179.2L67.1 175.8Q65 173 64.5 169.5Z",
	"M44.8 117.3Q44 110.5 47 109.9Q50 109.3 55.1 113.2Q60.1 117 60.1 141Q60.1 165 58.8 172Q57.5 179 51.7 171.3Q45.8 163.5 47.6 155.8Q49.4 148 47.5 136Q45.5 124 44.8 117.3Z",
];
const QUADS = [
	"M40.3 202Q41 190 44 189.3Q47 188.5 50.9 190.8Q54.8 193 55.7 206.5Q56.5 220 56 232.5Q55.5 245 54.8 253.5Q54 262 53 268.3Q52 274.5 49.4 273.8Q46.8 273 45.7 265.5Q44.6 258 43 248Q41.3 238 40.5 226Q39.6 214 40.3 202Z",
	"M58.3 209.5Q57.5 199 59.8 198.3Q62 197.5 67 201.5Q72 205.5 73.4 214.8Q74.8 224 73.6 237Q72.3 250 71.3 258.5Q70.2 267 69.1 273.5Q68 280 63.8 280.5Q59.5 281 58 274.5Q56.5 268 57.3 256.5Q58 245 58.5 232.5Q59 220 58.3 209.5Z",
];

// Back. The trapezius and the lower back sit on the centre line; the shoulder blade and the lat
// come in pairs. The hamstrings are two long heads per leg.
const TRAPEZIUS =
	"M80 48.5Q72.5 48.5 71.9 52.8Q71.2 57 66.1 61.3Q61 65.5 53 68.1Q45 70.6 51.5 75.3Q58 80 63 86Q68 92 70.5 103.5Q73 115 76.2 122.5Q79.4 130 80 130";
const SHOULDER_BLADE =
	"M44.6 88.5Q47.3 81 49.9 80.2Q52.5 79.3 55 81.2Q57.5 83 61.4 88Q65.3 93 66.4 97.8Q67.6 102.5 56.3 102.5Q45 102.5 43.4 99.3Q41.8 96 44.6 88.5Z";
const LAT =
	"M43.1 108.7Q43.2 105.3 55.7 105.2Q68.2 105 69.4 110.5Q70.5 116 73.8 123.8Q77 131.5 77.9 133.8Q78.8 136 78.8 137Q78.8 138 70.4 142.5Q62 147 55.4 148.5Q48.8 150 48.6 146.5Q48.3 143 46.9 134.5Q45.5 126 44.3 119Q43 112 43.1 108.7Z";
const LOWER_BACK =
	"M80 140.8Q79.5 140.8 71 145.3Q62.5 149.8 55.9 151.1Q49.2 152.3 48.5 154.7Q47.8 157 48.5 159.2Q49.2 161.3 55.9 160.7Q62.5 160 71 164.8Q79.5 169.5 80 169.5";
const TRICEPS =
	"M14.9 126.8Q15.8 119.5 18.9 120Q22 120.5 26 118.3Q30 116 32.8 115.3Q35.5 114.5 34.9 120.3Q34.3 126 32.6 134Q30.8 142 29.6 146Q28.3 150 24.3 151.3Q20.3 152.6 15.9 150.8Q11.5 149 12.8 141.5Q14 134 14.9 126.8Z";
const GLUTE =
	"M78.7 177.4Q78.8 172 75.5 170.2L70.7 167.5Q62.5 163 54 163.3Q45.5 163.5 44.1 171.8Q42.6 180 41.7 188.5Q40.8 197 43.9 202Q47 207 56 207.8Q65 208.5 71.7 203.8L74.4 201.9Q78.4 199 78.5 190.9Z";
const HAMSTRINGS = [
	"M40.1 217Q39.8 207 48.7 209.1Q57.5 211.2 57.3 225.6Q57 240 56.3 251Q55.5 262 53.3 267.3Q51 272.5 48.8 269.3Q46.5 266 44.7 257Q42.8 248 41.6 237.5Q40.3 227 40.1 217Z",
	"M59.7 223.7Q59.9 211.3 63.5 211.1Q67 210.8 71.8 208.9Q76.6 207 75.6 217.5Q74.6 228 73.4 239Q72.2 250 71 258Q69.8 266 67.4 270.3Q65 274.5 62.5 271.3Q60 268 59.1 262Q58.2 256 58.9 246Q59.5 236 59.7 223.7Z",
];
const CALF =
	"M47.2 292.5Q48.3 287 58.9 287Q69.5 287 70.6 295.5Q71.6 304 71.3 312.5Q71 321 69.3 328Q67.5 335 64.8 335.3Q62 335.5 60.3 331.8Q58.5 328 56.8 330.5Q55 333 52.8 332.8Q50.5 332.5 48.4 327.3Q46.3 322 45.5 316Q44.7 310 45.4 304Q46 298 47.2 292.5Z";

export const BODY: Record<FigureSide, BodyFigure> = {
	front: {
		viewBox: VIEW_BOX,
		outline: [whole(OUTLINE_FRONT)],
		regions: [
			{ muscle: "shoulders", paths: pair(DELTOID) },
			{ muscle: "chest", paths: pair(PEC) },
			{ muscle: "biceps", paths: pair(BICEPS) },
			{ muscle: "grip", paths: pair(FOREARM) },
			{ muscle: "abs", paths: ABS.flatMap(pair) },
			{ muscle: "quads", paths: QUADS.flatMap(pair) },
		],
	},
	back: {
		viewBox: VIEW_BOX,
		outline: [whole(OUTLINE_BACK)],
		regions: [
			{ muscle: "shoulders", paths: pair(DELTOID) },
			{
				muscle: "back",
				paths: [
					whole(TRAPEZIUS),
					...pair(SHOULDER_BLADE),
					...pair(LAT),
					whole(LOWER_BACK),
				],
			},
			{ muscle: "triceps", paths: pair(TRICEPS) },
			{ muscle: "grip", paths: pair(FOREARM) },
			{ muscle: "glutes", paths: pair(GLUTE) },
			{ muscle: "hamstrings", paths: HAMSTRINGS.flatMap(pair) },
			{ muscle: "calves", paths: pair(CALF) },
		],
	},
};
