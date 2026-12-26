// A new pair of keys for notifications (VAPID). Run: node packages/app/scripts/vapid-keys.mjs
// Both go in the server's environment, never in the repository. Changing them later makes every device
// turn its notifications on again.

import { createECDH } from "node:crypto";

const pair = createECDH("prime256v1");
pair.generateKeys();
console.log(`VAPID_PUBLIC_KEY=${pair.getPublicKey("base64url")}`);
console.log(
	// always 32 bytes: a key that starts with zeros comes back shorter
	`VAPID_PRIVATE_KEY=${Buffer.from(pair.getPrivateKey("hex").padStart(64, "0"), "hex").toString("base64url")}`,
);
console.log("VAPID_SUBJECT=mailto:you@example.com");
