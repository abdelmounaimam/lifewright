// The barcode reader, loaded only when the scanner opens (a dynamic import of this module): the
// standard BarcodeDetector API from the `barcode-detector` ponyfill on zxing-wasm, the same on every
// phone (iOS Safari has no native one). Its .wasm is served by the app itself (a hashed file under
// /assets/, which the service worker keeps), never from a CDN, so scanning works offline and the CSP
// stays closed.

import { BarcodeDetector, prepareZXingModule } from "barcode-detector/ponyfill";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

export const FORMATS = [
	"ean_13",
	"ean_8",
	"upc_a",
	"upc_e",
	"qr_code",
] as const;

let ready: Promise<BarcodeDetector> | null = null;

/** The detector, once its wasm module is compiled (shared by every scanner opening). */
export function detector(): Promise<BarcodeDetector> {
	ready ??= prepareZXingModule({
		overrides: {
			locateFile: (path: string, prefix: string) =>
				path.endsWith(".wasm") ? wasmUrl : prefix + path,
		},
		fireImmediately: true,
	}).then(() => new BarcodeDetector({ formats: [...FORMATS] }));
	ready.catch(() => {
		ready = null;
	});
	return ready;
}

export { wasmUrl };
