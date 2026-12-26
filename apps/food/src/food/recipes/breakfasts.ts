// Breakfasts of the book, for one serving.

import type { Recipe } from "#/food/contract";

import {
	BUTTER,
	CREAM_CHEESE_LIGHT,
	CUCUMBER,
	EGG,
	FROMAGE_BLANC_0,
	g,
	HUMMUS,
	LIGHT_CREAM,
	OAT_FLAKES,
	PARMESAN,
	RYE_BREAD,
	SEMI_SKIMMED_MILK,
	SMOKED_SALMON,
	SPINACH_FROZEN,
	TOMATO,
	WHOLE_BREAD,
} from "./ingredients";

export const BREAKFASTS: Recipe[] = [
	{
		id: "seigle-saumon-fume",
		name: "Pain de seigle, saumon fumé et concombre",
		description:
			"Pain de seigle tartiné de fromage frais, saumon fumé, concombre et aneth.",
		meals: ["breakfast"],
		servings: 1,
		ingredients: [
			g(RYE_BREAD, 80, "Pain de seigle", "2 tranches"),
			g(SMOKED_SALMON, 70, "Saumon fumé", "2 tranches"),
			g(CREAM_CHEESE_LIGHT, 40, "Fromage frais léger"),
			g(CUCUMBER, 100, "Concombre", "en rondelles"),
		],
		extras: ["Aneth", "Jus de citron", "Poivre"],
		methods: [
			{
				id: "no-cook",
				label: "Sans cuisson",
				equipment: [],
				prepMinutes: 5,
				cookMinutes: 0,
				steps: [
					"Tartiner le pain de fromage frais, couvrir de concombre puis de saumon.",
					"Finir avec l'aneth, quelques gouttes de citron et du poivre.",
				],
			},
		],
		protein: "fish",
		tags: ["no_cook"],
	},
	{
		id: "bol-poire-noisettes",
		name: "Bol de fromage blanc, poire et noisettes",
		description:
			"Fromage blanc ou skyr, une poire en dés et des noisettes concassées.",
		meals: ["breakfast"],
		servings: 1,
		ingredients: [
			g(FROMAGE_BLANC_0, 260, "Fromage blanc 0 % ou skyr"),
			g(13037, 160, "Poire", "1 poire, en dés"),
			g(15004, 18, "Noisettes", "concassées"),
		],
		extras: ["Vanille (facultatif)"],
		methods: [
			{
				id: "no-cook",
				label: "Sans cuisson",
				equipment: [],
				prepMinutes: 5,
				cookMinutes: 0,
				steps: [
					"Verser le fromage blanc dans un bol, avec la vanille si vous en mettez.",
					"Ajouter la poire en dés, puis les noisettes au dernier moment.",
				],
			},
		],
		protein: "dairy",
		tags: ["no_cook", "vegetarian"],
	},
	{
		id: "tartines-houmous-oeufs",
		name: "Tartines de houmous, œufs durs et radis",
		description:
			"Pain complet, houmous, deux œufs durs en rondelles et des radis croquants.",
		meals: ["breakfast"],
		servings: 1,
		ingredients: [
			g(WHOLE_BREAD, 75, "Pain complet", "2 tranches"),
			g(HUMMUS, 45, "Houmous"),
			g(EGG, 110, "Œufs", "2 œufs"),
			g(20045, 70, "Radis", "en rondelles"),
		],
		extras: ["Cumin", "Sel", "Poivre"],
		methods: [
			{
				id: "pot",
				label: "À la casserole",
				equipment: ["pot"],
				prepMinutes: 5,
				cookMinutes: 10,
				steps: [
					"Cuire les œufs 9 à 10 minutes dans l'eau bouillante, les refroidir sous l'eau froide et les écaler.",
					"Tartiner le pain de houmous, poser les œufs et les radis en rondelles, puis ajouter le cumin, le sel et le poivre.",
				],
			},
		],
		protein: "eggs",
		tags: ["vegetarian"],
	},
	{
		id: "avoine-kefir-myrtilles",
		name: "Flocons d'avoine au kéfir et aux myrtilles",
		description:
			"Des flocons d'avoine qui gonflent la nuit dans le kéfir, avec des myrtilles et des graines de chia.",
		meals: ["breakfast"],
		servings: 1,
		ingredients: [
			g(OAT_FLAKES, 40, "Flocons d'avoine"),
			g(19865, 180, "Kéfir de lait"),
			g(FROMAGE_BLANC_0, 120, "Fromage blanc 0 % ou skyr"),
			g(13028, 90, "Myrtilles", "fraîches ou surgelées"),
			g(15047, 5, "Graines de chia", "une cuillère à café"),
		],
		extras: ["Zeste de citron (facultatif)"],
		methods: [
			{
				id: "no-cook",
				label: "Préparé la veille",
				equipment: [],
				prepMinutes: 5,
				cookMinutes: 0,
				steps: [
					"Le soir, mélanger les flocons, les graines de chia, le kéfir et le fromage blanc dans un bocal, puis le fermer.",
					"Le laisser au moins 6 heures au réfrigérateur.",
					"Le matin, mélanger, puis ajouter les myrtilles et le zeste de citron.",
				],
			},
		],
		protein: "dairy",
		tags: ["no_cook", "vegetarian"],
	},
	{
		id: "oeufs-cocotte-epinards",
		name: "Œufs cocotte aux épinards",
		description:
			"Deux œufs cuits dans un ramequin sur des épinards à la crème, avec une tranche de pain complet.",
		meals: ["breakfast"],
		servings: 1,
		ingredients: [
			g(EGG, 110, "Œufs", "2 œufs"),
			g(SPINACH_FROZEN, 150, "Épinards", "surgelés"),
			g(LIGHT_CREAM, 30, "Crème légère 12 %"),
			g(PARMESAN, 10, "Parmesan", "râpé"),
			g(WHOLE_BREAD, 50, "Pain complet", "1 tranche"),
		],
		extras: ["Muscade (facultatif)", "Sel", "Poivre"],
		methods: [
			{
				id: "pan",
				label: "À la poêle",
				equipment: ["pan", "microwave"],
				prepMinutes: 5,
				cookMinutes: 14,
				steps: [
					"Décongeler les épinards 3 minutes au micro-ondes dans un bol couvert, bien les presser, puis les mélanger avec la crème, le sel et la muscade dans un grand ramequin.",
					"Casser les œufs dessus et ajouter le parmesan.",
					"Poser le ramequin dans une poêle avec 2 cm d'eau frémissante, couvrir et cuire 9 à 11 minutes, jusqu'à ce que les blancs soient pris. Servir avec le pain.",
				],
			},
			{
				id: "oven",
				label: "Au four",
				equipment: ["oven", "microwave"],
				prepMinutes: 5,
				cookMinutes: 18,
				steps: [
					"Préchauffer le four à 180 °C. Décongeler les épinards 3 minutes au micro-ondes, les presser et les mélanger avec la crème dans un grand ramequin.",
					"Casser les œufs dessus, ajouter le parmesan et enfourner 12 à 15 minutes, jusqu'à ce que les blancs soient pris. Servir avec le pain.",
				],
			},
		],
		protein: "eggs",
		tags: ["vegetarian"],
	},
	{
		id: "oeufs-brouilles-tartines",
		name: "Œufs brouillés sur pain complet",
		description:
			"Trois œufs brouillés crémeux sur du pain complet grillé, avec une tomate.",
		meals: ["breakfast"],
		servings: 1,
		ingredients: [
			g(EGG, 165, "Œufs", "3 œufs"),
			g(WHOLE_BREAD, 70, "Pain complet", "2 tranches"),
			g(TOMATO, 120, "Tomate", "1 tomate, en tranches"),
			g(BUTTER, 5, "Beurre"),
		],
		extras: ["Sel", "Poivre", "Ciboulette (facultatif)"],
		methods: [
			{
				id: "pan",
				label: "À la poêle",
				equipment: ["pan"],
				prepMinutes: 3,
				cookMinutes: 7,
				steps: [
					"Griller les tranches de pain à sec dans la poêle, 1 à 2 minutes par face, et les réserver.",
					"Battre les œufs avec le sel et le poivre.",
					"Faire fondre le beurre à feu doux, verser les œufs et remuer sans arrêt 3 à 4 minutes, jusqu'à ce qu'ils soient pris mais encore crémeux, sans partie liquide.",
					"Poser les œufs sur le pain, avec la tomate en tranches à côté.",
				],
			},
			{
				id: "microwave",
				label: "Au micro-ondes",
				equipment: ["microwave"],
				prepMinutes: 3,
				cookMinutes: 3,
				steps: [
					"Battre les œufs dans un bol avec le sel et le poivre.",
					"Chauffer 45 secondes à pleine puissance, remuer à la fourchette, puis par tranches de 20 secondes en remuant à chaque fois, jusqu'à ce que les œufs soient pris sans partie liquide (2 minutes en tout environ).",
					"Servir sur le pain, avec la tomate en tranches.",
				],
				// au micro-ondes, pas de beurre
				adjust: [g(BUTTER, 0)],
			},
		],
		protein: "eggs",
		tags: ["vegetarian"],
	},
	{
		id: "porridge-pomme-cannelle",
		name: "Porridge pomme et cannelle",
		description:
			"Flocons d'avoine cuits au lait avec une pomme râpée, du fromage blanc mélangé à la fin.",
		meals: ["breakfast"],
		servings: 1,
		ingredients: [
			g(OAT_FLAKES, 50, "Flocons d'avoine"),
			g(SEMI_SKIMMED_MILK, 250, "Lait demi-écrémé"),
			g(13039, 150, "Pomme", "1 pomme, râpée ou en dés"),
			g(FROMAGE_BLANC_0, 200, "Fromage blanc 0 % ou skyr"),
		],
		extras: ["Cannelle", "Pincée de sel"],
		methods: [
			{
				id: "microwave",
				label: "Au micro-ondes",
				equipment: ["microwave"],
				prepMinutes: 3,
				cookMinutes: 3,
				steps: [
					"Dans un grand bol (le lait monte), mélanger les flocons, le lait, la pomme et la cannelle.",
					"Chauffer 1 minute 30 à pleine puissance, remuer, puis encore 1 minute à 1 minute 30, jusqu'à ce que le porridge ait épaissi.",
					"Laisser reposer 1 minute, puis mélanger le fromage blanc.",
				],
			},
			{
				id: "pot",
				label: "À la casserole",
				equipment: ["pot"],
				prepMinutes: 3,
				cookMinutes: 6,
				steps: [
					"Mettre les flocons, le lait, la pomme et la cannelle dans une petite casserole.",
					"Cuire à feu moyen 5 minutes en remuant souvent, jusqu'à ce que le porridge soit épais et crémeux.",
					"Hors du feu, mélanger le fromage blanc et servir.",
				],
			},
		],
		protein: "dairy",
		tags: ["vegetarian"],
	},
];
