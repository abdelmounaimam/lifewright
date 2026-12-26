import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { ContactsScreen } from "#/components/contacts-screen";
import { getContacts } from "#/housing/api.functions";
import { text } from "#/lib/search";

export const Route = createFileRoute("/_app/contacts")({
	head: pageHead("Contacts"),
	validateSearch: (s: Record<string, unknown>): { contact?: string } => ({
		contact: text(s.contact),
	}),
	loader: async () => {
		const contacts = await cachedRead("contacts", () => getContacts());
		const asOf = cachedAt(contacts);
		return { contacts, asOf, fromCache: asOf !== undefined };
	},
	component: Contacts,
	pendingComponent: () => <PageSkeleton title="Contacts" kind="table" />,
	errorComponent: (p) => <ScreenError {...p} title="Contacts" />,
});

function Contacts() {
	const { contacts } = Route.useLoaderData();
	const { contact } = Route.useSearch();
	const navigate = Route.useNavigate();
	return (
		<ContactsScreen
			contacts={contacts}
			contact={contacts.find((c) => c.id === contact) ?? null}
			onOpen={(id) =>
				void navigate({
					search: { contact: id ?? undefined },
					replace: id === null,
					resetScroll: false,
				})
			}
		/>
	);
}
