// The sets of containers that the journeys of this folder make, found and removed by their names. Other
// projects of the computer are never touched.

import { execFileSync } from "node:child_process";

export const linesOf = (text: string) => text.split("\n").filter(Boolean);

export const labelled = (set: string) =>
	`label=com.docker.compose.project=${set}`;

/** Containers, volumes, networks and images of these sets. */
export function removeSets(sets: string[]) {
	const docker = (...args: string[]) =>
		linesOf(execFileSync("docker", args, { encoding: "utf8" }));
	for (const set of sets) {
		if (!/^lifewright-e2e-[0-9a-f]{6}(?:-try)?$/.test(set))
			throw new Error(`not a set of these journeys: ${set}`);
		const of = ["--filter", labelled(set)];
		const containers = docker("ps", "-aq", ...of);
		if (containers.length) docker("rm", "-f", ...containers);
		const volumes = docker("volume", "ls", "-q", ...of);
		if (volumes.length) docker("volume", "rm", ...volumes);
		const networks = docker("network", "ls", "-q", ...of);
		if (networks.length) docker("network", "rm", ...networks);
		const images = docker(
			...["image", "ls", `${set}-*`],
			...["--format", "{{.Repository}}:{{.Tag}}"],
		);
		if (images.length) docker("image", "rm", ...images);
	}
}
