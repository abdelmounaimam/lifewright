// Every write of the screens, with what it says once done and its Undo. One place, so that the same act
// says the same words on every screen.

import { useWrite } from "@lifewright/app/screen";

import * as api from "#/housing/api.functions";
import type {
	Choice,
	ContactPatch,
	FactsPatch,
	HomeRow,
	NewContact,
	NewHome,
	NewStep,
	NewVisit,
	NewWay,
	PaperPatch,
	SearchPatch,
	VisitPatch,
	VisitRequest,
} from "#/housing/contract";

const REQUESTED = "Written down. Your assistant shows you the answer first.";

export function useActions() {
	const { run, busy } = useWrite();
	return {
		busy,

		paste: (text: string) =>
			run(() => api.paste({ data: text }), {
				success: ({ added, known, before }) =>
					!added.length
						? `You already have ${known.length === 1 ? "this one" : "all of them"}.${before.length ? " Your words are kept with it." : ""}`
						: [
								added.length === 1
									? "Kept. Ask your assistant to read it."
									: `${added.length} homes kept. Ask your assistant to read them.`,
								known.length ? `You already had ${known.length} more.` : "",
							]
								.filter(Boolean)
								.join(" "),
				undo: async ({ added, before }) => {
					for (const was of before) await api.putFactsBack({ data: was });
					for (const id of added)
						await api.setHomeRemoved({ data: { id, removed: true } });
				},
			}),
		addHome: (home: NewHome) =>
			run(() => api.addHome({ data: home }), {
				success: (r) =>
					r.was === "joined"
						? `A home you already have: ${r.why}`
						: r.was === "known"
							? "You already have this one"
							: r.maybe.some((m) => m.writtenOn.length)
								? "Home added. You may have written for it already."
								: "Home added",
				undo: async (r) => {
					if (r.was !== "known")
						await api.setHomeRemoved({ data: { id: r.row, removed: true } });
					// it was there: only what was added to it goes
					else if (r.before) await api.putFactsBack({ data: r.before });
				},
			}),
		updateHome: (id: string, facts: FactsPatch) =>
			run(() => api.updateHome({ data: { id, facts } }), {
				success: (r) =>
					r.why === null ? "Saved" : `A home you already have: ${r.why}`,
				undo: (r) => api.putFactsBack({ data: r.before }),
			}),
		decide: (home: Pick<HomeRow, "id">, choice: Choice) =>
			run(() => api.decideHome({ data: { id: home.id, choice } }), {
				success:
					choice.decision === "kept"
						? "Kept"
						: choice.decision === "refused"
							? "Refused"
							: "Back with the ones to look at",
				undo: (r) => api.decideHome({ data: { id: r.id, choice: r.before } }),
			}),
		join: (id: string, to: string) =>
			run(() => api.joinHomes({ data: { id, to } }), {
				success: "One home now",
				undo: (r) =>
					api.separateHomes({ data: { id: r.row, from: r.id, sure: false } }),
			}),
		/** `were`: joined until now, so the way back is to join them again. */
		separate: (id: string, from: string, were: boolean) =>
			run(() => api.separateHomes({ data: { id, from, sure: true } }), {
				success: "Two homes. You will not be asked again.",
				undo: (r) =>
					were
						? api.joinHomes({ data: { id: r.id, to: r.from } })
						: api.separateHomes({
								data: { id: r.id, from: r.from, sure: false },
							}),
			}),
		removeHome: (id: string) =>
			run(() => api.setHomeRemoved({ data: { id, removed: true } }), {
				success: "Off your list",
				undo: () => api.setHomeRemoved({ data: { id, removed: false } }),
			}),
		setWay: (from: string, to: string | null, way: NewWay | null) =>
			run(() => api.setWay({ data: { from, to, way } }), {
				success: way ? "Travel time saved" : "Travel time removed",
				undo: (r) => api.setWay({ data: { from, to, way: r.before } }),
			}),

		addContact: (contact: NewContact) =>
			run(() => api.addContact({ data: contact }), {
				success: contact.writtenOn ? "Written down" : "Message kept, not sent",
				undo: (r) =>
					api.setContactRemoved({ data: { id: r.id, removed: true } }),
			}),
		updateContact: (id: string, patch: ContactPatch) =>
			run(() => api.updateContact({ data: { id, patch } }), {
				success: "Saved",
				undo: (r) => api.updateContact({ data: { id, patch: r.before } }),
			}),
		removeContact: (id: string) =>
			run(() => api.setContactRemoved({ data: { id, removed: true } }), {
				success: "Contact removed",
				undo: () => api.setContactRemoved({ data: { id, removed: false } }),
			}),
		addStep: (step: NewStep) =>
			run(() => api.addStep({ data: step }), {
				success: "Written down",
				undo: (r) => api.setStepRemoved({ data: { id: r.id, removed: true } }),
			}),
		removeStep: (id: string) =>
			run(() => api.setStepRemoved({ data: { id, removed: true } }), {
				success: "Step removed",
				undo: () => api.setStepRemoved({ data: { id, removed: false } }),
			}),

		addVisit: (visit: NewVisit) =>
			run(
				async () => {
					const added = await api.addVisit({ data: visit });
					if (added.known)
						throw new Error(
							"This visit is there already. Open it to change it.",
						);
					return added;
				},
				{
					success: (r) =>
						r.late
							? "Visit added. Its hour has passed: check the date, or say how it was."
							: "Visit added",
					undo: (r) =>
						api.setVisitRemoved({ data: { id: r.id, removed: true } }),
				},
			),
		updateVisit: (id: string, patch: VisitPatch, success = "Saved") =>
			run(() => api.updateVisit({ data: { id, patch } }), {
				success,
				undo: (r) => api.updateVisit({ data: { id, patch: r.before } }),
			}),
		removeVisit: (id: string) =>
			run(() => api.setVisitRemoved({ data: { id, removed: true } }), {
				success: "Visit removed",
				undo: () => api.setVisitRemoved({ data: { id, removed: false } }),
			}),
		askVisit: (request: VisitRequest) =>
			run(() => api.askVisit({ data: request }), {
				success: REQUESTED,
				undo: (r) => api.withdraw({ data: r.id }),
			}),
		askMessage: (home: string, note: string | null) =>
			run(() => api.askMessage({ data: { home, note } }), {
				success: "Written down. Your assistant shows you the message first.",
				undo: (r) => api.withdraw({ data: r.id }),
			}),
		withdraw: (id: string) =>
			run(() => api.withdraw({ data: id }), { success: "Taken back" }),

		saveSearch: (patch: SearchPatch) =>
			run(() => api.saveSearch({ data: patch }), {
				success: "Saved",
				undo: (r) => api.saveSearch({ data: r.before }),
			}),
		addPaper: (name: string) =>
			run(() => api.addPaper({ data: { name } }), {
				success: "On the list",
				undo: (r) => api.setPaperRemoved({ data: { id: r.id, removed: true } }),
			}),
		updatePaper: (id: string, patch: PaperPatch) =>
			run(() => api.updatePaper({ data: { id, patch } }), {
				success: patch.ready ? "Ready" : "Saved",
				undo: (r) => api.updatePaper({ data: { id, patch: r.before } }),
			}),
		removePaper: (id: string) =>
			run(() => api.setPaperRemoved({ data: { id, removed: true } }), {
				success: "Off the list",
				undo: () => api.setPaperRemoved({ data: { id, removed: false } }),
			}),
	};
}
export type Actions = ReturnType<typeof useActions>;
