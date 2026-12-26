import { useMemo, useState } from "preact/hooks";
import { useHarborRuntime } from "@/lib/harbor-runtime";

// Only inspect delivered controls. Never derive accessible names from the key,
// the stored answers, or another question in a group.
export function ClearResponses({ xml, disabled }: { xml: string; disabled: boolean }) {
  const runtime = useHarborRuntime();
  const [notice, set] = useState("");
  const controls = useMemo(() => {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return Array.from(doc.querySelectorAll("qti-item-body [response-identifier]")).flatMap(
      (item, index) => {
        const id = item.getAttribute("response-identifier");
        const kind = item.localName;
        if (
          !id ||
          !["qti-choice-interaction", "qti-hotspot-interaction", "qti-order-interaction"].includes(
            kind,
          )
        )
          return [];
        const label =
          kind === "qti-order-interaction"
            ? "Reset order"
            : kind === "qti-hotspot-interaction"
              ? "Clear region"
              : "Clear choice";
        return [{ id, label, index }];
      },
    );
  }, [xml]);
  if (!controls.length) return null;
  return (
    <div class="response-actions">
      {controls.map(({ id, label, index }) => {
        const duplicate = controls.filter((c) => c.label === label).length > 1;
        return (
          <button
            type="button"
            key={id}
            disabled={disabled}
            class="session-utility-action"
            onClick={() => {
              const cleared = runtime.rendererHost.value?.clearResponse?.(id);
              set(
                cleared
                  ? label === "Reset order"
                    ? "Order reset."
                    : "Selection cleared."
                  : "Unable to clear this response.",
              );
            }}
          >
            {label}
            {duplicate ? " " + (index + 1) : ""}
          </button>
        );
      })}
      <span class={notice.startsWith("Unable") ? "" : "visually-hidden"} role="status">
        {notice}
      </span>
    </div>
  );
}
