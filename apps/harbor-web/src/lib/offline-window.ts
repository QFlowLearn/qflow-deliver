import { checkTime, prepareForm, restoreForm, removeForm } from "./continuation";
import type { ContinuationPermit } from "@harbor/attempt-protocol";
import {
  loadRuntimeItem,
  type RuntimeItemPayload,
  type RuntimeManifestSummary,
} from "./runtime-session";
import { ref } from "./preact-reactivity";

export function standaloneQuestion({ item }: RuntimeItemPayload) {
  if (item.adaptive || item.assets.length || item.timeDependent || item.timeLimits) return false;
  const xml = new DOMParser().parseFromString(item.xml, "application/xml");
  let interactions = 0;
  for (const node of xml.querySelectorAll("*")) {
    if (
      /^(parsererror|object|img|video|audio|iframe|script|style|link|qti-template-processing|qti-include)$/i.test(
        node.localName,
      ) ||
      Array.from(node.attributes).some((a) =>
        ["href", "src", "srcset", "style", "data"].includes(a.localName),
      )
    )
      return false;
    if (node.localName.endsWith("interaction")) {
      if (
        ![
          "qti-choice-interaction",
          "qti-text-entry-interaction",
          "qti-extended-text-interaction",
        ].includes(node.localName)
      )
        return false;
      interactions++;
    }
  }
  return interactions > 0;
}

// Keep a contiguous lookahead in this tab only. Never fetch past a restricted item.
export function createOfflineWindow() {
  const items = ref<Record<string, RuntimeItemPayload>>({});
  const complete = ref<Awaited<ReturnType<typeof restoreForm>>>(null);
  const notice = ref(""),
    busy = ref(false),
    blocked = ref("");
  function reset() {
    complete.value = null;
    items.value = {};
    notice.value = "";
    blocked.value = "";
  }
  function verify(now: number) {
    const form = complete.value;
    if (!form) return;
    try {
      const id = form.manifest.attemptId;
      const prior = Number(localStorage.getItem("clock:" + id));
      const last = Number(localStorage.getItem("last-contact:" + id));
      blocked.value = checkTime(form.permit, last, now);
      if (!prior || now < prior - 5000) blocked.value = "Device time cannot be verified.";
      if (!blocked.value && now - prior >= 5000) localStorage.setItem("clock:" + id, String(now));
    } catch {
      blocked.value = "Cannot verify workstation storage.";
    }
  }
  function install(form: NonNullable<typeof complete.value>) {
    items.value = form.items;
    complete.value = form;
    verify(Date.now());
  }
  async function download(m: RuntimeManifestSummary, p: ContinuationPermit, device: string) {
    busy.value = true;
    notice.value = "Checking this workstation…";
    try {
      const form = await prepareForm(m, p, device, (s) => {
        notice.value = s;
      });
      install(form);
      notice.value = "";
    } catch (e) {
      notice.value = e instanceof Error ? e.message : "Verification failed. Remain connected.";
    } finally {
      busy.value = false;
    }
  }
  async function restore(id: string, p: ContinuationPermit, device: string) {
    const form = await restoreForm(id, p, device);
    if (!form) throw Error("No verified copy. " + p.recovery);
    install(form);
    if (blocked.value) throw Error(blocked.value + " " + p.recovery);
    return form;
  }
  async function cleanup(id: string) {
    reset();
    await removeForm(id);
  }
  function prepare(manifest: RuntimeManifestSummary, current: RuntimeItemPayload) {
    if (complete.value?.manifest.attemptId === manifest.attemptId) return;
    const { deliveryPolicy: policy, itemOrder, attemptId, assessmentVersionId } = manifest;
    const previous = items.value;
    const window: Record<string, RuntimeItemPayload> = {};
    items.value = window;
    const timing = manifest.qtiTiming ?? policy.qtiTiming;
    if (
      policy.navigationMode !== "free" ||
      policy.secureBrowserRequired ||
      policy.safeExamBrowser ||
      policy.submissionMode === "individual" ||
      manifest.testSequence ||
      (timing &&
        [...timing.sections, ...timing.testParts, ...timing.itemRefs].some((t) => t.timeLimits)) ||
      Object.values(manifest.items).some((i) => i.stage) ||
      !standaloneQuestion(current)
    )
      return;
    const start = itemOrder.indexOf(current.item.id);
    if (start < 0) return;
    const ids = itemOrder.slice(start + 1, start + 6);
    async function fill() {
      for (const itemId of ids) {
        const descriptor = manifest.items[itemId];
        if (
          !descriptor ||
          descriptor.assetIds.length ||
          descriptor.timeDependent ||
          descriptor.timeLimits
        )
          break;
        const item = previous[itemId] ?? (await loadRuntimeItem({ attemptId, itemId }));
        if (
          items.value !== window ||
          item.attemptId !== attemptId ||
          item.assessmentVersionId !== assessmentVersionId ||
          item.item.id !== itemId ||
          !standaloneQuestion(item)
        )
          return;
        window[itemId] = item;
      }
      if (items.value === window) items.value = { ...window };
    }
    // A failed lookahead must never prevent normal online navigation.
    void fill().catch(() => {
      if (items.value === window) items.value = { ...window };
    });
  }
  return {
    items,
    prepare,
    complete,
    notice,
    busy,
    blocked,
    reset,
    verify,
    download,
    restore,
    cleanup,
  };
}
