import {
	pageHead,
	SignIn,
	signInLoader,
	signInSearch,
} from "@lifewright/app/signin";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/signin")({
	validateSearch: signInSearch,
	loader: signInLoader,
	head: pageHead("Sign in"),
	component: SignIn,
});
