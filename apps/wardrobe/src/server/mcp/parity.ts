// The app and the assistant do the same things: every function that a screen calls is here, with the tool that does the
// same or the reason why it stays in the app. mcp.test.ts fails when one is missing.

type Parity = { tool: string } | { appOnly: string };

export const PARITY: Record<string, Parity> = {
	// the rack
	getRack: { tool: "search_rack" },
	getPiece: { tool: "get_piece" },
	draftFromLink: { tool: "read_link" },
	getDraft: { tool: "keep_piece" },
	keepDraft: { tool: "keep_piece" },
	dropDraft: { tool: "keep_piece" },
	addPiece: { tool: "add_piece" },
	changePiece: { tool: "change_piece" },
	readPieceAgain: { tool: "read_piece_again" },
	putAway: { tool: "put_away" },
	removePiece: { tool: "remove" },
	restorePiece: { tool: "restore" },
	givePiece: { tool: "give_piece" },
	// outfits
	getMoney: { tool: "get_money" },
	getOutfits: { tool: "list_outfits" },
	getOutfit: { tool: "get_outfit" },
	keepOutfit: { tool: "keep_outfit" },
	createOutfit: { tool: "create_outfit" },
	makePicture: { tool: "make_picture" },
	newTake: { tool: "new_take" },
	cancelPicture: { tool: "cancel_picture" },
	likeOutfit: { tool: "like_outfit" },
	approveOutfit: { tool: "approve_outfit" },
	setHotspots: {
		appOnly: "A marker is dragged with a finger, on the picture itself.",
	},
	removeOutfit: { tool: "remove" },
	restoreOutfit: { tool: "restore" },
	getCollections: { tool: "list_collections" },
	createCollection: { tool: "save_collection" },
	changeCollection: { tool: "save_collection" },
	removeCollection: { tool: "remove" },
	restoreCollection: { tool: "restore" },
	getShoppingList: { tool: "read_list" },
	setBought: { tool: "set_bought" },
	// the person
	getProfile: { tool: "get_profile" },
	changeProfile: { tool: "change_profile" },
	confirmAdult: {
		appOnly:
			"They say themselves, on the screen, that they are 18 or over and that the photos are theirs.",
	},
	keepPhoto: {
		appOnly:
			"They keep a photo by looking at it, and the assistant never sees it.",
	},
	removePhoto: { tool: "remove_my_photos" },
	removeMyPhotos: { tool: "remove_my_photos" },
	passStep: { tool: "change_settings" },
	finishOnboarding: { appOnly: "The end of the first visit of the screens." },
	getChoices: { tool: "get_profile" },
	changeChoices: { tool: "change_settings" },
	// friends
	getVoteLinks: { tool: "read_vote_links" },
	createVoteLink: { tool: "save_vote_link" },
	changeVoteLink: { tool: "save_vote_link" },
	revokeVoteLink: { tool: "save_vote_link" },
	removeVoteLink: { tool: "remove" },
	restoreVoteLink: { tool: "restore" },
	getStyling: { tool: "read_styling" },
	askStylist: { tool: "answer_styling" },
	answerInvitation: { tool: "answer_styling" },
	endStyling: { tool: "answer_styling" },
	suggestOutfits: { tool: "suggest_outfits" },
	answerSuggestion: { tool: "answer_suggestion" },
	// the stylist
	getStylist: { tool: "read_stylist" },
	getThread: { tool: "read_stylist" },
	sendToStylist: {
		appOnly: "The assistant is that conversation, with the same tools.",
	},
	stopStylist: {
		appOnly: "It stops an answer that is being read on a screen.",
	},
	removeConversation: { tool: "remove" },
	restoreConversation: { tool: "restore" },
	tryLook: { tool: "try_look" },
	keepLook: { tool: "try_look" },
	trySeries: { tool: "try_series" },
	voteSeries: { tool: "vote_series" },
	rateAnswer: {
		appOnly: "Their thumb on an answer of the stylist of the app.",
	},
	getNotes: { tool: "get_profile" },
	addNote: { tool: "add_note" },
	removeNote: { tool: "remove" },
	restoreNote: { tool: "restore" },
};
