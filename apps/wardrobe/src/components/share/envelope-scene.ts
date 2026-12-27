import { APP } from "@lifewright/app/screen";
import {
	AmbientLight,
	BackSide,
	BoxGeometry,
	BufferGeometry,
	CanvasTexture,
	Color,
	DirectionalLight,
	DoubleSide,
	Group,
	Line,
	LineBasicMaterial,
	MathUtils,
	Mesh,
	MeshStandardMaterial,
	PCFShadowMap,
	PerspectiveCamera,
	Plane,
	PlaneGeometry,
	Quaternion,
	Scene,
	ShaderMaterial,
	ShadowMaterial,
	Shape,
	ShapeGeometry,
	SRGBColorSpace,
	Texture,
	Vector3,
	WebGLRenderer,
	type Material,
	type Object3D,
} from "three";

import {
	bezier,
	clamp,
	eInCubic,
	eInOutCubic,
	eInOutSine,
	eOutCubic,
	envelopeLayout,
	envelopeTimes,
	lerp,
	printCountLine,
	seg,
	spring,
	type EnvelopeArea,
	type EnvelopeLayout,
	type EnvelopePrint,
	type EnvelopeTimes,
} from "#/components/share/envelope-timeline";

import symbolUrl from "./seal.svg?url";

/*
 * The share envelope in WebGL (three.js, loaded on demand: this module and three are their own chunk). Units are CSS px of the app shell at z 0: the camera sits at the distance where the z 0 plane maps 1:1 onto
 * the shell, so a card at z 0 covers its photo on screen exactly. Paper grain and liner are drawn in 2D canvases, the
 * seal is the symbol SVG, the print a custom shader with a moving head. Everything is built for one share and freed by
 * dispose().
 */

const eFly = bezier(0.42, 0, 0.18, 1);
const eSlide = bezier(0.55, 0, 0.25, 1);
const eFlap = bezier(0.5, 0, 0.75, 1);
/** A quick decaying bump. */
const kick = (t: number, a: number, d: number) => {
	const p = seg(t, a, a + d);
	return p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p) * (1 - p) * 1.6;
};

/** A small seeded random, so the paper is the same at every share. */
function seeded(start: number) {
	let s = start;
	return () => {
		s |= 0;
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const DISPLAY = '"Bodoni Moda Variable", "Bodoni Moda", Didot, Georgia, serif';
const SANS = '"Archivo Variable", Archivo, "Helvetica Neue", Arial, sans-serif';

function canvasOf(
	w: number,
	h: number,
): [HTMLCanvasElement, CanvasRenderingContext2D] {
	const c = document.createElement("canvas");
	c.width = Math.max(1, Math.round(w));
	c.height = Math.max(1, Math.round(h));
	return [c, c.getContext("2d")!];
}

function loadImage(src: string) {
	return new Promise<HTMLImageElement>((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = reject;
		img.src = src;
	});
}

// ---------- Paper, drawn once per envelope width and kept (no WebGL in here: it can run before the Share tap) ----------

interface Paper {
	interior: HTMLCanvasElement;
	front: HTMLCanvasElement;
	pocket: HTMLCanvasElement;
	flapOut: HTMLCanvasElement;
	flapIn: HTMLCanvasElement;
	seal: HTMLCanvasElement;
	symbol: HTMLImageElement;
}

let symbolImage: Promise<HTMLImageElement> | null = null;
const papers = new Map<number, Promise<Paper>>();

async function fontsReady() {
	try {
		await Promise.all([
			document.fonts.load(`500 40px ${DISPLAY}`),
			document.fonts.load(`600 10px ${SANS}`),
			document.fonts.load(`400 10px ${SANS}`),
		]);
	} catch {
		// The fallbacks draw.
	}
}

function drawPaper(L: EnvelopeLayout, symbol: HTMLImageElement): Paper {
	const rnd = seeded(7);
	const [noise, nx] = canvasOf(256, 256);
	{
		const d = nx.createImageData(256, 256);
		for (let i = 0; i < d.data.length; i += 4) {
			const v = (249 + rnd() * 7) | 0;
			d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
			d.data[i + 3] = 255;
		}
		nx.putImageData(d, 0, 0);
	}
	const [mottle, mx] = canvasOf(20, 20);
	{
		const d = mx.createImageData(20, 20);
		for (let i = 0; i < d.data.length; i += 4) {
			const v = (249 + rnd() * 7) | 0;
			d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
			d.data[i + 3] = 255;
		}
		mx.putImageData(d, 0, 0);
	}
	const sheet = (
		wu: number,
		hu: number,
		base: string,
		draw?: (x: CanvasRenderingContext2D, w: number, h: number) => void,
	) => {
		// 3 texels per CSS px: 900 px across for a 300 px envelope, enough at a device pixel ratio of 2 with the push in.
		const s = 3;
		const [c, x] = canvasOf(wu * s, hu * s);
		x.fillStyle = base;
		x.fillRect(0, 0, c.width, c.height);
		x.globalCompositeOperation = "multiply";
		x.fillStyle = x.createPattern(noise, "repeat")!;
		x.fillRect(0, 0, c.width, c.height);
		x.imageSmoothingEnabled = true;
		x.globalAlpha = 0.8;
		x.drawImage(mottle, 0, 0, c.width, c.height);
		x.globalAlpha = 1;
		x.globalCompositeOperation = "source-over";
		// Fibres.
		for (let i = 0; i < (wu * hu) / 260; i++) {
			const px = rnd() * c.width;
			const py = rnd() * c.height;
			const a = rnd() * Math.PI;
			const l = (4 + rnd() * 10) * s;
			x.strokeStyle = `rgba(0,0,0,${0.012 + rnd() * 0.018})`;
			x.lineWidth = 0.7;
			x.beginPath();
			x.moveTo(px, py);
			x.quadraticCurveTo(
				px + Math.cos(a) * l * 0.5 + rnd() * 6,
				py + Math.sin(a) * l * 0.5 + rnd() * 6,
				px + Math.cos(a) * l,
				py + Math.sin(a) * l,
			);
			x.stroke();
		}
		if (draw) {
			x.save();
			x.scale(s, s);
			draw(x, wu, hu);
			x.restore();
		}
		return c;
	};
	const liner = (x: CanvasRenderingContext2D, w: number, h: number) => {
		x.strokeStyle = "rgba(0,0,0,.035)";
		x.lineWidth = 0.5;
		for (let k = -h; k < w + h; k += 3) {
			x.beginPath();
			x.moveTo(k, 0);
			x.lineTo(k + h, h);
			x.stroke();
		}
	};
	const { EW: W, EH: H, FH, VD } = L;
	const interior = sheet(W, H, "#efefed", (x, w, h) => {
		liner(x, w, h);
		const g = x.createLinearGradient(0, 0, 0, h);
		g.addColorStop(0, "rgba(0,0,0,0)");
		g.addColorStop(0.5, "rgba(0,0,0,.06)");
		g.addColorStop(1, "rgba(0,0,0,.12)");
		x.fillStyle = g;
		x.fillRect(0, 0, w, h);
	});
	// The address side, shown after the flip.
	const front = sheet(W, H, "#fbfbf9", (x, w, h) => {
		x.fillStyle = "#111";
		x.font = `600 6.2px ${SANS}`;
		x.letterSpacing = "1.9px";
		x.fillText(`${APP.name} · Fitting room`.toUpperCase(), 14, 20);
		x.letterSpacing = "0px";
		const ps = w * 0.105;
		const px = w - 14 - ps;
		const py = 12;
		x.strokeStyle = "#111";
		x.lineWidth = 0.6;
		x.strokeRect(px, py, ps, ps * 1.18);
		x.drawImage(symbol, px + ps * 0.2, py + ps * 0.29, ps * 0.6, ps * 0.6);
		x.strokeStyle = "rgba(0,0,0,.18)";
		x.lineWidth = 0.5;
		for (let k = 0; k < 3; k++) {
			x.beginPath();
			x.moveTo(14, h - 36 + k * 7);
			x.lineTo(w * 0.42, h - 36 + k * 7);
			x.stroke();
		}
	});
	// The pocket: bottom and side flaps glued, their folds and shadows.
	const pocket = sheet(W, H, "#fafaf8", (x, w, h) => {
		const ty = h * 0.6;
		x.fillStyle = "rgba(0,0,0,.028)";
		x.beginPath();
		x.moveTo(0, 0);
		x.lineTo(w / 2, VD);
		x.lineTo(w / 2, ty);
		x.lineTo(0, h);
		x.closePath();
		x.fill();
		x.beginPath();
		x.moveTo(w, 0);
		x.lineTo(w / 2, VD);
		x.lineTo(w / 2, ty);
		x.lineTo(w, h);
		x.closePath();
		x.fill();
		x.lineWidth = 0.8;
		x.strokeStyle = "rgba(0,0,0,.13)";
		x.beginPath();
		x.moveTo(0, h);
		x.lineTo(w / 2, ty);
		x.lineTo(w, h);
		x.stroke();
		x.strokeStyle = "rgba(255,255,255,.9)";
		x.beginPath();
		x.moveTo(0, h - 1);
		x.lineTo(w / 2, ty + 1);
		x.lineTo(w, h - 1);
		x.stroke();
		x.lineWidth = 0.6;
		x.strokeStyle = "rgba(0,0,0,.07)";
		x.beginPath();
		x.moveTo(w / 2, VD);
		x.lineTo(w / 2, ty);
		x.stroke();
	});
	const flapOut = sheet(W, FH, "#fbfbf9");
	const flapIn = sheet(W, FH, "#efefed", liner);
	const [seal, sx] = canvasOf(256, 256);
	sx.drawImage(symbol, 0, 0, 256, 256);
	return { interior, front, pocket, flapOut, flapIn, seal, symbol };
}

/**
 * Fonts, the symbol and the paper for this envelope width, ahead of the Share tap (select mode opening): the tap then
 * only builds the WebGL side.
 */
export function prepareEnvelope(sw: number, area: EnvelopeArea) {
	const L = envelopeLayout(sw, area);
	let paper = papers.get(L.EW);
	if (!paper) {
		symbolImage ??= loadImage(symbolUrl);
		paper = Promise.all([symbolImage, fontsReady()]).then(([symbol]) =>
			drawPaper(L, symbol),
		);
		paper.catch(() => papers.delete(L.EW));
		papers.set(L.EW, paper);
	}
	return paper;
}

// ---------- The scene ----------

export interface EnvelopeCardInput {
	/** The card's photo box on screen: where the 3D card starts, hidden while the card is away. */
	el: HTMLElement | null;
	/**
	 * The photo, already decoded: an ImageBitmap made at the size the card needs, upside down for WebGL (flipY), or an
	 * image element. Null: a blank card.
	 */
	image: HTMLImageElement | HTMLCanvasElement | ImageBitmap | null;
}

export interface EnvelopeStage {
	/** The app shell: the stage, every position is measured against it. */
	shell: HTMLElement;
	/** The grid area (veil) in shell coordinates, read again on resize. */
	area: () => EnvelopeArea;
}

export interface EnvelopeCards {
	cards: EnvelopeCardInput[];
	/** A card's photo leaves its box (false) or comes back (true). */
	onPhoto: (index: number, visible: boolean) => void;
}

// ---------- One scene ready ahead of the tap ----------

let warmScene: Promise<EnvelopeScene> | null = null;
/** The Share tap came while the scene was still warming up: no more waiting for idle time. */
let hurry = false;
/** The warm-up runs in slices in idle time, so picking cards and their animations stay smooth meanwhile. */
const idle = () =>
	new Promise<void>((resolve) => {
		if (hurry) return resolve();
		if (typeof requestIdleCallback === "function")
			requestIdleCallback(() => resolve(), { timeout: 400 });
		else setTimeout(resolve, 16);
	});

/**
 * Builds the scene while the person picks (select mode, the outfit page): WebGL context, paper on the GPU, every shader
 * compiled, one frame drawn off screen. The Share tap then only adds the cards (takeEnvelope). Throws without WebGL.
 */
export function warmEnvelope(stage: EnvelopeStage) {
	if (!warmScene) {
		hurry = false;
		warmScene = EnvelopeScene.build(stage);
		warmScene.catch(() => (warmScene = null));
	}
	return warmScene;
}

/** The warm scene (or a new one), now owned by the caller, who disposes it. */
export function takeEnvelope(stage: EnvelopeStage) {
	const scene = warmEnvelope(stage);
	hurry = true;
	warmScene = null;
	return scene;
}

/**
 * The envelope closed: its scene goes back to the warm slot, cards removed, for the next Share tap (no rebuild, no new
 * context). Disposed instead when the slot is taken.
 */
export function parkEnvelope(scene: EnvelopeScene) {
	if (warmScene) return scene.dispose();
	scene.reset();
	warmScene = Promise.resolve(scene);
}

/** Select mode closed, the outfit page left: the warm scene and its context go. */
export function releaseEnvelope() {
	const scene = warmScene;
	warmScene = null;
	scene?.then((s) => s.dispose()).catch(() => {});
}

interface Card {
	m: Mesh;
	mats: MeshStandardMaterial[];
	/** Hides the part of a lifted card still under the select bar; switched off once it flies. */
	top: Plane;
	lift: number;
	start: number;
	lx: number;
	lz: number;
	rz: number;
	wob: number;
	x0: number;
	y0: number;
	w0: number;
	dir: number;
	up: number;
	shown: boolean;
	/** Its pose when Cancel was tapped. */
	from?: { p: Vector3; q: Quaternion; s: Vector3 };
}

const FOV = 35;
const ENV_Z = 40;
const ROTS = [
	-0.05, 0.028, -0.022, 0.046, -0.034, 0.018, -0.042, 0.03, -0.014, 0.038,
];
const WOB = [0.12, -0.1, 0.11, -0.12, 0.1, -0.11, 0.12, -0.1, 0.11, -0.12];

export class EnvelopeScene {
	times: EnvelopeTimes = envelopeTimes(1);
	layout!: EnvelopeLayout;
	/** Its own canvas: a context once lost (dispose) never comes back on the same element. */
	readonly canvas = document.createElement("canvas");
	private renderer: WebGLRenderer;
	private scene = new Scene();
	private camera: PerspectiveCamera;
	private env = new Group();
	private flapPivot = new Group();
	private seal!: Mesh;
	private sealMats: MeshStandardMaterial[] = [];
	private inkMat!: ShaderMaterial;
	private inkTex: CanvasTexture | null = null;
	private ink: Texture | null = null;
	/** The warm-up card: hidden, its materials keep the card shaders compiled. */
	private stand: Card[] = [];
	private catcher!: Mesh;
	private dockPlane = new Plane(new Vector3(0, 1, 0), 0);
	private cards: Card[] = [];
	private textures: Texture[] = [];
	private SW = 0;
	private SH = 0;
	private gridTop = 0;
	private dockTop = 0;
	private look = new Vector3();
	private back?: {
		env: Vector3;
		camP: Vector3;
		look: Vector3;
		fade: { m: Material; was: boolean }[];
	};
	/** The time of the last pose, read by Cancel. */
	private lastT = -1;
	/** While warming up: the cards pose without touching the photos on the page. */
	private quiet = false;
	private stage: EnvelopeStage;
	private input: EnvelopeCards = { cards: [], onPhoto: () => {} };

	/** Throws when WebGL is not there: the caller falls back to the DOM envelope. */
	static async build(stage: EnvelopeStage) {
		const paper = await prepareEnvelope(
			stage.shell.getBoundingClientRect().width,
			stage.area(),
		);
		await idle();
		const scene = new EnvelopeScene(stage, paper);
		await scene.warm();
		return scene;
	}

	private constructor(stage: EnvelopeStage, paper: Paper) {
		this.stage = stage;
		const renderer = new WebGLRenderer({
			canvas: this.canvas,
			antialias: true,
			alpha: true,
			powerPreference: "high-performance",
		});
		this.renderer = renderer;
		renderer.setClearColor(0x000000, 0);
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = PCFShadowMap;
		renderer.localClippingEnabled = true;
		this.camera = new PerspectiveCamera(FOV, 1, 40, 8000);
		this.measure();
		const L = this.layout;

		// Light: a soft key from the top left, the shadows land on the grid area only (header, select bar and dock stay crisp).
		this.scene.add(new AmbientLight(0xffffff, 2.1));
		const key = new DirectionalLight(0xffffff, 1.45);
		key.position.set(-520, 820, 1700);
		key.castShadow = true;
		key.shadow.mapSize.set(1024, 1024);
		Object.assign(key.shadow.camera, {
			left: -650,
			right: 650,
			top: 900,
			bottom: -900,
			near: 100,
			far: 4200,
		});
		key.shadow.bias = -0.0004;
		key.shadow.normalBias = 0.35;
		key.shadow.radius = 4;
		this.scene.add(key, key.target);
		this.catcher = new Mesh(
			new PlaneGeometry(1, 1),
			new ShadowMaterial({ opacity: 0.16 }),
		);
		this.catcher.receiveShadow = true;
		this.scene.add(this.catcher);
		this.placeCatcher();

		this.scene.add(this.env);
		this.buildEnvelope(L, paper);
	}

	private tex<T extends Texture>(t: T, srgb = true) {
		if (srgb) t.colorSpace = SRGBColorSpace;
		t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
		this.textures.push(t);
		return t;
	}

	/** Shell size, grid area, pixel ratio (2 at most, and about 4 million pixels at most on big screens). */
	private measure() {
		const box = this.stage.shell.getBoundingClientRect();
		this.SW = box.width;
		this.SH = box.height;
		const area = this.stage.area();
		this.gridTop = area.top;
		this.dockTop = area.bottom;
		const dpr = Math.min(
			window.devicePixelRatio || 1,
			2,
			Math.sqrt(4_000_000 / Math.max(1, this.SW * this.SH)),
		);
		this.renderer.setPixelRatio(dpr);
		this.renderer.setSize(this.SW, this.SH, false);
		this.camera.aspect = this.SW / this.SH;
		this.camera.updateProjectionMatrix();
		const L = envelopeLayout(this.SW, area);
		// The geometry keeps the size it was built with; only the place follows the screen.
		this.layout = this.layout
			? { ...this.layout, cy: L.cy, captionTop: L.cy + this.layout.EH / 2 + 44 }
			: L;
	}

	private get envY() {
		return this.SH / 2 - this.layout.cy;
	}
	private camDist() {
		return this.SH / 2 / Math.tan(MathUtils.degToRad(FOV / 2));
	}

	private placeCatcher() {
		const h = Math.max(1, this.dockTop - this.gridTop);
		this.catcher.scale.set(this.SW, h, 1);
		this.catcher.position.set(0, this.SH / 2 - (this.gridTop + h / 2), -1);
	}

	private buildEnvelope(L: EnvelopeLayout, paper: Paper) {
		const { EW: W, EH: H, FH, VD, SEALS } = L;
		const env = this.env;
		// Clipped at the dock's top edge like the cards: rising, the envelope comes out from behind the dock.
		const clip = { clippingPlanes: [this.dockPlane], clipShadows: true };
		const paperMat = (
			map: Texture | null,
			extra: Partial<
				ConstructorParameters<typeof MeshStandardMaterial>[0]
			> = {},
		) =>
			new MeshStandardMaterial({
				color: 0xffffff,
				map,
				roughness: 0.93,
				metalness: 0,
				shadowSide: DoubleSide,
				...clip,
				...extra,
			});
		const hair = new LineBasicMaterial({ color: 0x111111, ...clip });
		const lines = (pts: [number, number][], z: number) =>
			new Line(
				new BufferGeometry().setFromPoints(
					pts.map(([a, b]) => new Vector3(a, b, z)),
				),
				hair,
			);
		const remapUV = (
			geo: BufferGeometry,
			x0: number,
			y0: number,
			w: number,
			h: number,
		) => {
			const p = geo.attributes.position;
			const uv = geo.attributes.uv;
			for (let i = 0; i < p.count; i++)
				uv.setXY(i, (p.getX(i) - x0) / w, (p.getY(i) - y0) / h);
			uv.needsUpdate = true;
		};

		// Inside of the back panel, seen through the V.
		const interior = new Mesh(
			new PlaneGeometry(W, H),
			paperMat(this.tex(new CanvasTexture(paper.interior))),
		);
		interior.receiveShadow = true;
		env.add(interior);
		// Outside of the back panel: the address side, shown after the flip.
		const front = new Mesh(
			new PlaneGeometry(W, H),
			paperMat(this.tex(new CanvasTexture(paper.front))),
		);
		front.rotation.y = Math.PI;
		front.position.z = -0.3;
		front.castShadow = front.receiveShadow = true;
		env.add(front);
		// The ink, printed during the sequence (print()).
		this.inkMat = new ShaderMaterial({
			transparent: true,
			depthWrite: false,
			uniforms: { uMap: { value: null }, uP: { value: 0 }, uO: { value: 1 } },
			vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
			fragmentShader: `uniform sampler2D uMap; uniform float uP; uniform float uO; varying vec2 vUv;
        void main(){ float a=texture2D(uMap,vUv).a;
          float m=1.-smoothstep(uP-.03,uP,vUv.x);
          float head=(1.-smoothstep(0.,.0035,abs(vUv.x-uP)))*step(.002,uP)*step(uP,.998)*smoothstep(.18,.26,vUv.y)*smoothstep(.62,.54,vUv.y);
          float alpha=max(a*m,head*.55);
          gl_FragColor=vec4(vec3(.05),alpha*uO); }`,
		});
		const ink = new Mesh(new PlaneGeometry(W, H), this.inkMat);
		ink.rotation.y = Math.PI;
		ink.position.z = -0.42;
		ink.renderOrder = 2;
		ink.visible = false;
		ink.name = "ink";
		env.add(ink);
		// Folded side and bottom edges, so nothing shows through edge on.
		const edgeMat = paperMat(null, { color: 0xf2f2f0 });
		for (const [a, b, c, x, y] of [
			[0.5, H, 3.4, -W / 2 + 0.25, 0],
			[0.5, H, 3.4, W / 2 - 0.25, 0],
			[W, 0.5, 3.4, 0, -H / 2 + 0.25],
		]) {
			const m = new Mesh(new BoxGeometry(a, b, c), edgeMat);
			m.position.set(x, y, 1.4);
			m.castShadow = true;
			env.add(m);
		}
		// The pocket: V opening at the top.
		const ps = new Shape();
		ps.moveTo(-W / 2, -H / 2);
		ps.lineTo(W / 2, -H / 2);
		ps.lineTo(W / 2, H / 2);
		ps.lineTo(0, H / 2 - VD);
		ps.lineTo(-W / 2, H / 2);
		ps.closePath();
		const pg = new ShapeGeometry(ps);
		remapUV(pg, -W / 2, -H / 2, W, H);
		const pocket = new Mesh(
			pg,
			paperMat(this.tex(new CanvasTexture(paper.pocket))),
		);
		pocket.position.z = 3;
		pocket.castShadow = pocket.receiveShadow = true;
		env.add(pocket);
		env.add(
			lines(
				[
					[-W / 2, H / 2],
					[-W / 2, -H / 2],
					[W / 2, -H / 2],
					[W / 2, H / 2],
					[0, H / 2 - VD],
					[-W / 2, H / 2],
				],
				3.3,
			),
		);
		env.add(
			lines(
				[
					[-W / 2, H / 2],
					[-W / 2, -H / 2],
					[W / 2, -H / 2],
					[W / 2, H / 2],
					[-W / 2, H / 2],
				],
				-0.9,
			),
		);
		// The flap on a hinge that wraps the paper thickness: open it lies on the back (z 0), closed over the pocket (z 5).
		const fs = new Shape();
		fs.moveTo(-W / 2, 0);
		fs.lineTo(W / 2, 0);
		fs.lineTo(0, -FH);
		fs.closePath();
		const fg = new ShapeGeometry(fs);
		remapUV(fg, -W / 2, -FH, W, FH);
		this.flapPivot.position.set(0, H / 2, 2.5);
		env.add(this.flapPivot);
		const fOut = new Mesh(
			fg,
			paperMat(this.tex(new CanvasTexture(paper.flapOut))),
		);
		fOut.position.z = 2.56;
		const fIn = new Mesh(
			fg,
			paperMat(this.tex(new CanvasTexture(paper.flapIn)), { side: BackSide }),
		);
		fIn.position.z = 2.44;
		for (const m of [fOut, fIn]) {
			m.castShadow = m.receiveShadow = true;
			this.flapPivot.add(m);
		}
		const flapEdge: [number, number][] = [
			[-W / 2, 0],
			[0, -FH],
			[W / 2, 0],
		];
		this.flapPivot.add(lines(flapEdge, 2.6), lines(flapEdge, 2.4));
		// The seal: a black square sticker with the symbol.
		const st = this.tex(new CanvasTexture(paper.seal));
		const blk = new MeshStandardMaterial({
			color: 0x0b0b0b,
			roughness: 0.5,
			transparent: true,
			...clip,
		});
		const top = new MeshStandardMaterial({
			map: st,
			roughness: 0.42,
			transparent: true,
			...clip,
		});
		this.sealMats = [blk, top];
		this.seal = new Mesh(new BoxGeometry(SEALS, SEALS, 1.4), [
			blk,
			blk,
			blk,
			blk,
			top,
			blk,
		]);
		this.seal.castShadow = this.seal.receiveShadow = true;
		env.add(this.seal);
	}

	private buildCards(inputs: EnvelopeCardInput[]) {
		const T = this.times;
		const n = inputs.length;
		const geo = new BoxGeometry(1, 1.5, 0.35);
		// Spread and depth in the pocket shrink with the count: ten cards still fit between the back and the pocket.
		const spread = n > 1 ? Math.min(28 / 3, 56 / (n - 1)) : 0;
		const depth = n > 1 ? Math.min(0.55, 2.1 / (n - 1)) : 0;
		return inputs.map((input, i): Card => {
			const top = new Plane(new Vector3(0, -1, 0), 1e5);
			const planes = [this.dockPlane, top];
			const map = input.image ? this.tex(new Texture(input.image)) : null;
			if (map) {
				// An ImageBitmap comes already flipped (WebGL ignores UNPACK_FLIP_Y for it).
				map.flipY = !(
					typeof ImageBitmap !== "undefined" &&
					input.image instanceof ImageBitmap
				);
				map.needsUpdate = true;
			}
			const front = new MeshStandardMaterial({
				map,
				color: map ? 0xffffff : new Color("#f4f4f4"),
				roughness: 0.62,
				clippingPlanes: planes,
				clipShadows: true,
			});
			const side = new MeshStandardMaterial({
				color: 0xf4f4f2,
				roughness: 0.9,
				clippingPlanes: planes,
				clipShadows: true,
			});
			const back = new MeshStandardMaterial({
				color: 0xf6f6f4,
				roughness: 0.9,
				clippingPlanes: planes,
				clipShadows: true,
			});
			const m = new Mesh(geo, [side, side, side, side, front, back]);
			m.castShadow = m.receiveShadow = true;
			m.visible = false;
			this.scene.add(m);
			const k = i - (n - 1) / 2;
			return {
				m,
				mats: [front, side, back],
				top,
				lift: i * T.LIFT_GAP,
				start: T.CARD0 + i * T.CARD_GAP,
				lx: k * spread,
				lz: 0.55 + i * depth,
				rz: ROTS[i % ROTS.length],
				wob: WOB[i % WOB.length],
				x0: 0,
				y0: 0,
				w0: 175,
				dir: 1,
				up: 0,
				shown: true,
			};
		});
	}

	/** Each card's start: its photo box on screen, in shell coordinates. */
	private measureCards() {
		const shell = this.stage.shell.getBoundingClientRect();
		this.dockPlane.constant = -(this.SH / 2 - this.dockTop);
		this.cards.forEach((c, i) => {
			const el = this.input.cards[i]?.el ?? null;
			// A card whose photo is not on screen comes from under the bottom edge.
			const r =
				el?.getBoundingClientRect() ??
				new DOMRect(
					shell.left + this.SW / 2 - 87,
					shell.top + this.SH + 40,
					175,
					262,
				);
			const x = r.left - shell.left;
			const y = r.top - shell.top;
			c.x0 = x + r.width / 2 - this.SW / 2;
			c.y0 = this.SH / 2 - (y + r.height / 2);
			c.w0 = r.width || 175;
			c.dir = c.x0 < 0 ? 1 : -1;
			// Lifted, the card clears the dock.
			c.up = Math.max(
				0,
				y + r.height * (0.5 + 0.42 * 1.07) - this.dockTop + 10,
			);
		});
	}

	/** Screen size or layout changed. */
	resize() {
		this.measure();
		this.placeCatcher();
		this.measureCards();
	}

	/**
	 * Shaders compiled, textures on the GPU and one frame drawn (the canvas is still transparent to the eye) before the
	 * clock starts, so the first frames of the lift do not stall.
	 */
	private async warm() {
		// A stand-in card with the real cards' materials (a map, two clipping planes), kept hidden afterwards so its
		// compiled programs stay in use for them.
		const [c, x] = canvasOf(2, 2);
		x.fillStyle = "#ccc";
		x.fillRect(0, 0, 2, 2);
		this.cards = this.buildCards([{ el: null, image: c }]);
		this.ink = this.tex(new CanvasTexture(canvasOf(4, 4)[0]));
		this.inkMat.uniforms.uMap.value = this.ink;
		this.env.getObjectByName("ink")!.visible = true;
		for (const t of this.textures) {
			await idle();
			this.renderer.initTexture(t);
		}
		this.quiet = true;
		this.pose(this.times.SEAL[1]);
		for (const card of this.cards) card.m.visible = true;
		try {
			await this.renderer.compileAsync(this.scene, this.camera);
		} catch {
			this.renderer.compile(this.scene, this.camera);
		}
		await idle();
		this.render();
		this.stand = this.cards;
		this.cards = [];
		for (const card of this.stand) card.m.visible = false;
		this.env.getObjectByName("ink")!.visible = false;
		this.quiet = false;
		this.pose(-1);
	}

	/**
	 * The Share tap: the chosen photos become cards (their textures uploaded now, small bitmaps), measured from their
	 * boxes on screen. The clock can start right after.
	 */
	begin(stage: EnvelopeStage, input: EnvelopeCards) {
		this.stage = stage;
		this.input = input;
		this.times = envelopeTimes(input.cards.length);
		this.cards = this.buildCards(input.cards);
		for (const c of this.cards) {
			const map = (c.mats[0] as MeshStandardMaterial).map;
			if (map) this.renderer.initTexture(map);
		}
		this.resize();
		this.pose(-1);
		this.render();
	}

	/** Draws the title, the rule, the count and the link: the print shader reveals them from left to right. */
	print({ title, count, link, countLine }: EnvelopePrint) {
		const { EW: W, EH: H } = this.layout;
		const s = 4;
		const [ic, ix] = canvasOf(W * s, H * s);
		ix.scale(s, s);
		ix.fillStyle = "#0d0d0d";
		ix.textAlign = "center";
		const text = title.toUpperCase();
		const maxW = W * 0.84;
		let size = W * 0.135;
		ix.letterSpacing = "0.5px";
		const fit = (line: string, from: number, min: number) => {
			let f = from;
			ix.font = `500 ${f}px ${DISPLAY}`;
			while (f > min && ix.measureText(line).width > maxW) {
				f -= 0.5;
				ix.font = `500 ${f}px ${DISPLAY}`;
			}
			return f;
		};
		size = fit(text, size, W * 0.085);
		ix.font = `500 ${size}px ${DISPLAY}`;
		if (ix.measureText(text).width <= maxW) ix.fillText(text, W / 2, H * 0.56);
		else {
			// Two lines, cut at the space nearest the middle.
			const words = text.split(" ");
			let best = 1;
			let bestGap = Infinity;
			for (let k = 1; k < words.length; k++) {
				const gap = Math.abs(
					words.slice(0, k).join(" ").length - words.slice(k).join(" ").length,
				);
				if (gap < bestGap) {
					bestGap = gap;
					best = k;
				}
			}
			const a =
				words.length > 1
					? words.slice(0, best).join(" ")
					: text.slice(0, Math.ceil(text.length / 2));
			const b =
				words.length > 1
					? words.slice(best).join(" ")
					: text.slice(Math.ceil(text.length / 2));
			const f = Math.min(
				fit(a, W * 0.09, W * 0.04),
				fit(b, W * 0.09, W * 0.04),
			);
			ix.font = `500 ${f}px ${DISPLAY}`;
			ix.fillText(a, W / 2, H * 0.56 - f * 1.02);
			ix.fillText(b, W / 2, H * 0.56);
		}
		ix.letterSpacing = "0px";
		ix.fillRect(W / 2 - 18, H * 0.64, 36, 0.7);
		ix.font = `600 ${W * 0.024}px ${SANS}`;
		ix.letterSpacing = "2px";
		ix.fillText(countLine ?? printCountLine(count), W / 2, H * 0.73);
		ix.textAlign = "left";
		let lf = W * 0.021;
		ix.letterSpacing = "1.4px";
		ix.font = `600 ${lf}px ${SANS}`;
		while (lf > 4 && ix.measureText(link).width > W - 28) {
			lf -= 0.25;
			ix.font = `600 ${lf}px ${SANS}`;
		}
		ix.fillText(link, 14, H - 16);
		this.inkTex?.dispose();
		this.inkTex = new CanvasTexture(ic);
		this.inkTex.anisotropy = Math.min(
			8,
			this.renderer.capabilities.getMaxAnisotropy(),
		);
		this.renderer.initTexture(this.inkTex);
		this.inkMat.uniforms.uMap.value = this.inkTex;
		this.env.getObjectByName("ink")!.visible = true;
	}

	private photo(i: number, visible: boolean) {
		const c = this.cards[i];
		if (this.quiet || c.shown === visible) return;
		c.shown = visible;
		this.input.onPhoto(i, visible);
	}

	/** The whole picture at time t of the sequence (envelopeTimes); idle is a slow float while waiting for the link. */
	pose(t: number, idle = 0) {
		const T = this.times;
		const { EW, EH, FH, VD, CW, CH, SEALS } = this.layout;
		const SH = this.SH;
		const ENV_Y = this.envY;
		const env = this.env;
		this.lastT = t;
		env.visible = t >= 0;
		// The envelope rises with a spring, nods as the flap shuts and the seal lands, flips, then dips and flies up.
		const pe = spring(seg(t, 0.12, 0.64), 0.8, 10.5);
		const px = 0;
		let py = lerp(-SH / 2 - EH - 140, ENV_Y, pe);
		let pz = ENV_Z;
		let rx = -(1 - pe) * 0.55;
		let ry = 0;
		let rz = (1 - pe) * 0.06;
		pz -=
			3 * kick(t, T.FLAP[1] - 0.03, 0.22) +
			5 * kick(t, T.SEAL[0] + 0.55 * (T.SEAL[1] - T.SEAL[0]), 0.24);
		const pf = seg(t, T.FLIP[0], T.FLIP[1]);
		ry += Math.PI * spring(pf, 0.74, 9.5);
		pz += Math.sin(Math.PI * Math.min(pf * 1.25, 1)) * 55;
		rx -= Math.sin(Math.PI * pf) * 0.1;
		const pl = seg(t, T.FLY[0], T.FLY[1]);
		if (pl > 0) {
			const dip = pl < 0.24 ? Math.sin((Math.PI * pl) / 0.24) : 0;
			const q = seg(pl, 0.14, 1);
			const e = q * q * q;
			py += -12 * dip + e * 1150;
			pz += -6 * dip + 38 * eOutCubic(Math.min(q * 2.2, 1)) - 520 * e;
			rz += -0.42 * eInOutSine(q);
			rx += 0.62 * e;
			ry += 0.32 * e;
		}
		py += Math.sin(idle * 2.4) * 2.5 * Math.min(1, idle * 2);
		env.position.set(px, py, pz);
		env.rotation.set(rx, ry, rz);
		// The flap: -PI open, 0 closed.
		this.flapPivot.rotation.x =
			-Math.PI * (1 - eFlap(seg(t, T.FLAP[0], T.FLAP[1])));
		// The seal drops on and squashes.
		const sp = seg(t, T.SEAL[0], T.SEAL[1]);
		this.seal.visible = t >= T.SEAL[0];
		const sy0 = EH / 2 - FH + SEALS * 0.3;
		const sz0 = 5 + 0.7 + 0.06;
		const d = seg(sp, 0, 0.55);
		const e = eInCubic(d);
		this.seal.position.set(0, lerp(sy0 + 10, sy0, e), lerp(sz0 + 70, sz0, e));
		for (const m of this.sealMats) m.opacity = seg(d, 0, 0.4);
		const after = seg(sp, 0.55, 1);
		const squash =
			after > 0 && after < 1
				? Math.exp(-5 * after) * Math.sin(after * Math.PI * 3) * 0.07
				: 0;
		this.seal.rotation.set(
			lerp(0.7, 0, e),
			0,
			lerp(-0.55, 0, eOutCubic(d)) + squash * 0.4,
		);
		this.seal.scale.setScalar((1 + squash) * lerp(1.35, 1, eOutCubic(d)));
		// The print head.
		this.inkMat.uniforms.uP.value =
			t < T.PRINT[0]
				? 0
				: lerp(0, 1.06, eInOutSine(seg(t, T.PRINT[0], T.PRINT[1])));
		// The cards.
		const hoverC = EH / 2 - 0.85 * VD * (1 - (CW / 2 + 20) / (EW / 2)) + CH / 2;
		const finalC = EH / 2 - EH * 0.06 - CH / 2;
		const b0 = V[0];
		const b1 = V[1];
		const b2 = V[2];
		const b3 = V[3];
		this.cards.forEach((c, i) => {
			const m = c.m;
			const u = (t - c.start) / T.CARD_DUR;
			const lt = t - c.lift;
			this.photo(i, lt < 0);
			if (lt < 0) {
				m.visible = false;
				return;
			}
			m.visible = true;
			const sc0 = CW;
			// Lifted: off the page, out from under the dock, a hair toward the centre.
			const lp = spring(clamp(lt / T.LIFT_DUR), 0.72, 9);
			const drift = Math.sin(Math.max(0, lt) * 5 + i) * 2;
			const LS = c.w0 * lerp(1, 0.84, lp);
			const Lx = c.x0 * (1 - 0.1 * lp);
			const Ly = c.y0 + (c.up + 6) * lp + drift * lp;
			const Lz = (80 + i * 6) * lp;
			const Lrx = -0.1 * lp;
			const Lrz = c.dir * -0.025 * lp;
			// Under the select bar only while it waits on the page.
			c.top.constant = u < 0 ? SH / 2 - this.gridTop : 1e5;
			if (u < 0) {
				if (m.parent !== this.scene) this.scene.add(m);
				m.position.set(Lx, Ly, Lz);
				m.rotation.set(Lrx, 0, Lrz);
				m.scale.set(LS, LS, 1);
			} else if (u < 0.64) {
				if (m.parent !== this.scene) this.scene.add(m);
				const f = eFly(u / 0.64);
				b3.set(c.lx, ENV_Y + hoverC, ENV_Z + c.lz);
				b0.set(Lx, Ly, Lz);
				b1.set(lerp(Lx, b3.x, 0.25), lerp(Ly, b3.y, 0.1), Lz + 60);
				b2.set(b3.x, b3.y + 64, b3.z + 150);
				cubic(m.position, b0, b1, b2, b3, f);
				const arc = Math.sin(Math.PI * f);
				m.rotation.set(
					lerp(Lrx, 0, f) - arc * 0.3,
					arc * 0.24 * c.dir,
					lerp(Lrz, c.rz, f) + arc * c.wob,
				);
				const sc = lerp(c.w0 * 0.84, sc0, eInOutCubic(Math.min(f * 1.15, 1)));
				m.scale.set(sc, sc, 1);
			} else {
				if (m.parent !== env) env.add(m);
				const k = eSlide(seg(u, 0.68, 1));
				m.position.set(c.lx, lerp(hoverC, finalC, k), c.lz);
				m.rotation.set(0, 0, c.rz);
				m.scale.set(sc0, sc0, this.cardDepth());
			}
		});
		// The camera: a slow push in, then it follows the lift.
		const D = this.camDist();
		const pc = eInOutSine(seg(t, 0.5, T.FLY[0] + 0.1));
		const pfc = eInOutCubic(seg(t, T.FLY[0] + 0.08, T.FLY[1]));
		this.camera.position.set(
			-12 * pc,
			ENV_Y * 0.3 * pc + 40 * pfc,
			D - 75 * pc + 50 * pfc,
		);
		this.look.set(0, ENV_Y * 0.26 * pc + 110 * pfc, 0);
		this.camera.lookAt(this.look);
	}

	/** Card thickness in the pocket: thinner when ten share it, so they never cut through each other. */
	private cardDepth() {
		const n = this.cards.length;
		return n > 1 ? Math.min(1, Math.min(0.55, 2.1 / (n - 1)) / 0.4) : 1;
	}

	/**
	 * Cancel: every card that left goes back to its photo box from wherever it is, the envelope sinks. Once the flap has
	 * started over the cards, the envelope also fades out quickly, so the cards never cut through the paper.
	 */
	beginReturn() {
		this.back = {
			env: this.env.position.clone(),
			camP: this.camera.position.clone(),
			look: this.look.clone(),
			fade: [],
		};
		for (const c of this.cards) {
			if (!c.m.visible) continue;
			this.scene.attach(c.m);
			c.from = {
				p: c.m.position.clone(),
				q: c.m.quaternion.clone(),
				s: c.m.scale.clone(),
			};
			c.top.constant = 1e5;
		}
		if (this.lastT > this.times.FLAP[0] + 0.05) {
			const fade = new Set<Material>();
			this.env.traverse((o) => {
				const mat = (o as Mesh).material as Material | Material[] | undefined;
				for (const m of Array.isArray(mat) ? mat : mat ? [mat] : [])
					if (m !== this.inkMat) fade.add(m);
			});
			this.back.fade = [...fade].map((m) => {
				const was = m.transparent;
				m.transparent = true;
				return { m, was };
			});
		}
	}

	/** Back to the warm state: no cards, the envelope whole again, nothing printed. */
	reset() {
		this.cards[0]?.m.geometry.dispose();
		for (const c of this.cards) {
			c.m.removeFromParent();
			for (const m of c.mats) {
				const map = (m as MeshStandardMaterial).map;
				if (map) {
					map.dispose();
					this.textures = this.textures.filter((t) => t !== map);
				}
				m.dispose();
			}
		}
		this.cards = [];
		for (const { m, was } of this.back?.fade ?? []) {
			m.transparent = was;
			m.opacity = 1;
		}
		for (const m of this.sealMats) m.opacity = 1;
		this.back = undefined;
		this.inkMat.uniforms.uO.value = 1;
		this.inkMat.uniforms.uMap.value = this.ink;
		this.inkTex?.dispose();
		this.inkTex = null;
		this.env.getObjectByName("ink")!.visible = false;
		this.input = { cards: [], onPhoto: () => {} };
		this.times = envelopeTimes(1);
		this.canvas.style.opacity = "";
		this.pose(-1);
	}

	/** r seconds after Cancel; true once everything is back. */
	poseReturn(r: number) {
		const back = this.back;
		if (!back) return true;
		const n = this.cards.length;
		let done = true;
		// Fading envelope: gone in 0.18 s, the cards wait a beat behind it.
		const fading = back.fade.length > 0;
		if (fading) {
			const o = 1 - seg(r, 0, 0.18);
			for (const { m } of back.fade) m.opacity = o;
			this.inkMat.uniforms.uO.value = o;
			this.env.visible = o > 0;
		}
		const wait = fading ? 0.08 : 0;
		this.cards.forEach((c, i) => {
			if (!c.from) return;
			const p = clamp((r - wait - (n - 1 - i) * 0.04) / 0.42);
			if (p < 1) done = false;
			const e = spring(p, 0.86, 11);
			const m = c.m;
			m.position.lerpVectors(c.from.p, V[0].set(c.x0, c.y0, 0), e);
			m.quaternion.slerpQuaternions(c.from.q, IDENTITY, Math.min(1, e));
			m.scale.set(
				lerp(c.from.s.x, c.w0, e),
				lerp(c.from.s.y, c.w0, e),
				lerp(c.from.s.z, 1, e),
			);
			if (p >= 1) {
				m.visible = false;
				this.photo(i, true);
			}
		});
		const pe = eInCubic(seg(r, 0, 0.4));
		this.env.position.set(
			back.env.x,
			lerp(back.env.y, -this.SH / 2 - this.layout.EH - 160, pe),
			back.env.z,
		);
		if (r < 0.4) done = false;
		const pc = eOutCubic(seg(r, 0, 0.4));
		this.camera.position.lerpVectors(
			back.camP,
			V[1].set(0, 0, this.camDist()),
			pc,
		);
		this.camera.lookAt(V[2].lerpVectors(back.look, V[3].set(0, 0, 0), pc));
		return done;
	}

	render() {
		this.renderer.render(this.scene, this.camera);
	}

	dispose() {
		const materials = new Set<Material>();
		this.scene.traverse((o: Object3D) => {
			const mesh = o as Mesh;
			if (mesh.geometry) mesh.geometry.dispose();
			const mat = mesh.material as Material | Material[] | undefined;
			if (Array.isArray(mat)) mat.forEach((m) => materials.add(m));
			else if (mat) materials.add(mat);
		});
		for (const c of [...this.cards, ...this.stand]) {
			c.m.geometry.dispose();
			c.mats.forEach((m) => materials.add(m));
		}
		materials.forEach((m) => m.dispose());
		this.textures.forEach((t) => t.dispose());
		this.inkTex?.dispose();
		this.renderer.dispose();
		this.renderer.forceContextLoss();
	}
}

const V = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const IDENTITY = new Quaternion();

function cubic(
	out: Vector3,
	p0: Vector3,
	p1: Vector3,
	p2: Vector3,
	p3: Vector3,
	t: number,
) {
	const u = 1 - t;
	return out
		.set(0, 0, 0)
		.addScaledVector(p0, u * u * u)
		.addScaledVector(p1, 3 * u * u * t)
		.addScaledVector(p2, 3 * u * t * t)
		.addScaledVector(p3, t * t * t);
}
