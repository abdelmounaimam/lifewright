// Where the built server listens when nothing says it: this computer only. Nitro listens on every network
// it finds, so an app started by hand would be open to everyone on the same Wi-Fi. Whoever wants more says
// HOST: the Dockerfile does, for a container is reached through its network, here as on the internet.
//
// Nitro reads HOST after this file was loaded, and before it starts the plugins: the work is done here, not
// in the plugin.

import { definePlugin } from "nitro";

process.env.HOST ||= "127.0.0.1";

export default definePlugin(() => {});
