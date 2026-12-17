import { readFileSync } from "node:fs";
import { createItemSession, parseQtiXml } from "@longsightgroup/qti3-core";
import { expect, it } from "vitest";
import { previewNeedsRestart } from "./preview-restore";

const xml = readFileSync(
  new URL("../../../../tests/fixtures/qti/saved-preview/item.xml", import.meta.url),
  "utf8",
);

function savedState(source = xml) {
  const parsed = parseQtiXml(source);
  if (!parsed.document) throw new Error("Expected a parsed fixture item.");
  const session = createItemSession(parsed.document, undefined, {
    presentationSeed: "preview-regression",
  });
  session.respond("RESPONSE", "A");
  return session.serialize();
}

it("recognizes the published Presidents preview with missing saved shuffle order and retains its response", () => {
  const { presentation: _presentation, ...state } = savedState();
  const before = structuredClone(state);
  expect(previewNeedsRestart({ mode: "preview", xml, state })).toBe(true);
  expect(state).toEqual(before);
  expect(state.responses.RESPONSE).toBe("A");
});

it("restores current previews with their saved order and response intact", () => {
  const state = savedState();
  expect(previewNeedsRestart({ mode: "preview", xml, state })).toBe(false);
  const parsed = parseQtiXml(xml);
  if (!parsed.document) throw new Error("Expected a parsed fixture item.");
  const restored = createItemSession(parsed.document, state);
  expect(restored.presentation().ok).toBe(true);
  expect(restored.serialize().presentation).toEqual(state.presentation);
  expect(restored.serialize().responses.RESPONSE).toBe("A");
});

it("does not restart a fresh preview or one without shuffled choices", () => {
  expect(previewNeedsRestart({ mode: "preview", xml, state: undefined })).toBe(false);
  const unshuffled = xml.replace('shuffle="true"', 'shuffle="false"');
  expect(
    previewNeedsRestart({ mode: "preview", xml: unshuffled, state: savedState(unshuffled) }),
  ).toBe(false);
});

it("never offers to replace a learner attempt", () => {
  const { presentation: _presentation, ...state } = savedState();
  for (const mode of ["institutional-sso", "access-code", "lti"] as const) {
    expect(previewNeedsRestart({ mode, xml, state })).toBe(false);
  }
});
