import {
	createFileInputController,
	FileInput as FileInputPrimitive,
	FileInputTrigger as FileInputTriggerPrimitive,
} from "@ui-sdk/react/file-input";
import type * as React from "react";

import type { PlainProps } from "./plain-props";

/** Choose files (the system picker, drops, paste), with no styles of its own. */
function FileInput(
	props: PlainProps<React.ComponentProps<typeof FileInputPrimitive>>,
) {
	return <FileInputPrimitive {...props} />;
}

/** The button that opens the system picker, inside a FileInput, with no styles of its own. */
function FileInputTrigger(
	props: PlainProps<React.ComponentProps<typeof FileInputTriggerPrimitive>>,
) {
	return <FileInputTriggerPrimitive {...props} />;
}

export { createFileInputController, FileInput, FileInputTrigger };
