// The folders that belong to the person, never to the project: the public repository ships none of
// them, so an update can never touch or conflict with what someone wrote about their life.

export const PERSONAL = ["life", "profile", "knowledge"] as const;

/** The files of `paths` that belong to a person. */
export const personalFiles = (paths: string[]) =>
	paths.filter((p) => PERSONAL.some((folder) => p.startsWith(`${folder}/`)));
