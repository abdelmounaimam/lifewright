import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vite-plus/test";

// a busy computer draws slowly: what is waited for is late there, not missing
configure({ asyncUtilTimeout: 10_000 });

declare global {
	var __UI_SDK_STRICT__: boolean | undefined;
}
globalThis.__UI_SDK_STRICT__ = true;

// jsdom's gaps that popups need (ui-sdk testing guide)
HTMLElement.prototype.showPopover = () => {};
HTMLElement.prototype.hidePopover = () => {};
Element.prototype.getAnimations = () => [];
Element.prototype.scrollIntoView = () => {};
Element.prototype.checkVisibility = () => true;
Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
document.elementFromPoint = () => null;
document.elementsFromPoint = () => [];
globalThis.ResizeObserver ??= class {
	observe() {}
	unobserve() {}
	disconnect() {}
};
window.matchMedia ??= (query: string) =>
	({
		matches: false,
		media: query,
		addEventListener() {},
		removeEventListener() {},
		addListener() {},
		removeListener() {},
		onchange: null,
		dispatchEvent: () => false,
	}) as MediaQueryList;
document.head.append(
	Object.assign(document.createElement("style"), {
		textContent: "[popover] { display: block !important }",
	}),
);

afterEach(cleanup);
