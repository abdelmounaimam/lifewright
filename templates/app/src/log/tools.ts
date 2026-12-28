// What the assistant can do in the app. A description is written for the model: what the tool does, when to
// use it, how to undo it. The first text of an answer is one sentence that can be read aloud.

import { data, fail, READ, toolKit, WRITE } from "@lifewright/app/mcp";
import { z } from "zod";

import type { tables } from "#/db/schema";

import { bodySchema, daySchema } from "./contract";
import { logOf } from "./log.server";

const { defineTool } = toolKit<typeof tables>();

export const INSTRUCTIONS = `A log of short lines, one thought or event each, filed under a day.
Write down what the person says, in their words. Never add a line they did not ask for.`;

export const TOOLS = [
	defineTool({
		name: "read_log",
		title: "Read the log",
		description:
			"The latest lines, newest first, with the id of each, today's date and how many lines a day the person wants to write.",
		inputSchema: {},
		annotations: READ,
		run: async (_args, me) => {
			const log = await logOf(me).read();
			const today = log.entries.filter((e) => e.day === log.today).length;
			return data(`${today} of ${log.goal} written today.`, log);
		},
	}),
	defineTool({
		name: "add_entry",
		title: "Write a line",
		description:
			"Adds one line to the log. Leave the day out for today. To undo, call remove_entry with the id it returns.",
		inputSchema: { body: bodySchema, day: daySchema.optional() },
		annotations: WRITE,
		run: async (args, me) => {
			const entry = await logOf(me).add(args);
			return data(`Written for ${entry.day}.`, { entry });
		},
	}),
	defineTool({
		name: "remove_entry",
		title: "Remove a line",
		description:
			"Removes a line by its id, or brings a removed one back with restore: true.",
		inputSchema: { id: z.string(), restore: z.boolean().default(false) },
		annotations: WRITE,
		run: async ({ id, restore }, me) => {
			const log = logOf(me);
			const entry = await (restore ? log.restore(id) : log.remove(id));
			if (!entry) return fail("No line has this id. read_log lists them.");
			return data(restore ? "It is back." : "Removed.", { entry });
		},
	}),
];
