// The book's ingredient helper and the Ciqual codes its recipes share (src/food/data/ciqual.json,
// `foods[].code`). A code is chosen for what people buy in a French supermarket, in the state it is
// weighed: raw meat and fish, dry rice and pasta, drained tins, frozen vegetables.

import type { RecipeIngredient } from "#/food/contract";

/** A Ciqual ingredient in grams (every Ciqual food is per 100 g). */
export const g = (
	code: number,
	quantity: number,
	label?: string,
	note?: string,
): RecipeIngredient => ({
	foodId: `ciqual:${code}`,
	quantity,
	unit: "g",
	...(label ? { label } : {}),
	...(note ? { note } : {}),
});

// meat, fish, eggs
export const CHICKEN_FILLET = 36017; // Poulet, filet sans peau cru
export const TURKEY_ESCALOPE = 36304; // Dinde, escalope crue
export const TURKEY_SLICES = 28964; // Jambon de dinde ou blanc de dinde en tranche
export const MINCED_BEEF_5 = 6250; // Boeuf, steak haché 5% MG cru
export const SALMON = 26036; // Saumon, élevage, cru
export const SMOKED_SALMON = 26037; // Saumon fumé
export const TUNA_TIN = 26039; // Thon, au naturel, appertisé, égoutté
export const EGG = 22000; // Oeuf cru (un œuf moyen : 55 g sans coquille)

// dairy
export const FROMAGE_BLANC_0 = 19644; // Fromage blanc, nature, 0% MG (le skyr n'est pas dans Ciqual)
export const LIGHT_CREAM = 19436; // Crème 12 à 20% MG, légère, fluide
export const PLAIN_YOGHURT = 19593; // Yaourt ou lait fermenté, nature
export const CREAM_CHEESE_LIGHT = 12069; // Fromage frais à tartiner, allégé
export const EMMENTAL_GRATED = 12118; // Emmental râpé
export const PARMESAN = 12120;
export const FETA = 12060; // Fromage type feta, au lait de vache
export const BUTTER = 16400; // Beurre doux 80 %
export const SEMI_SKIMMED_MILK = 19033; // Lait demi-écrémé

// starches
export const WHITE_RICE = 9100; // Riz blanc, cru
export const PASTA = 9810; // Pâtes sèches, standard, crues
export const POTATO = 4008; // Pomme de terre, sans peau, crue
export const WHOLE_BREAD = 7110; // Pain complet (T150)
export const RYE_BREAD = 7125; // Pain de seigle et froment
export const WHEAT_TORTILLA = 7815; // Tortilla souple de blé
export const OAT_FLAKES = 32140; // Flocons d'avoine

// vegetables, legumes, fruit
export const ONION = 20034;
export const RED_ONION = 20238;
export const TOMATO = 20385; // Tomate crue (aliment moyen)
export const TOMATO_COULIS = 20260; // Coulis de tomate (passata)
export const BROCCOLI_FROZEN = 20204;
export const GREEN_BEANS_FROZEN = 20070;
export const SPINACH_FROZEN = 20083;
export const GREEN_PEAS_FROZEN = 20084;
export const CARROT = 20009; // Carotte, crue
export const MUSHROOM = 20056; // Champignon de Paris, cru
export const COURGETTE = 20020;
export const BELL_PEPPER = 20041; // Poivron vert, jaune ou rouge, cru
export const CUCUMBER = 20019;
export const SWEETCORN_TIN = 20066; // Maïs doux, appertisé, égoutté
export const CHICKPEAS_TIN = 20532; // Pois chiche, appertisé, égoutté
export const KIDNEY_BEANS_TIN = 20524; // Haricot rouge, appertisé, égoutté
export const GREEN_LENTILS = 20585; // Lentille verte, sèche

// fats and sauces
export const OLIVE_OIL = 17270;
export const MUSTARD = 11013;
export const SOY_SAUCE = 11104;
export const HUMMUS = 25621; // Houmous, préemballé
export const HONEY = 31008;
