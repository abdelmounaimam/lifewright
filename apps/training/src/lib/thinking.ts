// The agent's reasoning summaries, made fit for the reader (pure, no imports: see thinking.test.ts).

/** A topic of the coach's knowledge ("rest-between-sets"), as words a reader understands. */
export const topicWords = (topic: string) => topic.replace(/[-_]+/g, " ");

// Sentences of the reasoning that talk about the agent's own bookkeeping, not about the question.
const META =
	/^(?:I(?:'|’)m (?:leaving out|skipping|dropping|omitting|not (?:going to )?(?:cite|include|mention))|I(?:'|’)ll (?:skip|leave out|drop|omit|confirm|double-check)|Dropping|Skipping|Leaving out|That(?:'|’)s settled)\b/i;
// ...anywhere in the sentence: verification bookkeeping, doubts about what can be confirmed, tool names
// (snake_case), the stock last thought, and a short nickname for a video ("the Steep Hills passage")
const PROCESS =
	/\b(?:leave out|leave (?:\w+ ){0,6}out|drop (?:the|that) (?:claim|one)|drop(?:ping)? (?:it|that one)|unverified|can(?:'|’)?t (?:pull|quote|verify|confirm|attach|find|pin)|cannot (?:confirm|verify|attach)|quoted passages?|as quoted|pull (?:the|a) quotes?|stop deliberating|enough to go on|start writing|write the answer|writing the answer|settling on (?:writing|a|the)|settled|keep(?:ing)? it under|pull up the passage|to quote it|confirm|confirming|double-check|relying on|still need to check|against (?:their|the|its) sources|key figures|attribution|timestamps?|[a-z]+_[a-z_]+)\b/i;
// a video called by a short nickname instead of its title ("the Steep Hills passage", "the Cold Start timestamp")
const NICKNAME =
	/\bthe (?:[A-Z][\w’']*\s){1,3}(?:passage|entry|claim|timestamp|section)\b/;

/** Reasoning written for the reader: no bookkeeping sentences, no format vocabulary. */
export function cleanThinking(text: string) {
	return (
		text
			// "Title"@06:04 and Title@06:04 (the citation shape leaking into prose) -> “Title” at 06:04
			.replace(
				/["“]([^"”\n]{3,120})["”]\s*@\s*(\d{1,2}:\d{2}(?::\d{2})?)/g,
				"“$1” at $2",
			)
			// unquoted: the run of Title Case words before the @ is the title
			.replace(
				/((?:[A-Z0-9][\w'’-]*\s+){1,14}[A-Z0-9][\w'’-]*)@(\d{1,2}:\d{2}(?::\d{2})?)/g,
				"“$1” at $2",
			)
			.split(/\n+/)
			.map((para) =>
				para
					.split(/(?<=[.!?])\s+(?=[A-Z“"])/)
					.filter(
						(sentence) =>
							!META.test(sentence.trim()) &&
							!PROCESS.test(sentence) &&
							!NICKNAME.test(sentence),
					)
					.join(" "),
			)
			.filter((para) => para.trim())
			.join("\n\n")
			.replace(
				/\s*,?\s*(?:tied|linked|matched) to (?:the|its|a) (?:video )?ID\b/gi,
				"",
			)
			.replace(/\s*,?\s*by (?:its|their) (?:slug|id|ID)(?: alone)?/g, "")
			.replace(/\b(?:its|the|their) (?:slug|ID|id)s?\b/g, "the title")
			// "the overview" is the name of a tool: for the reader, what they recommend today
			.replace(
				/\b(?:the )?overview(?: sections?)?(?: of (?:his|her|their) (?:content|positions|channel))?/gi,
				"their current recommendations",
			)
			.replace(/\bvideo IDs?\b/g, "video")
			.replace(/\bslugs?\b/g, "title")
			.replace(/\bcitation tokens?\b/gi, "citations")
			.replace(/\b(?:the )?figures I(?:'|’)ve been given\b/gi, "the figures")
			.replace(/(\S) entry at (\d)/g, "$1 at $2")
			.replace(
				/(\d)\s*(?:-|–|to)\s*(\d)\s*-?\s*RIR\b/g,
				"$1 to $2 reps in reserve",
			)
			.replace(
				/\b(\d)\s*-?\s*RIR\b/g,
				(_m, d: string) => `${d} rep${d === "1" ? "" : "s"} in reserve`,
			)
			.replace(/\bRIR\b/g, "reps in reserve")
			.replace(/““/g, "“")
			.replace(/””/g, "”")
			// straight quotes and apostrophes to curly ones, as in the answer
			.replace(/(^|[\s([{“‘-])"/g, "$1“")
			.replace(/"/g, "”")
			.replace(/(\p{L}|\p{N})'(?=\p{L}|\p{N})/gu, "$1’")
			.trim()
	);
}
