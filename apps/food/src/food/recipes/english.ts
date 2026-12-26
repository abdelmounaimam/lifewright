// The book in English. The recipes themselves (foods, quantities, times, equipment) are written once,
// in the French files next to this one; here are only their words, by recipe id. The words of an
// ingredient repeat from one recipe to the next, so they are a table keyed by the French ones.
// book.test.ts checks that every recipe, method, step, extra and ingredient has its English.

export interface RecipeWords {
	name: string;
	description: string;
	extras: string[];
	/** By method id: its label, then its steps in order. */
	methods: Record<string, [label: string, ...steps: string[]]>;
}

const NO_COOK = "No cooking";
const PAN = "In a pan";
const OVEN = "In the oven";
const AIR = "In the air fryer";
const MICROWAVE = "In the microwave";
const POT = "In a saucepan";
const S = "Salt";
const P = "Pepper";

export const ENGLISH: Record<string, RecipeWords> = {
	"seigle-saumon-fume": {
		name: "Rye bread, smoked salmon and cucumber",
		description:
			"Rye bread spread with cream cheese, smoked salmon, cucumber and dill.",
		extras: ["Dill", "Lemon juice", P],
		methods: {
			"no-cook": [
				NO_COOK,
				"Spread the cream cheese on the bread, cover with cucumber, then with salmon.",
				"Finish with the dill, a few drops of lemon and some pepper.",
			],
		},
	},
	"bol-poire-noisettes": {
		name: "Fromage blanc bowl with pear and hazelnuts",
		description: "Fromage blanc or skyr, a diced pear and chopped hazelnuts.",
		extras: ["Vanilla (optional)"],
		methods: {
			"no-cook": [
				NO_COOK,
				"Spoon the fromage blanc into a bowl, with the vanilla if you use it.",
				"Add the diced pear, then the hazelnuts at the last moment.",
			],
		},
	},
	"tartines-houmous-oeufs": {
		name: "Hummus toast with boiled eggs and radishes",
		description:
			"Wholemeal bread, hummus, two sliced boiled eggs and crunchy radishes.",
		extras: ["Cumin", S, P],
		methods: {
			pot: [
				POT,
				"Boil the eggs for 9 to 10 minutes, cool them under cold water and peel them.",
				"Spread the hummus on the bread, lay the sliced eggs and radishes on top, then add the cumin, salt and pepper.",
			],
		},
	},
	"avoine-kefir-myrtilles": {
		name: "Oats soaked in kefir with blueberries",
		description:
			"Oats that swell overnight in kefir, with blueberries and chia seeds.",
		extras: ["Lemon zest (optional)"],
		methods: {
			"no-cook": [
				"Made the night before",
				"In the evening, mix the oats, the chia seeds, the kefir and the fromage blanc in a jar, and close it.",
				"Leave it in the fridge for at least 6 hours.",
				"In the morning, stir, then add the blueberries and the lemon zest.",
			],
		},
	},
	"oeufs-cocotte-epinards": {
		name: "Baked eggs with spinach",
		description:
			"Two eggs cooked in a ramekin on creamed spinach, with a slice of wholemeal bread.",
		extras: ["Nutmeg (optional)", S, P],
		methods: {
			pan: [
				PAN,
				"Defrost the spinach for 3 minutes in the microwave in a covered bowl, press it well, then mix it with the cream, salt and nutmeg in a large ramekin.",
				"Break the eggs on top and add the parmesan.",
				"Stand the ramekin in a pan with 2 cm of simmering water, cover and cook for 9 to 11 minutes, until the whites are set. Serve with the bread.",
			],
			oven: [
				OVEN,
				"Heat the oven to 180 °C. Defrost the spinach for 3 minutes in the microwave, press it and mix it with the cream in a large ramekin.",
				"Break the eggs on top, add the parmesan and bake for 12 to 15 minutes, until the whites are set. Serve with the bread.",
			],
		},
	},
	"oeufs-brouilles-tartines": {
		name: "Scrambled eggs on wholemeal toast",
		description:
			"Three creamy scrambled eggs on toasted wholemeal bread, with a tomato.",
		extras: [S, P, "Chives (optional)"],
		methods: {
			pan: [
				PAN,
				"Toast the bread in the dry pan, 1 to 2 minutes a side, and set it aside.",
				"Beat the eggs with the salt and pepper.",
				"Melt the butter over low heat, pour in the eggs and stir without stopping for 3 to 4 minutes, until they are set but still creamy, with no liquid left.",
				"Put the eggs on the bread, with the sliced tomato on the side.",
			],
			microwave: [
				MICROWAVE,
				"Beat the eggs in a bowl with the salt and pepper.",
				"Heat for 45 seconds at full power, stir with a fork, then 20 seconds at a time, stirring each time, until the eggs are set with no liquid left (about 2 minutes in all).",
				"Serve on the bread, with the sliced tomato.",
			],
		},
	},
	"porridge-pomme-cannelle": {
		name: "Apple and cinnamon porridge",
		description:
			"Oats cooked in milk with a grated apple, fromage blanc stirred in at the end.",
		extras: ["Cinnamon", "Pinch of salt"],
		methods: {
			microwave: [
				MICROWAVE,
				"In a large bowl (the milk rises), mix the oats, the milk, the apple and the cinnamon.",
				"Heat for 1 minute 30 at full power, stir, then 1 minute to 1 minute 30 more, until the porridge has thickened.",
				"Leave to stand for 1 minute, then stir in the fromage blanc.",
			],
			pot: [
				POT,
				"Put the oats, the milk, the apple and the cinnamon in a small saucepan.",
				"Cook over medium heat for 5 minutes, stirring often, until the porridge is thick and creamy.",
				"Off the heat, stir in the fromage blanc and serve.",
			],
		},
	},
	"poulet-yassa": {
		name: "Chicken yassa with rice",
		description:
			"Chicken with melted onions, lemon and mustard, carrots and green olives, with rice.",
		extras: [
			"2 lemons",
			"Garlic",
			"Chicken stock (1 cube)",
			"Bay leaf",
			"Chilli (optional)",
			S,
		],
		methods: {
			pan: [
				PAN,
				"Mix the chicken with the lemon juice, the mustard and the garlic.",
				"Heat the oil in a large pan and brown the drained chicken for 6 minutes; set it aside and keep the marinade.",
				"In the same pan, cook the onions for 12 minutes over medium heat, stirring, until soft and pale gold.",
				"Add the carrots, the marinade, the stock cube, the bay leaf and 250 ml of water, cover and cook for 10 minutes. Put the chicken back with the olives and simmer for 7 minutes, until the chicken is cooked through.",
				"Meanwhile, boil the rice in a saucepan, about 12 minutes, and serve.",
			],
			oven: [
				OVEN,
				"Heat the oven to 200 °C. In a dish, mix the chicken, the onions, the carrots, the mustard, the garlic, the lemon juice and 150 ml of stock.",
				"Cover and bake for 30 minutes, then take the lid off, add the olives and cook for 15 minutes, until the onions are soft and the chicken is cooked through.",
				"Boil the rice in a saucepan meanwhile and serve.",
			],
		},
	},
	"pitas-poulet-menthe": {
		name: "Chicken pittas with cucumber and mint yoghurt",
		description:
			"Pitta breads filled with lemon and oregano chicken, cucumber, carrot and a mint yoghurt.",
		extras: ["Mint", "Oregano", "Lemon juice", "Garlic", S, P],
		methods: {
			pan: [
				PAN,
				"Coat the chicken with oregano, lemon, salt and pepper.",
				"Mix the yoghurt, the chopped mint, a little grated garlic and some salt.",
				"Heat the oil in a pan over high heat and cook the chicken for 8 to 10 minutes, until golden and cooked through.",
				"Warm the pittas for 30 seconds a side, open them and fill them with cucumber, carrot, chicken and sauce.",
			],
			"air-fryer": [
				AIR,
				"Mix the chicken with 5 g of oil, the oregano, lemon, salt and pepper, then make the yoghurt sauce.",
				"Cook the chicken at 200 °C for 11 minutes, shaking halfway, until cooked through; add the pittas for the last minute.",
				"Open the pittas and fill them with the vegetables, the chicken and the sauce.",
			],
		},
	},
	"nouilles-sautees-poulet": {
		name: "Stir fried noodles with chicken and mangetout",
		description:
			"Egg noodles, chicken, mangetout and carrots stir fried with ginger and soy sauce.",
		extras: ["Fresh ginger", "Garlic", "Lime juice", "Chilli (optional)"],
		methods: {
			pan: [
				PAN,
				"Boil the noodles for the time on the packet, rinse them in cold water and drain them.",
				"Heat the oil in a large pan over high heat and cook the chicken for 6 minutes, until golden and cooked through; set it aside.",
				"In the same pan, stir fry the carrots for 3 minutes, then the mangetout, ginger and garlic for 3 minutes: they stay crunchy.",
				"Put the chicken back with the noodles and the soy sauce, toss for 1 minute, then finish with the lime and the sesame.",
			],
		},
	},
	"poulet-lentilles-carottes": {
		name: "Chicken with green lentils and carrots",
		description:
			"Green lentils cooked with carrots and thyme, golden pieces of chicken and a touch of mustard.",
		extras: ["Thyme", "Bay leaf", "Garlic", "Vinegar (optional)", S, P],
		methods: {
			pot: [
				POT,
				"Heat the oil in a large saucepan, brown the chicken for 6 minutes and set it aside.",
				"Fry the onion and garlic for 4 minutes in the same pan, then add the carrots, the rinsed lentils, the thyme, the bay leaf and 600 ml of water.",
				"Cover and simmer for 20 minutes. Put the chicken back and cook for 8 minutes more, until the lentils are tender and the chicken is cooked through.",
				"Off the heat, stir in the mustard, a dash of vinegar, salt and pepper.",
			],
		},
	},
	"pates-poulet-petits-pois": {
		name: "Pasta with chicken, peas and lemon",
		description:
			"Pasta with chicken and peas, bound with cream cheese and lemon, with basil.",
		extras: ["Lemon (juice and zest)", "Basil", "Garlic", S, P],
		methods: {
			pan: [
				PAN,
				"Boil the pasta in salted water for the time on the packet, adding the peas for the last 4 minutes. Keep a glass of the cooking water and drain.",
				"Meanwhile, heat the oil in a large pan and cook the chicken and garlic for 7 to 8 minutes, until the chicken is golden and cooked through.",
				"Lower the heat, add the cream cheese, the juice and zest of the lemon and a little cooking water, and stir until the sauce is smooth.",
				"Add the pasta and the peas, toss and scatter the basil on top.",
			],
		},
	},
	"poulet-paprika-pommes-de-terre": {
		name: "Paprika chicken, potatoes and courgettes",
		description:
			"Paprika chicken, golden potatoes and courgettes, with a garlic and herb fromage blanc sauce.",
		extras: ["Paprika", "Garlic", "Mixed herbs", "Parsley or chives", S, P],
		methods: {
			pan: [
				PAN,
				"Boil the diced potatoes for 8 minutes in salted water, until the tip of a knife goes in almost easily; drain.",
				"Heat 10 g of oil in a large pan and brown the potatoes for 10 minutes, turning them; set them aside.",
				"In the same pan, with the rest of the oil, cook the chicken with the paprika and herbs for 6 minutes, then add the courgettes for 6 minutes, until the chicken is cooked through and the courgettes are tender.",
				"Put the potatoes back for 2 minutes. Sauce: fromage blanc, grated garlic, herbs, salt; serve on the side.",
			],
			"air-fryer": [
				AIR,
				"Mix the potatoes with 5 g of oil, salt and paprika; cook in the air fryer at 200 °C for 18 minutes, shaking halfway.",
				"Add the chicken and courgettes seasoned with paprika and herbs, shake and cook for 12 to 14 minutes more, until the potatoes are golden and the chicken is cooked through.",
				"Make the fromage blanc sauce while it cooks and serve it on the side.",
			],
			oven: [
				OVEN,
				"Heat the oven to 210 °C. Spread the potatoes on a tray with 10 g of oil, salt and paprika; bake for 20 minutes.",
				"Add the seasoned chicken and courgettes, stir and bake for 18 to 20 minutes more, until the potatoes are golden and the chicken is cooked through.",
				"Make the fromage blanc sauce while it cooks and serve it on the side.",
			],
		},
	},
	"dinde-moutarde-haricots-verts": {
		name: "Turkey in mustard sauce, potatoes and green beans",
		description:
			"Pan fried turkey escalopes, a creamy mustard sauce, boiled potatoes and green beans.",
		extras: ["Shallot or garlic", S, P],
		methods: {
			pan: [
				PAN,
				"Boil the potatoes for 15 minutes in salted water, adding the frozen green beans for the last 8 minutes; drain when the tip of a knife goes into the potatoes easily.",
				"Meanwhile, heat the oil in a pan and cook the seasoned escalopes for 3 to 4 minutes a side, until golden and white in the middle; set them aside.",
				"In the same pan, over low heat, pour in the cream and the mustard, scrape the bottom and let it thicken for 2 minutes.",
				"Put the escalopes back in the sauce for 1 minute and serve with the vegetables.",
			],
		},
	},
	"bol-mexicain-dinde": {
		name: "Mexican turkey, rice and kidney bean bowl",
		description:
			"Strips of turkey with Mexican spices, peppers, kidney beans and sweetcorn on rice, with fromage blanc.",
		extras: [
			"Cumin",
			"Paprika",
			"Oregano",
			"Chilli (optional)",
			"Lime juice",
			"Coriander",
			S,
		],
		methods: {
			pan: [
				PAN,
				"Boil the rice in twice its volume of salted water, about 12 minutes.",
				"Heat the oil in a large pan over high heat and cook the onion and peppers for 6 minutes, until tender and a little charred.",
				"Add the turkey and the spices and cook for 6 to 7 minutes, until golden and white in the middle.",
				"Add the kidney beans and sweetcorn for 2 minutes to warm them, and squeeze over the lime.",
				"Serve on the rice with a spoonful of fromage blanc and the coriander.",
			],
			oven: [
				OVEN,
				"Heat the oven to 210 °C. On a tray, mix the turkey, peppers and onion with the spices, the salt and 5 g of oil.",
				"Bake for 20 minutes, stirring halfway, while the rice boils in a saucepan.",
				"Add the kidney beans and sweetcorn to the tray and bake for 5 minutes more, until everything is hot and the turkey is cooked through.",
				"Serve on the rice with the fromage blanc, the lime and the coriander.",
			],
		},
	},
	"parmentier-patate-douce": {
		name: "Cottage pie with sweet potato",
		description:
			"Minced beef with leeks and carrots under mashed sweet potato, browned or not.",
		extras: ["Thyme", "Garlic", "Nutmeg (optional)", S, P],
		methods: {
			pan: [
				PAN,
				"Boil the sweet potatoes for 15 minutes in salted water, until tender; drain them and mash them with the milk, salt and nutmeg.",
				"Meanwhile, heat the oil in a large pan and cook the leeks and carrots for 10 minutes with the lid on.",
				"Add the beef, garlic and thyme and cook for 7 to 8 minutes, breaking it up, until no pink is left.",
				"Spread the mash over the meat, scatter the parmesan, cover and leave for 3 minutes over low heat.",
			],
			oven: [
				OVEN,
				"Make the sweet potato mash and the meat with vegetables as for the pan, and heat the oven to 210 °C.",
				"Put the meat in a dish, cover with the mash and the parmesan, and bake for 15 minutes, until the top is golden.",
			],
		},
	},
	"pates-boeuf-aubergine": {
		name: "Pasta with beef and aubergine",
		description:
			"Minced beef simmered with aubergine and peeled tomatoes, with pasta and basil.",
		extras: ["Garlic", "Oregano", "Basil", S, P],
		methods: {
			pan: [
				PAN,
				"Heat the oil in a large pan and cook the aubergine for 10 minutes, stirring, until soft and golden.",
				"Add the beef and garlic and cook for 6 minutes, breaking it up, until no pink is left.",
				"Add the crushed tomatoes and the oregano, season and simmer for 12 minutes; boil the pasta meanwhile.",
				"Toss the pasta in the sauce and serve with the parmesan and basil.",
			],
		},
	},
	"boeuf-brocoli-gingembre": {
		name: "Stir fried beef with broccoli and ginger",
		description:
			"Seared strips of beef, broccoli, ginger and a slightly sweet soy sauce, on rice.",
		extras: ["Fresh ginger", "Garlic", P],
		methods: {
			pan: [
				PAN,
				"Boil the rice in a saucepan, about 12 minutes. Mix the soy sauce, the honey, and the grated ginger and garlic.",
				"Heat half the oil in a large pan over very high heat and sear the beef for 2 to 3 minutes, in two goes; set it aside.",
				"With the rest of the oil, cook the frozen broccoli for 7 minutes, with the lid on for the first 4.",
				"Put the beef back, pour in the sauce and stir for 1 minute, then serve on the rice.",
			],
		},
	},
	"boeuf-mijote-carottes": {
		name: "Slow cooked beef with carrots",
		description:
			"Tender pieces of beef, carrots and potatoes, cooked gently in a thyme stock.",
		extras: [
			"Beef stock (1 cube)",
			"Tomato purée (1 spoonful)",
			"Thyme",
			"Bay leaf",
			"Garlic",
			S,
			P,
		],
		methods: {
			pot: [
				"In a casserole",
				"Heat the oil in a casserole and brown the beef for 8 minutes on every side, in two goes.",
				"Add the onion and garlic for 4 minutes, then the tomato purée, the stock cube, the thyme, the bay leaf and enough water to cover.",
				"Cover and simmer for 1 h 30 over low heat.",
				"Add the carrots and potatoes and cook for 35 minutes more, until the meat falls apart with a fork.",
			],
		},
	},
	"poivrons-farcis-boeuf": {
		name: "Peppers stuffed with beef and bulgur",
		description:
			"Peppers filled with minced beef, bulgur and feta, cooked in a tomato sauce.",
		extras: ["Parsley", "Cinnamon", "Garlic", S, P],
		methods: {
			pot: [
				"In a casserole",
				"Cover the bulgur with boiling water, leave it to swell for 10 minutes and drain it. Mix it with the raw beef, the onion, garlic, parsley, cinnamon, feta, salt and pepper.",
				"Fill the peppers without pressing.",
				"Pour the oil, the passata and a glass of water into a casserole, stand the peppers in it, cover and cook for 45 minutes over low heat, until the filling is cooked through.",
			],
			oven: [
				OVEN,
				"Heat the oven to 190 °C. Make the filling as for the casserole and fill the peppers.",
				"Put them in a dish with the oil, the passata and a glass of water, cover and bake for 35 minutes.",
				"Uncover and cook for 15 minutes more, until the peppers are tender and the filling is cooked through.",
			],
		},
	},
	"merlu-fenouil-pommes-de-terre": {
		name: "Hake with fennel and potatoes",
		description:
			"Hake fillets cooked on a bed of fennel, potatoes and tomatoes, with a few black olives.",
		extras: ["Lemon", "Thyme", "Garlic", S, P],
		methods: {
			pan: [
				PAN,
				"Heat the oil in a large pan with a lid and cook the potatoes and fennel for 8 minutes, stirring.",
				"Add the tomatoes, olives, garlic, thyme and a glass of water, cover and cook for 13 minutes, until the potatoes are tender.",
				"Lay the seasoned hake on the vegetables, cover and cook for 7 to 8 minutes, until the flesh is white and flakes. Squeeze the lemon over.",
			],
			oven: [
				OVEN,
				"Heat the oven to 200 °C. Spread the potatoes, the fennel and the oil in a dish, salt and bake for 28 minutes.",
				"Add the tomatoes, olives and thyme, lay the hake on top and cook for 13 to 15 minutes, until the flesh flakes. Squeeze the lemon over.",
			],
		},
	},
	"riz-saute-crevettes": {
		name: "Fried rice with prawns and peas",
		description:
			"Rice fried with prawns, peas and a scrambled egg, seasoned with soy sauce.",
		extras: ["Garlic", "Fresh ginger", "Spring onion", P],
		methods: {
			pan: [
				PAN,
				"Boil the rice for about 12 minutes, adding the peas for the last 3, then drain. Defrost the prawns in cold water and dry them.",
				"Heat half the oil in a large pan and cook the prawns, garlic and ginger for 3 to 4 minutes, until pink; set them aside.",
				"Pour in the rest of the oil, scramble the eggs for 1 minute, then add the rice and peas and fry for 3 minutes over high heat.",
				"Put the prawns back with the soy sauce and the spring onion, toss and serve.",
			],
		},
	},
	"saumon-pommes-de-terre-brocoli": {
		name: "Salmon, potatoes and broccoli with dill sauce",
		description:
			"Salmon fillets fried skin side down, potatoes and broccoli, a lemon and dill fromage blanc sauce.",
		extras: ["Dill", "Lemon", S, P],
		methods: {
			pan: [
				PAN,
				"Boil the potatoes for 15 minutes in salted water, adding the frozen broccoli for the last 7 minutes; drain when the tip of a knife goes in easily.",
				"Meanwhile, lay the salmon skin side down in a cold pan with no oil (its own fat is enough) and heat to medium: 6 minutes on the skin, then 2 to 3 minutes on the other side, until pale pink and flaking.",
				"Sauce: fromage blanc, dill, lemon juice, salt and pepper. Serve on the side.",
			],
			oven: [
				OVEN,
				"Heat the oven to 210 °C. Spread the potatoes in small pieces on a tray with 10 g of oil and salt; bake for 20 minutes.",
				"Push the potatoes aside, add the frozen broccoli and the salted salmon fillets, skin side down, and bake for 12 to 15 minutes more, until the salmon flakes and the potatoes are golden.",
				"Make the dill sauce while it cooks and serve it on the side.",
			],
		},
	},
	"pates-thon-tomate-courgettes": {
		name: "Tuna, tomato and courgette pasta",
		description:
			"A tomato sauce with courgettes and tuna, with pasta and a little parmesan. Ready in 20 minutes.",
		extras: ["Garlic", "Oregano or basil", "Chilli (optional)", S],
		methods: {
			pan: [
				PAN,
				"Boil the pasta for the time on the packet (about 10 minutes) and drain it.",
				"Meanwhile, heat the oil in a pan and cook the onion, garlic and courgettes for 6 minutes, until the courgettes are tender.",
				"Add the passata and the oregano, simmer for 5 minutes, then add the flaked tuna just long enough to warm it.",
				"Stir in the pasta and serve with the parmesan.",
			],
		},
	},
	"salade-pois-chiches-thon-feta": {
		name: "Chickpea, tuna and feta salad",
		description:
			"Chickpeas, tuna, tomato, cucumber, red onion and feta with olive oil and lemon. No cooking.",
		extras: ["Lemon juice", "Parsley", "Mint (optional)", "Cumin", S, P],
		methods: {
			"no-cook": [
				NO_COOK,
				"Dice the tomatoes and the cucumber, and finely chop the red onion and the parsley.",
				"In a large bowl, mix the chickpeas, the flaked tuna and the vegetables.",
				"Dress with the oil, the juice of a lemon, the cumin, salt and pepper, then scatter the feta. For a lunch box, keep the dressing apart until you eat.",
			],
		},
	},
	"omelette-champignons-epinards": {
		name: "Mushroom, spinach and emmental omelette",
		description:
			"A big omelette filled with mushrooms, spinach and emmental, with wholemeal bread. Ready in 15 minutes.",
		extras: ["Garlic", "Nutmeg (optional)", S, P],
		methods: {
			pan: [
				PAN,
				"Defrost the spinach for 4 minutes in the microwave in a covered bowl, then press it in a sieve to get the water out.",
				"Heat the oil in a large pan and cook the mushrooms and garlic for 5 minutes over high heat, until golden; add the spinach for 1 minute.",
				"Beat the eggs with the salt and pepper, pour them over the vegetables and cook for 3 to 4 minutes over medium to low heat, covered, until the top is set with no liquid left.",
				"Scatter the emmental, fold the omelette in half and serve with the bread.",
			],
		},
	},
	shakshuka: {
		name: "Shakshuka",
		description:
			"Eggs poached in a tomato, pepper and cumin sauce, crumbled feta, wholemeal bread to mop it up.",
		extras: [
			"Cumin",
			"Paprika",
			"Garlic",
			"Chilli (optional)",
			"Coriander or parsley",
			S,
		],
		methods: {
			pan: [
				PAN,
				"Heat the oil in a large pan that has a lid and cook the onion and peppers for 8 minutes, until tender.",
				"Add the garlic, cumin, paprika and passata, season and simmer for 8 minutes, until the sauce thickens.",
				"Make 8 small wells and break the eggs into them. Cover and cook for 7 to 9 minutes over low heat, until the whites are fully set and the yolks are cooked.",
				"Scatter the feta and herbs and serve with the bread.",
			],
		},
	},
	"dhal-lentilles-corail": {
		name: "Red lentil dal with spinach",
		description:
			"Red lentils cooked down in a curried tomato and coconut milk sauce, spinach, rice and fromage blanc.",
		extras: [
			"Curry powder",
			"Cumin",
			"Turmeric",
			"Ginger",
			"Garlic",
			"Vegetable stock (1 cube)",
			"Lemon juice",
			S,
		],
		methods: {
			pot: [
				POT,
				"Boil the rice in a small saucepan, in twice its volume of salted water, about 12 minutes.",
				"In a large saucepan, cook the onion, garlic and spices for 4 minutes in 3 spoonfuls of water, until the onion is soft.",
				"Rinse the lentils and add them with the passata, the stock cube and 600 ml of water. Simmer for 15 minutes, stirring often, until the lentils have broken down.",
				"Add the frozen spinach and the coconut milk and cook for 5 minutes, until the spinach is hot. Squeeze over some lemon and serve with the rice and the fromage blanc.",
			],
		},
	},
	"curry-pois-chiches-oeufs": {
		name: "Chickpea, spinach and egg curry",
		description:
			"Chickpeas and spinach in a curried tomato sauce softened with fromage blanc, with boiled eggs and a little rice.",
		extras: [
			"Curry powder",
			"Cumin",
			"Garam masala (optional)",
			"Garlic",
			"Ginger",
			S,
		],
		methods: {
			pan: [
				PAN,
				"Boil the eggs for 10 minutes, until the yolk is fully set; cool them under cold water and peel them. Meanwhile, boil the rice, about 12 minutes.",
				"Heat the oil in a large pan and cook the onion, garlic and spices for 5 minutes, until the onion is soft.",
				"Add the passata, the chickpeas and the frozen spinach, cover and simmer for 10 minutes, until the spinach has wilted and is hot.",
				"Off the heat, stir in the fromage blanc (boiling would curdle it), add the halved eggs and serve with the rice.",
			],
		},
	},
	"roules-dinde-houmous": {
		name: "Turkey rolls with hummus and carrot",
		description:
			"Turkey slices spread with hummus and rolled around carrot sticks.",
		extras: ["Cumin (optional)", P],
		methods: {
			"no-cook": [
				NO_COOK,
				"Spread hummus on each slice, lay carrot sticks along the edge and roll up.",
				"Add pepper and eat straight away, or keep it cold in a box.",
			],
		},
	},
	"wrap-thon-fromage-frais": {
		name: "Tuna, cream cheese and cucumber wrap",
		description:
			"A tortilla spread with light cream cheese, tuna, cucumber and sweetcorn.",
		extras: ["Lemon juice", P, "Salad leaves"],
		methods: {
			"no-cook": [
				NO_COOK,
				"Mash the tuna with a fork, with the lemon juice and the pepper.",
				"Spread the cream cheese on the tortilla, add the tuna, cucumber and sweetcorn, then roll it up tightly.",
			],
		},
	},
	"fromage-blanc-framboises": {
		name: "Fromage blanc, raspberries and honey",
		description:
			"Fat free fromage blanc or skyr, fresh or defrosted raspberries, a little honey and some oats.",
		extras: [],
		methods: {
			"no-cook": [
				NO_COOK,
				"Put the fromage blanc in a bowl, add the raspberries (if frozen, move them to the fridge the evening before), the honey and the oats.",
			],
		},
	},
};

/** The names and notes of the ingredients, by their French words. */
export const ENGLISH_INGREDIENTS: Record<string, string> = {
	Aubergine: "Aubergine",
	Beurre: "Butter",
	"Blanc de dinde": "Turkey slices",
	"Bœuf à mijoter": "Stewing beef",
	"Bœuf haché 5 %": "Minced beef, 5% fat",
	Boulgour: "Bulgur",
	Brocoli: "Broccoli",
	Carottes: "Carrots",
	"Champignons de Paris": "Button mushrooms",
	Concombre: "Cucumber",
	"Coulis de tomate": "Passata",
	Courgettes: "Courgettes",
	"Crevettes crues": "Raw prawns",
	"Crème légère 12 %": "Light cream, 12% fat",
	"Emmental râpé": "Grated emmental",
	"Escalopes de dinde": "Turkey escalopes",
	Épinards: "Spinach",
	Fenouil: "Fennel",
	Feta: "Feta",
	"Filet de poulet": "Chicken breast",
	"Filets de merlu": "Hake fillets",
	"Flocons d'avoine": "Oats",
	Framboises: "Raspberries",
	"Fromage blanc 0 % ou skyr": "Fat free fromage blanc or skyr",
	"Fromage frais léger": "Light cream cheese",
	"Graines de chia": "Chia seeds",
	"Graines de sésame": "Sesame seeds",
	"Haricots rouges": "Kidney beans",
	"Haricots verts": "Green beans",
	Houmous: "Hummus",
	"Huile d'olive": "Olive oil",
	"Kéfir de lait": "Milk kefir",
	"Lait de coco": "Coconut milk",
	"Lait demi-écrémé": "Semi skimmed milk",
	"Lentilles corail": "Red lentils",
	"Lentilles vertes": "Green lentils",
	Maïs: "Sweetcorn",
	Miel: "Honey",
	Moutarde: "Mustard",
	Myrtilles: "Blueberries",
	Noisettes: "Hazelnuts",
	"Nouilles aux œufs": "Egg noodles",
	Œufs: "Eggs",
	Oignon: "Onion",
	"Oignon rouge": "Red onion",
	"Olives noires": "Black olives",
	"Olives vertes": "Green olives",
	"Pain complet": "Wholemeal bread",
	"Pain de seigle": "Rye bread",
	"Pains pita": "Pitta breads",
	Parmesan: "Parmesan",
	"Patates douces": "Sweet potatoes",
	"Pavés de saumon": "Salmon fillets",
	Pâtes: "Pasta",
	"Petits pois": "Peas",
	Poire: "Pear",
	Poireaux: "Leeks",
	"Pois chiches": "Chickpeas",
	"Pois gourmands": "Mangetout",
	Poivrons: "Peppers",
	Pomme: "Apple",
	"Pommes de terre": "Potatoes",
	Radis: "Radishes",
	"Riz blanc": "White rice",
	Rumsteck: "Rump steak",
	"Sauce soja": "Soy sauce",
	"Saumon fumé": "Smoked salmon",
	"Thon au naturel": "Tuna in brine",
	Tomate: "Tomato",
	Tomates: "Tomatoes",
	"Tomates pelées": "Peeled tomatoes",
	"Tortilla de blé": "Wheat tortilla",
	"Yaourt nature": "Plain yoghurt",

	"1 boîte, avec leur jus": "1 tin, with the juice",
	"1 grande": "1 large",
	"1 grande boîte, égouttés": "1 large tin, drained",
	"1 grande boîte, égouttés et rincés": "1 large tin, drained and rinsed",
	"1 petite boîte, égoutté": "1 small tin, drained",
	"1 poire, en dés": "1 pear, diced",
	"1 pomme, râpée ou en dés": "1 apple, grated or diced",
	"1 tomate, en tranches": "1 tomato, sliced",
	"1 tranche": "1 slice",
	"2 boîtes, égoutté": "2 tins, drained",
	"2 cuillères à café": "2 teaspoons",
	"2 œufs": "2 eggs",
	"2 pavés de 150 g": "2 fillets of 150 g",
	"2 poivrons, en lanières": "2 peppers, in strips",
	"2 tranches": "2 slices",
	"3 œufs": "3 eggs",
	"4 œufs": "4 eggs",
	"4 petites": "4 small",
	"4 petits": "4 small",
	"4 poivrons, vidés": "4 peppers, emptied",
	"6 œufs": "6 eggs",
	"8 œufs": "8 eggs",
	concassées: "chopped",
	"deux cuillères à soupe": "two tablespoons",
	"en bâtonnets": "in sticks",
	"en cubes": "in cubes",
	"en cubes de 2 cm": "in 2 cm cubes",
	"en demi-rondelles": "in half slices",
	"en dés": "diced",
	"en fines lamelles": "in thin strips",
	"en fines rondelles": "in thin slices",
	"en garniture": "to top it",
	"en gros morceaux": "in large pieces",
	"en lamelles": "in strips",
	"en lanières": "in strips",
	"en morceaux": "in pieces",
	"en petits dés": "finely diced",
	"en rondelles": "sliced",
	"en tranches": "sliced",
	égoutté: "drained",
	égouttées: "drained",
	égouttés: "drained",
	émiettée: "crumbled",
	émincé: "sliced",
	"émincé finement": "finely sliced",
	émincés: "sliced",
	"frais ou décongelés": "fresh or defrosted",
	"fraîches ou surgelées": "fresh or frozen",
	"ou une autre huile": "or another oil",
	"pour la purée": "for the mash",
	"pour la sauce": "for the sauce",
	râpé: "grated",
	râpées: "grated",
	sec: "dry",
	sèches: "dry",
	surgelé: "frozen",
	"surgelées, décortiquées": "frozen, peeled",
	surgelés: "frozen",
	"surgelés, en branches ou hachés": "frozen, leaf or chopped",
	"une cuillère à café": "one teaspoon",
	"une cuillère à soupe": "one tablespoon",
	"une cuillère à soupe rase": "one level tablespoon",
};
