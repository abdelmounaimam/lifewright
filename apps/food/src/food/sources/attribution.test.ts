import assert from "node:assert/strict";
import { test } from "node:test";

import { ATTRIBUTION } from "./attribution";
import { CIQUAL } from "./ciqual";

test("the Ciqual attribution matches the imported table", () => {
	assert.equal(ATTRIBUTION.ciqual.version, CIQUAL.version);
	assert.equal(ATTRIBUTION.ciqual.revision, CIQUAL.date);
	assert.equal(ATTRIBUTION.ciqual.url, CIQUAL.source);
	assert.equal(ATTRIBUTION.ciqual.doi, CIQUAL.doi);
	assert.equal(ATTRIBUTION.ciqual.license, CIQUAL.license);
	assert.equal(ATTRIBUTION.ciqual.citation, CIQUAL.citation);
});
