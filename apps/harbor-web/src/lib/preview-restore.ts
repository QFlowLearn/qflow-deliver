import {
  parseQtiXml,
  prepareQtiPresentation,
  type QtiAttemptStateV1,
} from "@longsightgroup/qti3-core";
import type { LaunchMode } from "@harbor/attempt-protocol";

/** Identifies saved previews whose original shuffled choice order cannot be restored. */
export function previewNeedsRestart(input: {
  readonly mode: LaunchMode | undefined;
  readonly xml: string;
  readonly state: QtiAttemptStateV1 | undefined;
}): boolean {
  if (input.mode !== "preview" || !input.state || input.state.presentation !== undefined) {
    return false;
  }
  const parsed = parseQtiXml(input.xml);
  if (!parsed.ok || !parsed.document) return false;
  const presentation = prepareQtiPresentation(
    parsed.document.item,
    input.state.templateValues ?? {},
    {
      kind: "restore",
      state: undefined,
    },
  );
  return (
    !presentation.ok &&
    presentation.diagnostics.some((diagnostic) => diagnostic.code === "presentation.order.invalid")
  );
}
