// The app's own environment variables, next to the ones every app has. The one file that reads the
// environment. The bank ones are described at the top of src/bank/enable-banking.ts; a person fills them
// with `pnpm lw keys money`.

import { defineEnv, text } from "@lifewright/app/env";

export const appEnv = defineEnv({
	/** mock: the demo, chosen on purpose (src/bank/provider.ts). Unset: enablebanking once its application id is
	 * there, and no bank until then */
	BANK_PROVIDER: text(),
	/** the bank as Enable Banking names it ("Revolut", "BNP Paribas") */
	BANK_NAME: text(),
	/** its country, two letters; unset: the one of the profile */
	BANK_COUNTRY: text(),
	/** names on the accounts of the owner of this copy, comma separated: a transfer to one of them is
	 * between their own accounts. Unset: the name in the profile */
	BANK_OWNER_NAMES: text(),
	/** the demo: another invented history, another state of the consent (active, expiring, expired, none) */
	BANK_MOCK_SEED: text(),
	BANK_MOCK_CONSENT: text(),
	ENABLE_BANKING_APP_ID: text(),
	/** the key itself, or the path of its file */
	ENABLE_BANKING_PRIVATE_KEY: text(),
	ENABLE_BANKING_PRIVATE_KEY_PATH: text(),
	ENABLE_BANKING_API_URL: text(),
	ENABLE_BANKING_CONSENT_DAYS: text(),
});
