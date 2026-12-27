import { Link } from "@lifewright/ui/link";
import {
	Message,
	MessageActions,
	MessageContent,
} from "@lifewright/ui/message";
import { Spinner } from "@lifewright/ui/spinner";

import { AskChips } from "#/components/stylist/ask-chips";
import { ItemCarousel } from "#/components/stylist/item-carousel";
import { LookCard, LookCardSkeleton } from "#/components/stylist/look-card";
import { MessageFeedback } from "#/components/stylist/message-feedback";
import { PickCard } from "#/components/stylist/pick-card";
import { RichText } from "#/components/stylist/rich-text";
import {
	SeriesBoard,
	SeriesBoardSkeleton,
} from "#/components/stylist/series-board";
import {
	FoundLinks,
	NoteLine,
	NoticeLine,
	SaidBy,
	StepLine,
} from "#/components/stylist/small-blocks";
import { VoteReceipt } from "#/components/stylist/vote-receipt";
import type {
	PieceCard,
	SeriesVote,
	StylistBlock,
	StylistLook,
	StylistMessage,
	StylistSeries,
} from "#/lib/contract";

/** The words of either side: the column of the answer, the grey box of the person. */
const COLUMN =
	"gap-4 w-full overflow-visible group-[.is-user]:w-fit group-[.is-user]:rounded-none group-[.is-user]:bg-tile group-[.is-user]:px-3.5 group-[.is-user]:py-2.5 group-[.is-user]:leading-relaxed wrap-break-word";

/**
 * The person's message: a grey bubble on the right, with where it was opened from (an outfit, a piece), or the
 * receipt of their votes on a series.
 */
export function UserMessage({ message }: { message: StylistMessage }) {
	const text = message.blocks
		.flatMap((b) => (b.type === "text" ? [b.text] : []))
		.join("\n")
		.trim();
	const votes = message.blocks.flatMap((b) => (b.type === "vote" ? [b] : []));
	const ctx = message.context;
	return (
		<Message from="user" className="max-w-[85%] gap-3 sm:max-w-[75%]">
			{ctx?.outfitId && (
				<Link
					to="/outfits/$id"
					params={{ id: ctx.outfitId }}
					className="caps self-end text-muted-foreground hover:text-foreground"
				>
					About this outfit
				</Link>
			)}
			{ctx?.pieceId && (
				<Link
					to="/piece/$id"
					params={{ id: ctx.pieceId }}
					search={{ colour: ctx.colour }}
					className="caps self-end text-muted-foreground hover:text-foreground"
				>
					About this piece
				</Link>
			)}
			{votes.map((block) => (
				<VoteReceipt key={block.seriesId} block={block} />
			))}
			{(text || votes.length === 0) && (
				<MessageContent className={COLUMN}>
					<p className="whitespace-pre-wrap">{text}</p>
				</MessageContent>
			)}
		</Message>
	);
}

interface AssistantProps {
	message: StylistMessage;
	looks: Map<string, StylistLook>;
	series: Map<string, StylistSeries>;
	/** The last board of the thread: the ones before it fold. */
	newestSeriesId: string | null;
	/** This message is being written by the run in progress. */
	writing: boolean;
	/** Index of the ask block the next message answers, if it is in this message. */
	openAskIndex: number | null;
	/** No new message can go now (a run is going, the conversation is full). */
	locked: boolean;
	onAnswer: (answers: string[]) => void;
	onUseItem: (item: PieceCard) => void;
	/** reads a page found on the web into a draft */
	onAddLink: (url: string) => void;
	onVote: (
		seriesId: string,
		vote: SeriesVote,
		receipt: Extract<StylistBlock, { type: "vote" }>,
	) => Promise<boolean>;
	onVariations: (look: StylistLook) => void;
}

function Block({
	block,
	index,
	...p
}: AssistantProps & { block: StylistBlock; index: number }) {
	switch (block.type) {
		case "text":
			return block.text ? <RichText text={block.text} /> : null;
		case "items":
			return (
				<ItemCarousel
					items={block.items}
					onUse={p.onUseItem}
					disabled={p.locked}
				/>
			);
		case "links":
			return <FoundLinks links={block.links} onAdd={p.onAddLink} />;
		case "source":
			return <SaidBy source={block.source} />;
		case "ask":
			return (
				<AskChips
					block={block}
					open={p.openAskIndex === index && !p.locked}
					onAnswer={p.onAnswer}
				/>
			);
		case "look": {
			const look = p.looks.get(block.lookId);
			return look ? (
				<LookCard look={look} onVariations={p.onVariations} locked={p.locked} />
			) : (
				<LookCardSkeleton />
			);
		}
		case "series": {
			const series = p.series.get(block.seriesId);
			return series ? (
				<SeriesBoard
					series={series}
					looks={p.looks}
					onVote={p.onVote}
					locked={p.locked}
					folded={p.newestSeriesId !== block.seriesId}
				/>
			) : (
				<SeriesBoardSkeleton />
			);
		}
		case "pick":
			return <PickCard block={block} />;
		case "vote":
			// The person's own message (UserMessage), never the stylist's.
			return null;
		case "step":
			return <StepLine block={block} />;
		case "note":
			return <NoteLine block={block} />;
		case "notice":
			return <NoticeLine block={block} />;
	}
}

/** The stylist's message: its blocks down the full column, the thumbs once it is written. */
export function AssistantMessage(props: AssistantProps) {
	const { message, writing } = props;
	const empty = message.blocks.length === 0;
	// Steps run together as one quiet group; the gap is for the blocks that speak.
	return (
		<Message from="assistant" className="max-w-full">
			<MessageContent className={COLUMN}>
				{message.blocks.map((block, i) => (
					<div
						// a block stays at its index
						key={i}
						className={
							block.type === "step" && message.blocks[i - 1]?.type === "step"
								? "-mt-3"
								: undefined
						}
					>
						<Block {...props} block={block} index={i} />
					</div>
				))}
				{writing && empty && <Thinking />}
			</MessageContent>
			{!writing && !empty && (
				<MessageActions className="-ml-2">
					<MessageFeedback message={message} />
				</MessageActions>
			)}
		</Message>
	);
}

/** The run started and nothing is written yet. */
export function Thinking() {
	return (
		<p
			className="flex items-center gap-2 text-xs text-muted-foreground"
			role="status"
		>
			<Spinner aria-hidden />
			Thinking…
		</p>
	);
}

/** A run whose message has not arrived yet: between the tap and the first event. */
export function PendingAssistant() {
	return (
		<Message from="assistant" className="max-w-full">
			<MessageContent className={COLUMN}>
				<Thinking />
			</MessageContent>
		</Message>
	);
}
