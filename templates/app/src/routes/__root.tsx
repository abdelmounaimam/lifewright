import { rootRoute } from "@lifewright/app/root";
import { createRootRoute } from "@tanstack/react-router";

import appCss from "../styles.css?url";

export const Route = createRootRoute(rootRoute(appCss));
