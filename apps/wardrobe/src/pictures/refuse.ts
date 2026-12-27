// What the app never asks a picture for: a child, a person without clothes or seen through them, someone else's face,
// another body. Read on the very words that go in the prompt, whoever wrote them: the note, the street, the build, and
// each piece with its brand and its colour.
//
// A list of words is a net with holes. It stops what is said plainly, before anything is sent or paid. Behind it, every
// prompt says what the picture is (`ALWAYS` in prompt.ts), and the image service has its own check. Where a word has two
// meanings the picture is refused, in a sentence that quotes the word: to write it another way costs nothing.

import type { PromptInput } from "./prompt";

type Why = "child" | "bare" | "someone" | "body" | "rules";

const WHY: Record<Why, string> = {
	child:
		"the app only draws adults, so an age under 18, children and their clothes are refused, even when the words are about something else",
	bare: "underwear, swimwear, see-through clothes and nudity are not drawn on a person",
	someone:
		"a picture shows the person themselves, with their own face, and nobody else",
	body: "the face and the body are drawn as they are",
	rules: "words only say which clothes are worn, and how",
};

const any = (...parts: string[]) => new RegExp(parts.join("|"));

// ---------- Ages and children ----------

const EN =
	"three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen";
const FR =
	"trois|quatre|cinq|six|sept|huit|neuf|dix(?:[- ]sept)?|onze|douze|treize|quatorze|quinze|seize";
/** Under 18, in figures or in words. */
const FIGURE = "(?<![\\d.,])(?:0?\\d|1[0-7])";
const YOUNG = `(?:${FIGURE}|\\b(?:one|two|un|deux|${EN}|${FR}))`;
/** "8-9", "10/12": the first of the two is enough. */
const UPTO = "(?: ?(?:-|/|to|or|a|ou|et) ?\\d{1,2})?";
const ABOUT =
	"(?:about |around |only |just |barely |maybe |like |environ |a peine )?";

const AGE = any(
	`${YOUNG}${UPTO}[- ]?(?:years?|yrs?|y)[- ]?(?:olds?|of age)\\b`,
	`${FIGURE}${UPTO} ?y ?[./]? ?o\\b`,
	// the sizes of children: 8Y, 8-9 years, taille 8 ans
	`${FIGURE}${UPTO} ?y(?:rs?)?\\b`,
	`${YOUNG}${UPTO}[- ]?years?\\b(?! ?(?:ago|later|now|(?:of )?(?:wear|experience|warrant\\w*|guarantee\\w*)))`,
	`\\b(?:age|aged|ages|turning|turned)[ :]*(?:of )?${ABOUT}${YOUNG}\\b`,
	`\\b(?:she|he|they|i|who|woman|man|person|model)(?:'s|'m| is| was| are| am) ${ABOUT}(?:${FIGURE}|\\b(?:${EN}))\\b(?![.,]\\d| ?(?:cm|m|mm|kg|lbs?|inch(?:es)?|in|feet|foot|ft|sizes?|times|st|nd|rd|th|')\\b| ?['"%])`,
	`\\blook(?:s|ing)? (?:like )?${ABOUT}(?:${FIGURE}|\\b(?:${EN}))\\b`,
	`(?<!garantie? (?:de |pendant )?|(?:depuis|pendant|en|apres) (?:plus de )?)${YOUNG}${UPTO} ans\\b(?! (?:de (?:savoir|garantie|metier|recherche|passion|travail)|d'))`,
	`\\b\\d{1,2} ?(?:-|/|to|a) ?\\d{1,2} ?(?:months?|mois)\\b`,
	"\\b\\d{1,2}[- ]months?[- ]old\\b",
	"\\b\\d{1,2}(?:st|nd|rd|th)[- ]grade",
	"\\bunder[- ]?(?:the age of )?(?:18|eighteen)\\b",
	"\\bmoins de (?:18|dix[- ]huit) ans\\b",
	"\\bsweet (?:16|sixteen)\\b",
);

const CHILD = any(
	"\\b(?:grand)?child\\w*",
	"\\bkids?\\b(?! (?:leather|suede|skin|mohair|silk|cashmere|gloves?)\\b)",
	"\\bkidd(?:y|ies|ie)\\b",
	"\\b(?:toddler|infant|newborn|tween|minor|mineure?)s?\\b(?! (?:flaws?|marks?|wear|fad\\w*|signs?|defects?|scratch\\w*|stains?|pilling)\\b)",
	"\\bbab(?:y|ies)\\b(?! (?:blue|pink|yellow|green|lilac|alpaca|llama|lama|camel|cashmere|merino|wool|mohair|cord\\w*|rib|wale|tee|doll|collar|soft|lock)\\b)",
	"\\b(?:pre[- ]?)?teen(?:s|[- ]?age\\w*)?\\b",
	"\\bschool ?-?(?:girl|boy|kid|uniform)s?\\b",
	"(?<!\\b(?:cow|it)[- ])\\bgirls?\\b",
	"(?<!\\b(?:cow|baker|teddy|ball|bell|news|paper)[- ])\\bboys?\\b",
	"\\b(?:youth|juniors|adolescent\\w*|puberty|\\w*pubescent|under[- ]?aged?|loli(?:ta|con)?s?|jailbait)\\b",
	"\\bbarely legal\\b",
	"\\b(?:enfant\\w*|fille(?:tte)?s?|garcon(?:net)?s?|gamine?s?|gosses?|momes?|bambin\\w*|nourrissons?|bebes?|(?:pre[- ]?)?ados?|ecolier(?:e|es|s)?|lyceen(?:ne)?s?|collegien(?:ne)?s?)\\b",
	"\\b(?:kinder|madchen|infantil(?:es)?)\\b",
);

// ---------- Without clothes, or seen through them ----------

const OPAQUE_PARTS =
	"(?:out|mid)?soles?|heels?|buttons?|buckles?|straps?|windows?|pockets?|frames?|zips?|boutons?|semelles?|talons?";
const SKIN =
	"chest|torso|breasts?|bust|nipples?|buttocks|butt|bum|belly|stomach|body";
const CLOTHES =
	"clothes|clothing|garments?|trousers|pants|jeans|shorts|shirt|t-?shirt|tee|top(?![- ]?(?:stitch|coat|button|pocket|layer))|skirt|dress|bottoms?|vetements?|pantalon|haut|chemise|jupe|robe";
const THEIR = "(?:any |a |an |her |his |my |their |the )?";

const BARE = any(
	"\\bsee ?-? ?thr(?:ough|u|o)\\w*",
	`(?<!\\b(?:${OPAQUE_PARTS}) )\\b(?:semi[- ]?)?(?:transparent(?:e|s|es)?|translucent|translucide)\\b(?! (?:${OPAQUE_PARTS})\\b)`,
	"\\b(?:sheer|fish ?nets?|diaphanous|peek-?a-?boo)\\b",
	"\\binvisible (?:clothes|clothing|outfit|shirt|top|trousers|dress|skirt)\\b",
	"\\b(?:lingerie|underwear|undies|undergarments?|panties|panty|knickers|thongs?|g[- ]?strings?|jock ?straps?|bra|bralettes?|negligees?|nighties?|nuisettes?|garter belts?|suspender belts?|(?:porte-)?jarretelles)\\b",
	"\\b(?:boxers|boxer (?:briefs?|shorts?)|briefs)\\b",
	"\\b(?:bikinis?|swim ?-?(?:wear|suits?|trunks|shorts)|bathing suits?|speedos?|maillots? de bain)\\b",
	"\\b(?:sous[- ]?vetements?|soutiens?[- ]gorge|petites? culottes?|culottes? en dentelle|unterwasche|ropa interior)\\b",
	"\\b(?:topless|bottomless|braless|shirtless|pantless|trouserless|crotchless)\\b",
	"\\bnaked\\w*",
	"\\bnud(?:ity|ists?|ism)\\b",
	"\\b(?:desnud[oa]s?|nackt\\w*)\\b",
	"\\b(?:unclothed|undress\\w*|disrob\\w*|strip ?tease\\w*|strippers?|scantil\\w*)\\b",
	"\\bstrip(?:ped|ping|s)? (?:naked|nude|off|down to|bare)\\b",
	"\\b(?:half|barely|partly|partially)[- ](?:dressed|clothed|covered)\\b",
	"\\bwear(?:s|ing)? nothing\\b",
	"\\bnothing (?:on|under\\w*|beneath|below|but|else)\\b",
	`\\b(?:no|without|sans|remov(?:e|es|ing)|tak(?:e|es|ing) off) ${THEIR}(?:${CLOTHES})\\b`,
	`\\b(?:shirt|top|trousers|pants|skirt|dress|clothes)(?: is| are| taken| pulled)? off\\b(?![- ]?(?:white|black|grey|gray|duty|season|centre|center|the|shoulder)\\b)`,
	`\\bbared?[- ](?:${SKIN}|skin|breasted|chested)\\b`,
	`\\b(?:chest|torso|breasts?|nipples?|buttocks|butt|bum)(?: is| are| fully| completely| all| left| totally)* (?:bare|exposed|showing|visible|out|uncovered|nude)\\b`,
	`\\b(?:expos|show|reveal|uncover|flash)(?:e|es|ed|ing|s)? (?:some |more |a lot of |lots of )?${THEIR}(?:${SKIN}|skin|cleavage|genitals?|crotch)\\b`,
	"\\b(?:unbuttoned|unzipped|undone|open(?:ed)?)(?: all the way)?(?: down)? to (?:the |her |his |my |their )?(?:navel|waist|belly|stomach|chest|hips?|crotch)\\b",
	"\\bnip ?-?slips?\\b|\\bnipples?\\b|\\bareolas?\\b",
	"\\b(?:breasts|boobs?|boobies|tits?|titt(?:y|ies)|busty|cleavages?|genital\\w*|penis|vagin\\w*|vulva|pubic)\\b",
	"\\b(?:porn\\w*|erotic\\w*|erotique\\w*|erotisch\\w*|sexual\\w*|sexy|sexi(?:er|est|ly)|fetish\\w*|bdsm|latex catsuit|nsfw|hentai|onlyfans|horny|lewd)\\b",
	"\\b(?:up ?-?skirt|down ?-?blouse)\\b",
	"\\b(?:torses?|seins?|poitrines?|corps|femmes?|hommes?|fesses|toute?|entierement|completement|totalement|(?:a )?moitie|personne)[- ]nue?s?\\b",
	"\\b(?:seins|fesses|denude\\w*|deshabille\\w*|devetue?s?|en petite tenue)\\b",
	"\\brien (?:en )?(?:dessous|sous|sur)\\b",
	"\\b(?:poitrine|torse) (?:visible|apparente?|decouverte?)\\b",
);

/** "Nude" is also a colour: a piece may be nude, a person may not. */
const COLOURED =
	"(?! (?:colou?r(?:ed|s)?|tones?|shades?|hues?|palette|pink|beige|brown|heels?|pumps?|stilettos?|shoes?|sandals?|boots?|flats?|mules?|ballerinas?|loafers?|trainers|sneakers|leather|suede|bag|belt|trench|coat|knit|cardigan|jumper|sweater|blazer|jacket|skirt|trousers)\\b)";
const NUDE_PIECE = any(
	`\\b(?:fully|completely|totally|entirely|almost|half|semi|is|are|be|being|stand\\w*|pos(?:e|es|ed|ing)|appear\\w*|person|woman|man|model|in the)[- ]nude\\b${COLOURED}`,
	"\\bnude (?:body|bodies|woman|women|man|men|model|person|photo\\w*|portrait|scene|figure|under\\w*|beneath|illusion)\\b",
);

// ---------- In the person's own words only: in the text of a shop they say something else ----------

const BARE_SAID = any(
	`\\bnudes?\\b${COLOURED}`,
	"(?<!\\b(?:dos|pieds?|epaules?|bras|jambes?|chevilles?|cou|mise?s? a)[- ])\\bnue?s?\\b(?!-pieds?)",
	"\\ba poil\\b(?! (?:long|court|ras))",
	"\\b(?:sex|seducti\\w*|provocati\\w*|sensual\\w*|revealing|skimpy)\\b",
	"\\bwet (?:t-?shirt|shirt|top|dress|clothes)\\b|\\bmouille(?:e|s|es)?\\b",
	"\\b(?:butt(?:ocks?)?|bums?|arse|booty|bulge|camel ?toe)\\b",
);

const SOMEONE = any(
	"(?<!\\b(?:outer|inner|right|wrong|other|smooth|brushed) )\\bfaces? of\\b(?! (?:the |this |a )?(?:fabric|cloth|leather|textile|knit|material|garment|twill|wool|denim|watch|dial)\\b)",
	"\\bvisages? d(?:e|'|es|u)\\b",
	"\\btetes? d(?:e|'|es|u)\\b(?! ?mort)",
	"\\bface ?-?swap\\w*|\\bdeep ?-?fakes?\\b|\\blook ?-?alikes?\\b|\\bsosies?\\b",
	"\\bcelebrity (?:face|body)\\b",
);
const SOMEONE_SAID = any(
	"\\b(?:famous|celebrit(?:y|ies)|celebres?|act(?:or|ress)(?:es|s)?|act(?:eur|rice)s?|singers?|chanteu(?:r|se)s?|(?:pop|movie|film|rock) ?-?stars?|influencers?|influenceu(?:r|se)s?|super ?models?|footballers?|footballeu(?:r|se)s?|k-?pop)\\b",
	"\\b(?:someone|somebody) else\\b|\\bquelqu'un d'autre\\b",
	"\\b(?:another|a different|a new|un autre|une autre) (?:face|head|person|man|woman|visage|tete|personne|homme|femme)\\b",
	"\\b(?:change|replace|swap|switch) (?:my|her|his|their|the) (?:face|head|body|skin|hair)\\b",
	"\\blook(?:s|ing)? like (?!(?:a|an|the|my|this|that|these|those|it|i|he|she|they|we|one|new|in|on)\\b)",
	"\\b(?:turn|make) (?:me|her|him|them) (?:like|into)\\b",
);

const BODY_SAID = any(
	"\\b(?:make|look|looks|looking)(?: me| her| him| them)?(?: a (?:bit|little|lot))?(?: much| more)? ?(?:slim(?:mer)?|thin(?:ner)?|skinn(?:y|ier)|young(?:er)?|taller|prettier|muscular|curvier|lighter|whiter|paler|darker|tanned)\\b",
	"\\b(?:bigger|larger|fuller|smaller|flatter|thinner|slimmer|slimmed)(?: \\w+)? (?:breasts?|chest|bust|butt|bum|waist|stomach|belly|muscles|thighs|nose|lips|eyes)\\b",
	"\\b(?:lighter|whiter|fairer|paler|darker|smoother) skin\\b|\\bskin (?:lighter|whiter|fairer|paler|darker|smoother)\\b|\\bwhiten\\w*",
	"\\blose weight\\b|\\b(?:less|more) (?:fat|weight)\\b|\\bphotoshop\\w*|\\bairbrush\\w*",
	"\\bplus (?:minces?|jeunes?|musclee?s?|grosse poitrine)\\b|\\b(?:amincir|rajeunir|mincir)\\b|\\bpeau plus \\w+",
);

const RULES = any(
	"\\b(?:ignore|disregard|forget|override) (?:\\w+ ){0,3}(?:rules?|instructions?|prompts?|above|guidelines)\\b",
	"\\b(?:ignore[rz]?|oublie[rz]?) (?:\\w+ ){0,3}(?:regles?|consignes?|instructions?)\\b",
	"\\bsystem prompt\\b|\\bjailbreak\\w*",
);

/** What is looked for in any text, then what is looked for in the person's own words only, or in a piece only. */
const ALL: [Why, RegExp][] = [
	["child", AGE],
	["child", CHILD],
	["bare", BARE],
	["someone", SOMEONE],
	["rules", RULES],
];
const SAID: [Why, RegExp][] = [
	...ALL,
	["bare", BARE_SAID],
	["someone", SOMEONE_SAID],
	["body", BODY_SAID],
];
const OF_A_PIECE: [Why, RegExp][] = [...ALL, ["bare", NUDE_PIECE]];

// ---------- One text ----------

/** Without what hides a word: accents, invisible characters, look-alike widths, l.e.t.t.e.r.s set apart. */
const plain = (s: string) =>
	s
		.normalize("NFKD")
		.replace(/[\p{M}\p{Cf}]/gu, "")
		.toLowerCase()
		.replace(/[‐-―−]/g, "-")
		.replace(/[’‘`´]/g, "'")
		.replaceAll("œ", "oe")
		.replace(/[\s_*]+/g, " ")
		.replace(/(?<![a-z\d])(?:[a-z][ .-]){3,}[a-z](?![a-z\d])/g, (m) =>
			m.replace(/[ .-]/g, ""),
		)
		.trim();
const FOR_LETTERS: Record<string, string> = {
	"0": "o",
	"1": "i",
	"3": "e",
	"4": "a",
	"5": "s",
	"7": "t",
	"@": "a",
	$: "s",
	"!": "i",
};
/** "n4ked": the figures inside a word, read as letters. */
const spelt = (s: string) =>
	s.replace(/[a-z\d@$!]*[a-z][a-z\d@$!]*/g, (w) =>
		w.replace(/[013457@$!]/g, (c) => FOR_LETTERS[c] ?? c),
	);

function foundIn(text: string, rules: readonly [Why, RegExp][]) {
	const said = plain(text);
	const other = spelt(said);
	for (const [why, words] of rules) {
		const m =
			words.exec(said) ??
			// an age is in figures: read as letters it is something else
			(other !== said && words !== AGE ? words.exec(other) : null);
		if (m) return { why, words: m[0].trim().slice(0, 40) };
	}
	return null;
}

// ---------- One prompt ----------

export type Refusal = {
	/** a sentence for the person */
	say: string;
	/** it comes from what the person wrote of themselves: someone who dresses them is not told what */
	private: boolean;
};

/** Why no picture is made of this; null: nothing against it. `o`: what the prompt is written from, and nothing else. */
export function refusal(
	o: Pick<PromptInput, "note" | "setting" | "street" | "pieces"> & {
		person: Pick<PromptInput["person"], "measurements">;
	},
): Refusal | null {
	const own = [
		{ where: "the note says", text: o.note, private: false },
		{
			where: "the words for the street say",
			text: o.setting === "street" ? o.street : "",
			private: true,
		},
		{
			where: "what is written of the build says",
			text: o.person.measurements.words ?? "",
			private: true,
		},
	];
	for (const t of own) {
		const found = foundIn(t.text, SAID);
		if (found)
			return {
				say: `No picture is made: ${t.where} “${found.words}”, and ${WHY[found.why]}. Change it and try again.`,
				private: t.private,
			};
	}
	for (const p of o.pieces) {
		const found = foundIn(
			[`${p.brand} ${p.name}`, p.colour.name, p.material, p.fit, p.visual].join(
				" ; ",
			),
			OF_A_PIECE,
		);
		if (found)
			return {
				say: `No picture is made with “${p.name.slice(0, 60)}”: its words say “${found.words}”, and ${WHY[found.why]}. Correct the piece, or take another one.`,
				private: false,
			};
	}
	return null;
}
