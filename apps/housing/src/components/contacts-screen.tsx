// Contacts: who was written to, where each one is, and what waits for the person. The table sorts and
// filters; a row opens everything that happened with this contact.

import { dayIn } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import { useViewer } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import {
	type ColumnDef,
	DataTable,
	inSet,
	SortHeader,
} from "@lifewright/ui/data-table";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@lifewright/ui/dropdown-menu";
import { EmptyState } from "@lifewright/ui/empty-state";
import { useLast } from "@lifewright/ui/hooks";
import { Anchor, ButtonLink } from "@lifewright/ui/link";
import { PageBody } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { ResponsiveSheet, SheetActions } from "@lifewright/ui/responsive-sheet";
import { StatusPill } from "@lifewright/ui/status-pill";
import { Part, Well } from "@lifewright/ui/well";
import { MessageSquareIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";

import type { ContactRow, StepKind } from "#/housing/contract";

import { useActions } from "./actions";
import { useTexts } from "./bits";
import {
	EditContactForm,
	NewStepForm,
	NewVisitForm,
	type OpenForm,
} from "./forms";
import { CHANNELS, STAGES, STEPS } from "./words";

export function ContactsScreen({
	contacts,
	contact,
	onOpen,
}: {
	contacts: ContactRow[];
	contact: ContactRow | null;
	onOpen: (id: string | null) => void;
}) {
	const t = useTexts();
	const shown = useLast(contact);
	const waiting = contacts.filter((c) => c.waits).length;
	// what waits first, and in each half the newest first, as they came
	const inOrder = useMemo(
		() => [
			...contacts.filter((c) => c.waits),
			...contacts.filter((c) => !c.waits),
		],
		[contacts],
	);
	const columns = useMemo(
		(): ColumnDef<ContactRow, unknown>[] => [
			{
				id: "home",
				accessorFn: (c) => `${c.homeName} ${c.name ?? ""}`,
				header: ({ column }) => <SortHeader column={column} title="Home" />,
				meta: { label: "Home" },
				enableHiding: false,
				cell: ({ row: { original: c } }) => (
					<span className="flex min-w-0 flex-col">
						<span className="line-clamp-2 font-medium text-body">
							{c.homeName}
						</span>
						<span className="text-meta text-muted-foreground">
							{c.name ?? "Name not said"}
						</span>
					</span>
				),
			},
			{
				id: "stage",
				accessorFn: (c) => STAGES[c.stage].label,
				filterFn: inSet,
				header: ({ column }) => <SortHeader column={column} title="Step" />,
				meta: { label: "Step" },
				cell: ({ row: { original: c } }) => (
					<span className="flex flex-col items-start gap-1">
						<StatusPill size="sm" status={STAGES[c.stage].status}>
							{STAGES[c.stage].label}
						</StatusPill>
						<span className="text-caption text-muted-foreground sm:hidden">
							{t.day(c.since)}
						</span>
					</span>
				),
			},
			{
				id: "since",
				accessorKey: "since",
				header: ({ column }) => <SortHeader column={column} title="Since" />,
				meta: { label: "Since", className: "hidden sm:table-cell" },
				cell: ({ row: { original: c } }) => t.day(c.since),
			},
			{
				id: "channel",
				accessorFn: (c) => CHANNELS[c.channel],
				header: "How",
				meta: { label: "How", className: "hidden md:table-cell" },
			},
			{
				id: "waits",
				accessorFn: (c) => c.waits ?? "",
				header: "Waits for you",
				meta: { label: "Waits for you", className: "hidden lg:table-cell" },
				cell: ({ row: { original: c } }) => c.waits ?? "Nothing",
			},
		],
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- the formats of a person do not change on a screen
		[],
	);
	return (
		<>
			<PageHeader
				title="Contacts"
				description={
					contacts.length
						? `${plural(contacts.length, "contact")}, ${waiting || "nothing"} waiting for you`
						: undefined
				}
			/>
			<PageBody>
				{contacts.length ? (
					<DataTable
						data={inOrder}
						columns={columns}
						facets={[{ column: "stage", title: "Step" }]}
						searchLabel="Search your contacts"
						searchPlaceholder="Search a home or a name"
						onRowClick={(c) => onOpen(c.id)}
						rowLabel={(c) => `Open ${c.name ?? c.homeName}`}
						empty="Nothing matches."
						minWidth="0"
					/>
				) : (
					<EmptyState
						icon={MessageSquareIcon}
						title="Nobody written to yet"
						description="Open a home to ask your assistant for a message, or to write down one you sent."
						action={
							<ButtonLink size="lg" className="px-5" to="/homes">
								See the homes
							</ButtonLink>
						}
					/>
				)}
			</PageBody>
			{shown ? (
				<ContactSheet
					key={shown.id}
					contact={contact ?? shown}
					open={contact !== null}
					onClose={() => onOpen(null)}
				/>
			) : null}
		</>
	);
}

function ContactSheet({
	contact: c,
	open,
	onClose,
}: {
	contact: ContactRow;
	open: boolean;
	onClose: () => void;
}) {
	const t = useTexts();
	const actions = useActions();
	const today = dayIn(useViewer().timeZone);
	const [view, setView] = useState<OpenForm | null>(null);
	const back = () => setView(null);
	const note = (kind: StepKind) =>
		setView({
			key: `step-${kind}`,
			title: STEPS.find((s) => s.value === kind)?.label ?? "",
			form: (
				<NewStepForm contact={c.id} kind={kind} today={today} done={back} />
			),
		});
	const edit = () =>
		setView({
			key: "edit",
			title: "Edit this contact",
			form: <EditContactForm contact={c} done={back} />,
		});
	const visit = () =>
		setView({
			key: "visit",
			title: "Add a visit",
			form: (
				<NewVisitForm
					home={c.homeId}
					from={{ who: c.name, phone: c.phone }}
					answer={c.stage === "answered" ? c.steps.at(-1)?.note : null}
					done={back}
				/>
			),
		});
	// what most often comes next is one tap away, the rest under "Something else"
	const next: StepKind =
		c.stage === "prepared"
			? "written"
			: c.stage === "answered"
				? "replied"
				: "answered";
	const reach = [
		c.phone && { href: `tel:${c.phone.replace(/[^+\d]/g, "")}`, text: c.phone },
		c.email && { href: `mailto:${c.email}`, text: c.email },
	].filter((x) => x !== null && x !== "");
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={(o) => {
				if (o) return;
				back();
				onClose();
			}}
			title={view?.title ?? c.name ?? "Name not said"}
			onBack={view ? back : undefined}
			backLabel="Contact"
			bodyKey={view?.key ?? "content"}
			footer={
				<SheetActions
					secondary={
						<DropdownMenu>
							<DropdownMenuTrigger className="inline-flex h-9 items-center rounded-full border border-border px-4 font-medium text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11">
								Something else
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start" className="w-52">
								<DropdownMenuGroup>
									<DropdownMenuItem onClick={visit}>
										They offer a visit
									</DropdownMenuItem>
									{STEPS.filter((s) => s.value !== next).map((s) => (
										<DropdownMenuItem
											key={s.value}
											onClick={() => note(s.value)}
										>
											{s.label}
										</DropdownMenuItem>
									))}
								</DropdownMenuGroup>
							</DropdownMenuContent>
						</DropdownMenu>
					}
					primary={
						<Button size="lg" onClick={() => note(next)}>
							{STEPS.find((s) => s.value === next)?.label}
						</Button>
					}
				/>
			}
		>
			{view ? (
				view.form
			) : (
				<div className="flex flex-col gap-6">
					<div className="flex flex-col items-start gap-2">
						<StatusPill status={STAGES[c.stage].status}>
							{STAGES[c.stage].label}
						</StatusPill>
						{c.waits ? <p className="text-body">{c.waits}</p> : null}
						<ButtonLink
							to="/homes"
							search={{ home: c.homeId }}
							variant="link"
							className="h-auto! whitespace-normal p-0! text-left text-body"
						>
							{c.homeName}
						</ButtonLink>
						{reach.map((r) => (
							<Anchor
								key={r.href}
								href={r.href}
								className="rounded-sm text-body text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring dark:text-primary-strong"
							>
								{r.text}
							</Anchor>
						))}
					</div>
					{c.namesHour ? (
						<Well className="flex flex-col items-start gap-2">
							<p className="text-pretty text-body">
								Their answer names an hour. If they offer a visit, add it: it is
								not among your visits yet.
							</p>
							<Button variant="outline" onClick={visit}>
								Add the visit
							</Button>
						</Well>
					) : null}
					<Part
						title={
							c.stage === "prepared" ? "The message, not sent" : "The message"
						}
						action={
							<Button
								variant="quiet"
								size="sm"
								className="-mr-2.5"
								onClick={edit}
							>
								Edit
							</Button>
						}
					>
						<Well>
							<p className="whitespace-pre-line break-words text-body">
								{c.message ?? (
									<span className="text-muted-foreground">
										The words were not kept.
									</span>
								)}
							</p>
						</Well>
					</Part>
					<Part title="What happened">
						{c.steps.length ? (
							<ol className="flex flex-col">
								{c.steps.map((s, i) => (
									<li
										// a visit has no id of its own here
										key={s.id ?? `${s.kind}-${s.day}-${i}`}
										className="relative flex gap-3 pb-4 last:pb-0 not-last:before:absolute not-last:before:top-4 not-last:before:bottom-0 not-last:before:left-[3.5px] not-last:before:w-px not-last:before:bg-border"
									>
										<span
											aria-hidden="true"
											className="mt-1.5 size-2 shrink-0 rounded-full bg-foreground/50"
										/>
										<span className="flex min-w-0 flex-1 flex-col">
											<span className="text-body">{STAGES[s.kind].label}</span>
											<span className="text-meta text-muted-foreground">
												{t.day(s.day)}
											</span>
											{s.note ? (
												<span className="whitespace-pre-line break-words text-body text-muted-foreground">
													{s.note}
												</span>
											) : null}
										</span>
										{s.id ? (
											<Button
												variant="ghost"
												size="icon"
												className="-my-1.5 pointer-coarse:size-11"
												disabled={actions.busy}
												aria-label={`Remove "${STAGES[s.kind].label}"`}
												onClick={() => void actions.removeStep(s.id ?? "")}
											>
												<XIcon aria-hidden="true" />
											</Button>
										) : null}
									</li>
								))}
							</ol>
						) : (
							<p className="text-body text-muted-foreground">
								Nothing left yet.
							</p>
						)}
					</Part>
					<Button
						variant="quiet"
						size="sm"
						className="-ml-2.5 self-start text-muted-foreground"
						disabled={actions.busy}
						onClick={async () => {
							if (await actions.removeContact(c.id)) onClose();
						}}
					>
						Remove this contact
					</Button>
				</div>
			)}
		</ResponsiveSheet>
	);
}
