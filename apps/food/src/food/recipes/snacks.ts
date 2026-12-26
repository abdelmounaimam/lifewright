// Snacks of the book, for one serving.

import type { Recipe } from "#/food/contract";

import {
	CARROT,
	CREAM_CHEESE_LIGHT,
	CUCUMBER,
	FROMAGE_BLANC_0,
	g,
	HONEY,
	HUMMUS,
	OAT_FLAKES,
	SWEETCORN_TIN,
	TUNA_TIN,
	TURKEY_SLICES,
	WHEAT_TORTILLA,
} from "./ingredients";

export const SNACKS: Recipe[] = [
	{
		id: "roules-dinde-houmous",
		name: "Roulés de dinde au houmous et à la carotte",
		description:
			"Tranches de dinde tartinées de houmous et roulées autour de bâtonnets de carotte.",
		meals: ["snack"],
		servings: 1,
		ingredients: [
			g(TURKEY_SLICES, 100, "Blanc de dinde", "en tranches"),
			g(HUMMUS, 35, "Houmous"),
			g(CARROT, 90, "Carottes", "en bâtonnets"),
		],
		extras: ["Cumin (facultatif)", "Poivre"],
		methods: [
			{
				id: "no-cook",
				label: "Sans cuisson",
				equipment: [],
				prepMinutes: 5,
				cookMinutes: 0,
				steps: [
					"Tartiner chaque tranche de houmous, poser des bâtonnets de carotte au bord et rouler.",
					"Poivrer et manger tout de suite, ou garder au frais dans une boîte.",
				],
			},
		],
		protein: "turkey",
		tags: ["no_cook"],
	},
	{
		id: "wrap-thon-fromage-frais",
		name: "Wrap thon, fromage frais et concombre",
		description:
			"Une tortilla tartinée de fromage frais léger, du thon, du concombre et du maïs.",
		meals: ["snack"],
		servings: 1,
		ingredients: [
			g(WHEAT_TORTILLA, 60, "Tortilla de blé", "1 grande"),
			g(TUNA_TIN, 100, "Thon au naturel", "1 petite boîte, égoutté"),
			g(CREAM_CHEESE_LIGHT, 25, "Fromage frais léger"),
			g(CUCUMBER, 80, "Concombre", "en bâtonnets"),
			g(SWEETCORN_TIN, 30, "Maïs", "égoutté"),
		],
		extras: ["Jus de citron", "Poivre", "Feuilles de salade"],
		methods: [
			{
				id: "no-cook",
				label: "Sans cuisson",
				equipment: [],
				prepMinutes: 5,
				cookMinutes: 0,
				steps: [
					"Écraser le thon à la fourchette avec le jus de citron et le poivre.",
					"Tartiner la tortilla de fromage frais, ajouter le thon, le concombre et le maïs, puis la rouler serrée.",
				],
			},
		],
		protein: "fish",
		tags: ["no_cook"],
	},
	{
		id: "fromage-blanc-framboises",
		name: "Fromage blanc, framboises et miel",
		description:
			"Fromage blanc 0 % ou skyr, framboises fraîches ou décongelées, un peu de miel et des flocons d'avoine.",
		meals: ["snack"],
		servings: 1,
		ingredients: [
			g(FROMAGE_BLANC_0, 250, "Fromage blanc 0 % ou skyr"),
			g(13015, 100, "Framboises", "fraîches ou surgelées"),
			g(HONEY, 10, "Miel", "2 cuillères à café"),
			g(OAT_FLAKES, 20, "Flocons d'avoine"),
		],
		extras: [],
		methods: [
			{
				id: "no-cook",
				label: "Sans cuisson",
				equipment: [],
				prepMinutes: 3,
				cookMinutes: 0,
				steps: [
					"Mettre le fromage blanc dans un bol, ajouter les framboises (surgelées : les sortir la veille au réfrigérateur), le miel et les flocons d'avoine.",
				],
			},
		],
		protein: "dairy",
		tags: ["no_cook", "vegetarian"],
	},
];
