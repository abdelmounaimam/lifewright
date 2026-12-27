import type { ReactNode } from "react";

/** The title of a sheet that adds or changes something, in the face of the app's name. */
export const SheetTitle = ({ children }: { children: ReactNode }) => (
	<span className="wordmark text-3xl font-normal">{children}</span>
);
