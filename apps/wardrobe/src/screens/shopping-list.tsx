import { dayIn } from "@lifewright/app/dates";
import { useViewer, useWrite } from "@lifewright/app/screen";
import { Button } from "@lifewright/ui/button";
import { Anchor, Link } from "@lifewright/ui/link";
import { PageHeader } from "@lifewright/ui/page-header";
import { cn } from "@lifewright/ui/utils";
import { getRouteApi } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";

import { CheckIcon } from "#/components/icons";
import { PieceImage } from "#/components/piece-image";
import { NoPhoto } from "#/components/slot-icons";
import { type ListLine, type ShoppingList, slotOf } from "#/lib/contract";
import { useFormat } from "#/lib/format";
import { SIZES } from "#/lib/images";
import { setBought } from "#/outfits/outfits.functions";

const route = getRouteApi("/_app/shopping-list");

/** The pieces of the approved outfits, once each, against the budget. What is bought stays, crossed off, at the end. */
export function ShoppingListPage() {
	const list = route.useLoaderData();
	return (
		<>
			<PageHeader title="List to buy" back />
			<div className="flex max-w-4xl flex-col gap-8">
				{list.lines.length === 0 ? (
					<p className="max-w-prose text-sm text-muted-foreground">
						Nothing yet. Open one of{" "}
						<Link to="/outfits" className="underline">
							your outfits
						</Link>{" "}
						and tap Approve, next to Like: its pieces land here, without those
						you own.
					</p>
				) : (
					<>
						<p className="text-sm text-muted-foreground">
							Every piece of the {list.approvedOutfits} approved outfit
							{list.approvedOutfits === 1 ? "" : "s"}. One that shows up in
							several of them is a safe buy.
						</p>
						<Sums list={list} />
						<ul className="flex flex-col">
							{list.lines.map((line) => (
								<Line key={`${line.pieceId}:${line.colour.code}`} line={line} />
							))}
						</ul>
					</>
				)}
			</div>
		</>
	);
}

/** What is left to buy and what was bought, against the budget when there is one. */
function Sums({ list }: { list: ShoppingList }) {
	const { money, shortDay } = useFormat();
	const { budget } = list;
	const all = list.toBuy + list.bought;
	const over = budget !== null && all > budget.amount;
	const share = (n: number) =>
		`${Math.min(100, (n / Math.max(budget?.amount ?? 0, all, 1)) * 100)}%`;
	return (
		<div className="flex flex-col gap-2">
			<div className="flex justify-between gap-3 text-sm tabular-nums">
				<span className="caps">
					To buy
					{budget?.by && ` · by ${shortDay(budget.by)}`}
				</span>
				<span className={cn(over && "text-destructive")}>
					{money(list.toBuy, budget?.currency)}
					{budget &&
						` / ${money(budget.amount - list.bought, budget.currency)}`}
				</span>
			</div>
			{budget && (
				<div className="flex h-0.5 bg-border">
					<div
						className="h-full bg-foreground/40"
						style={{ width: share(list.bought) }}
					/>
					<div
						className={cn("h-full", over ? "bg-destructive" : "bg-primary")}
						style={{ width: share(list.toBuy) }}
					/>
				</div>
			)}
			<p className="text-xs text-muted-foreground">
				{[
					list.bought > 0 &&
						`${money(list.bought, budget?.currency)} bought${budget ? `, of a budget of ${money(budget.amount, budget.currency)}` : ""}`,
					...list.others.map(
						(o) =>
							`${money(o.toBuy, o.currency)} more in ${o.currency}, not converted`,
					),
					list.unpriced > 0 &&
						`${list.unpriced} piece${list.unpriced === 1 ? "" : "s"} without a price`,
				]
					.filter(Boolean)
					.join(" · ")}
			</p>
			{!budget && (
				<p className="text-xs text-muted-foreground">
					No budget said yet.{" "}
					<Link
						to="/settings"
						hash="budget"
						className="text-foreground underline underline-offset-2"
					>
						Say one
					</Link>{" "}
					and the list is held against it.
				</p>
			)}
		</div>
	);
}

function Line({ line }: { line: ListLine }) {
	const { run, busy } = useWrite();
	const { price, shortDay } = useFormat();
	const { timeZone } = useViewer();
	const bought = line.boughtDay !== null;
	const set = (day: string | null) =>
		setBought({
			data: { pieceId: line.pieceId, colour: line.colour.code, day },
		});
	return (
		<li className="flex items-center gap-4 py-2">
			<Link
				to="/piece/$id"
				params={{ id: line.pieceId }}
				search={{ colour: line.colour.code }}
				className={cn("size-20 shrink-0 bg-tile", bought && "opacity-50")}
				aria-label={`Open ${line.name}`}
			>
				{line.photo ? (
					<PieceImage
						photo={line.photo}
						sizes={SIZES.thumb}
						className="size-full object-contain mix-blend-multiply dark:mix-blend-normal"
					/>
				) : (
					<NoPhoto slot={slotOf(line.category)} />
				)}
			</Link>
			<div className="min-w-0 flex-1">
				{line.brand && (
					<p className="caps truncate text-muted-foreground">{line.brand}</p>
				)}
				<p className={cn("truncate text-sm", bought && "line-through")}>
					{line.name}
				</p>
				<p className="text-xs text-muted-foreground">
					{line.colour.name} · in {line.outfitIds.length} approved outfit
					{line.outfitIds.length === 1 ? "" : "s"}
				</p>
				<p className="text-xs text-muted-foreground">
					{bought
						? `Bought on ${shortDay(line.boughtDay as string)}`
						: line.price !== null && `Price read on ${shortDay(line.readDay)}`}
				</p>
			</div>
			<div className="flex shrink-0 flex-col items-end gap-1">
				{line.url ? (
					<Anchor
						href={line.url}
						target="_blank"
						rel="noreferrer"
						className="flex items-center gap-1 py-1 text-sm tabular-nums underline-offset-2 hover:underline"
						aria-label={`Open the page of ${line.name}, ${price(line.price, line.currency)}`}
					>
						{price(line.price, line.currency)}
						<ArrowUpRightIcon className="size-4" />
					</Anchor>
				) : (
					<span className="text-sm tabular-nums">
						{price(line.price, line.currency)}
					</span>
				)}
				<Button
					variant={bought ? "ghost" : "outline"}
					size="sm"
					disabled={busy}
					aria-pressed={bought}
					onClick={() =>
						void run(() => set(bought ? null : dayIn(timeZone)), {
							success: bought ? "Back on the list" : "Bought",
							undo: () => set(line.boughtDay),
						})
					}
				>
					<CheckIcon className="size-3.5" />
					{bought ? "Bought" : "I bought it"}
				</Button>
			</div>
		</li>
	);
}
