import { createContext, useContext } from "react";

import type { SourceMeta } from "./protocol";

// moments: every timestamp the answer cites in that source, so the player can list them as jump points
// context: the answer's sentence around the chip, used to find and highlight the cited passage
// contexts: the answer's sentence for each cited moment (keyed by mm:ss), used when the player switches moment
// anchor: the chip that opened the player, kept in view while the layout narrows
export type PlayerTarget = {
	source: SourceMeta;
	t?: string | null;
	moments?: string[];
	context?: string;
	contexts?: Record<string, string>;
	anchor?: HTMLElement | null;
};

type Ctx = {
	lookup: (id: string) => SourceMeta | undefined;
	open: (target: PlayerTarget) => void;
	highlight: string | null;
	/** 1-based number of the source, matching the numbered source cards under the answer */
	index: (id: string) => number | undefined;
	moments: (id: string) => string[];
	/** true when the agent read the transcript at this moment (within a minute) before citing it */
	verified: (id: string, t: string | null) => boolean;
};

export const SourcesContext = createContext<Ctx>({
	lookup: () => undefined,
	open: () => {},
	highlight: null,
	index: () => undefined,
	moments: () => [],
	verified: () => false,
});
export const useSources = () => useContext(SourcesContext);

/** The source and moment loaded in the player, so the chip that opened it can show it is playing. */
export const PlayingContext = createContext<{
	id: string;
	t: string | null;
} | null>(null);
export const usePlaying = () => useContext(PlayingContext);

export const PlayerContext = createContext<(t: PlayerTarget) => void>(() => {});
export const usePlayer = () => useContext(PlayerContext);
