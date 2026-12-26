// The first screen: write a line, see the days. A new line shows at once, before the server answers
// (useOptimistic); if the write fails it goes away and a message says why.

import { formatDay } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { EmptyState } from "@lifewright/ui/empty-state";
import { Input } from "@lifewright/ui/input";
import { PageBody, Section, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { RowList } from "@lifewright/ui/rows";
import { cn } from "@lifewright/ui/utils";
import { ListIcon, XIcon } from "lucide-react";
import { startTransition, useOptimistic, useState } from "react";

import type { Entry, Log } from "./contract";
import { addEntry, removeEntry, restoreEntry } from "./log.functions";

export function LogScreen({ log }: { log: Log }) {
	const { locale } = useViewer();
	const { run } = useWrite();
	const [body, setBody] = useState("");
	const [entries, change] = useOptimistic(
		log.entries,
		(list: Entry[], c: { add: Entry } | { remove: string }) =>
			"add" in c ? [c.add, ...list] : list.filter((e) => e.id !== c.remove),
	);

	const add = () => {
		const line = body.trim();
		if (!line) return;
		setBody("");
		startTransition(async () => {
			change({ add: { id: "new", day: log.today, body: line } });
			const saved = await run(() => addEntry({ data: { body: line } }));
			// not saved: the words come back in the field, nothing typed is lost
			if (!saved) setBody((now) => now || line);
		});
	};
	const remove = ({ id }: Entry) =>
		startTransition(async () => {
			change({ remove: id });
			await run(() => removeEntry({ data: { id } }), {
				success: "Line removed",
				undo: () => restoreEntry({ data: { id } }),
			});
		});

	const days = [...new Set(entries.map((e) => e.day))].sort().reverse();
	const today = entries.filter((e) => e.day === log.today).length;
	return (
		<>
			<PageHeader title="Log" description={`${today} of ${log.goal} today`} />
			<PageBody>
				<form
					className="flex gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						add();
					}}
				>
					<Input
						aria-label="New line"
						placeholder="What happened?"
						value={body}
						maxLength={280}
						onChange={(e) => setBody(e.target.value)}
						className="h-11"
					/>
					<Button type="submit" className="h-11" disabled={!body.trim()}>
						Add
					</Button>
				</form>
				{entries.length === 0 ? (
					<EmptyState
						icon={ListIcon}
						title="Nothing yet"
						description="Your first line shows up here."
					/>
				) : null}
				{days.map((day) => (
					<Section
						key={day}
						title={day === log.today ? "Today" : formatDay(day, locale)}
					>
						<RowList inset={16} className={cn(SURFACE, "overflow-hidden")}>
							{entries
								.filter((e) => e.day === day)
								.map((e) => (
									<li key={e.id} className="flex items-center gap-3 py-1 pl-4">
										<span className="min-w-0 flex-1 py-2.5 text-body break-words">
											{e.body}
										</span>
										<Button
											variant="ghost"
											size="icon"
											aria-label={`Remove “${e.body}”`}
											onClick={() => remove(e)}
										>
											<XIcon />
										</Button>
									</li>
								))}
						</RowList>
					</Section>
				))}
			</PageBody>
		</>
	);
}
