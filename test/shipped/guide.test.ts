// Checks the address the error messages print for a step of the guide. Needs
// no key and no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { guideSite, openStep, stepLink } from "../../src/guide.ts";

describe("the guide's address", () => {
  it("is the workshop repo's Pages site", () => {
    assert.equal(guideSite, "https://nstaab1.github.io/roll-for-retrieval/");
  });

  it("takes a step's page to the step itself", () => {
    assert.equal(
      stepLink("act-2", 3),
      "https://nstaab1.github.io/roll-for-retrieval/act-2.html#step-3",
    );
  });

  it("tells the attendee which page and step to open", () => {
    assert.equal(
      openStep("fix-access-leak", 4),
      "Open https://nstaab1.github.io/roll-for-retrieval/fix-access-leak.html#step-4, step 4.",
    );
  });
});
