/// <reference types="vite/client" />
import type { ContinuationPermit } from "@harbor/attempt-protocol";
import { resolvePackageAssetReference } from "@harbor/content-model";
import {
  loadRuntimeItem,
  reportPreparation,
  type RuntimeItemPayload,
  type RuntimeManifestSummary,
} from "./runtime-session";
type Form = {
  manifest: RuntimeManifestSummary;
  items: Record<string, RuntimeItemPayload>;
  permit: ContinuationPermit;
};
type Sealed = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; cipher: ArrayBuffer; expiry: number };
const MB = 1024 * 1024;
export function checkCapacity(available: number, required: number) {
  if (!Number.isFinite(available) || available < required * 3 + 16 * MB)
    throw Error(
      "Free space for the exam and at least 16 MB for saved work. Recheck before disconnecting.",
    );
}
export function checkTime(p: ContinuationPermit, last: number, now: number) {
  if (
    !Number.isFinite(now) ||
    !Number.isFinite(Date.parse(p.issued)) ||
    !Number.isInteger(p.minutes) ||
    p.minutes < 1 ||
    p.minutes > 240 ||
    !Number.isFinite(last) ||
    last < Date.parse(p.issued) ||
    now < last - 5000
  )
    return "Device time cannot be verified.";
  if (!(Date.parse(p.expires) > now)) return "The authorized time has ended.";
  if (now - last >= p.minutes * 60000) return "The disconnected time limit has been reached.";
  return "";
}
function validateForm(m: RuntimeManifestSummary, p: ContinuationPermit) {
  const timing = m.qtiTiming ?? m.deliveryPolicy.qtiTiming;
  if (
    m.assessmentVersionId !== p.version ||
    JSON.stringify(m.assessmentInstructions ?? []).includes("/api/content/assets/") ||
    m.itemOrder.length !== Object.keys(m.items).length ||
    m.testSequence ||
    m.deliveryPolicy.navigationMode !== "free" ||
    m.deliveryPolicy.secureBrowserRequired ||
    m.deliveryPolicy.safeExamBrowser ||
    m.deliveryPolicy.submissionMode === "individual" ||
    !m.itemOrder.length ||
    new Set(m.itemOrder).size !== m.itemOrder.length ||
    (timing &&
      [...timing.sections, ...timing.testParts, ...timing.itemRefs].some((t) => t.timeLimits))
  )
    throw Error("This form needs connected delivery.");
  for (const id of m.itemOrder) {
    const d = m.items[id];
    if (
      !d ||
      d.timeDependent ||
      d.timeLimits ||
      d.stage?.mode === "staged" ||
      d.stage?.locked ||
      d.stage?.hidden
    )
      throw Error("Use connected delivery for staged or individually timed questions.");
  }
}
export function validateQuestion(
  payload: RuntimeItemPayload,
  m: RuntimeManifestSummary,
  id: string,
) {
  const { item } = payload;
  if (
    m.attemptId !== payload.attemptId ||
    payload.assessmentVersionId !== m.assessmentVersionId ||
    item.id !== id ||
    item.adaptive ||
    item.timeDependent ||
    item.timeLimits ||
    m.items[id].assetIds.some((a) => !item.assets.some((x) => x.id === a))
  )
    throw Error("Published question or asset mismatch. Reconnect and prepare again.");
  const doc = new DOMParser().parseFromString(item.xml, "application/xml");
  let count = 0;
  for (const n of doc.querySelectorAll("*")) {
    if (
      /^(parsererror|script|object|iframe|audio|video|style|link|svg|qti-(include|stylesheet|correct-response|response-processing|template-processing|modal-feedback|feedback-inline|feedback-block|solution|rubric-block))$/i.test(
        n.localName,
      )
    )
      throw Error("Unsupported content: " + n.localName + ". Use connected delivery.");
    if (n.localName.endsWith("interaction")) {
      if (!/^qti-(choice|text-entry|extended-text)-interaction$/.test(n.localName))
        throw Error("Use connected delivery for " + n.localName);
      count++;
    }
    for (const a of n.attributes) {
      if (
        (a.localName === "style" && /url\s*\(|@import/i.test(a.value)) ||
        ["srcset", "data", "poster"].includes(a.localName)
      )
        throw Error("External styling or media needs a connection.");
      if (a.localName === "src" || a.localName === "href") {
        const r = resolvePackageAssetReference(item.href, a.value);
        if (!r.ok || !item.assets.some((x) => x.href === r.href))
          throw Error("A referenced asset is unavailable. Package it with the form.");
      }
    }
  }
  if (!count) throw Error("No supported input on this question.");
}

async function store<T>(run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("delivery-continuation", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("forms");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("Storage or media unavailable."));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("forms", "readwrite", { durability: "strict" });
      const req = run(tx.objectStore("forms"));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? new Error("Storage unavailable."));
    });
  } finally {
    db.close();
  }
}
export async function removeForm(id: string) {
  await store((s) => s.delete(id));
  localStorage.removeItem("last-contact:" + id);
  localStorage.removeItem("clock:" + id);
}
// No timer runs while the browser is closed. Sweep on the next player launch.
export async function purgeExpiredForms(now: number) {
  if (
    !indexedDB.databases ||
    !(await indexedDB.databases()).some((d) => d.name === "delivery-continuation")
  )
    return;
  const expired: string[] = [];
  await store((s) => {
    const cursor = s.openCursor();
    cursor.onsuccess = () => {
      const record = cursor.result;
      if (!record) return;
      if (record.value.expiry <= now) {
        if (typeof record.key === "string") expired.push(record.key);
        record.delete();
      }
      record.continue();
    };
    return cursor;
  });
  for (const id of expired) {
    localStorage.removeItem("last-contact:" + id);
    localStorage.removeItem("clock:" + id);
  }
}
async function shell() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext)
    throw Error("Use a secure managed browser with service workers enabled.");
  const registration = await navigator.serviceWorker.register("/continuation-sw.js", {
    scope: "/session",
  });
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw Error("Cannot prepare the offline player.");
  if (worker.state !== "activated")
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Player installation timed out. Keep the device connected.")),
        10000,
      );
      worker.addEventListener("statechange", () => {
        if (worker.state === "activated") {
          clearTimeout(timer);
          resolve();
        } else if (worker.state === "redundant") {
          clearTimeout(timer);
          reject(Error("Player installation failed."));
        }
      });
    });
  const urls = new Set(["/session"]);
  for (const r of performance.getEntriesByType("resource")) {
    const u = new URL(r.name);
    if (
      u.origin === location.origin &&
      (/^\/assets\/[^/]+\.(?:m?js|css|woff2?)$/.test(u.pathname) ||
        (import.meta.env.DEV && /^\/(src\/|@vite\/|@fs\/|@id\/|node_modules\/)/.test(u.pathname)))
    )
      urls.add(u.href);
  }
  if (!import.meta.env.DEV) {
    for (const node of document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
      'script[type="module"][src],link[rel="stylesheet"],link[rel="modulepreload"]',
    )) {
      const path = new URL(node instanceof HTMLScriptElement ? node.src : node.href);
      if (path.origin === location.origin) urls.add(path.href);
    }
  }
  if (urls.size < 2) throw Error("Player files unavailable. Reload while connected.");
  const cache = await caches.open("delivery-shell-v1");
  await cache.addAll([...urls]);
}
function binding(id: string, p: ContinuationPermit) {
  return new TextEncoder().encode(
    JSON.stringify([id, p.version, p.device, p.revision, p.expires, p.minutes]),
  );
}
export async function restoreForm(id: string, p: ContinuationPermit, device: string) {
  if (p.device !== device) throw Error("Return to the prepared workstation.");
  const sealed: Sealed | undefined = await store((s) => s.get(id));
  if (!sealed) return null;
  if (sealed.expiry <= Date.now()) {
    await removeForm(id);
    throw Error("Preparation expired. Reconnect for supervised recovery.");
  }
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: sealed.iv, additionalData: binding(id, p) },
    sealed.key,
    sealed.cipher,
  );
  const form = JSON.parse(new TextDecoder().decode(bytes)) as Form;
  if (
    form.manifest.attemptId !== id ||
    form.permit.device !== device ||
    form.permit.revision !== p.revision
  )
    throw Error("Prepare this version again.");
  validateForm(form.manifest, p);
  for (const itemId of form.manifest.itemOrder)
    validateQuestion(form.items[itemId], form.manifest, itemId);
  return form;
}
export async function imageData(asset: RuntimeItemPayload["item"]["assets"][number]) {
  const url = new URL(asset.url, location.origin);
  if (
    url.origin !== location.origin ||
    !url.pathname.startsWith("/api/") ||
    !asset.sha256 ||
    !/^image\/(png|jpeg|gif|webp)$/.test(asset.mediaType)
  )
    throw Error("Package local images with checksums.");
  const res = await fetch(url, { cache: "no-store", redirect: "error" });
  if (!res.ok) throw Error("Missing image. Reconnect and prepare again.");
  const bytes = await res.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  if (bytes.byteLength !== asset.sizeBytes || digest !== asset.sha256)
    throw Error("Image verification failed. Restore the published asset.");
  const blob = new Blob([bytes], { type: asset.mediaType });
  const decoded = await createImageBitmap(blob);
  decoded.close();
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error("Storage or media unavailable."));
    r.readAsDataURL(blob);
  });
}
export async function prepareForm(
  m: RuntimeManifestSummary,
  p: ContinuationPermit,
  device: string,
  progress: (s: string) => void,
) {
  validateForm(m, p);
  if (device !== p.device || !navigator.onLine || !navigator.userAgent.includes("Chrome/"))
    throw Error("Use the assigned connected Chromium workstation.");
  const durable = await navigator.storage.persist();
  if (!durable) throw Error("Allow persistent storage on this managed workstation.");
  const quota = await navigator.storage.estimate();
  const space = (quota.quota ?? 0) - (quota.usage ?? 0);
  checkCapacity(space, 0);
  await shell();
  const items: Form["items"] = Object.create(null),
    images = new Map<string, string>();
  for (const [index, itemId] of m.itemOrder.entries()) {
    progress("Checking question " + (index + 1) + " of " + m.itemOrder.length);
    const value = await loadRuntimeItem({ attemptId: m.attemptId, itemId });
    validateQuestion(value, m, itemId);
    for (const a of value.item.assets) {
      const key = a.sha256;
      if (!key) throw Error("Asset checksum unavailable.");
      if (!images.has(key)) images.set(key, await imageData(a));
      a.url = images.get(key)!;
    }
    items[itemId] = value;
  }
  const data = new TextEncoder().encode(JSON.stringify({ manifest: m, items, permit: p }));
  checkCapacity(space, data.length);
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: binding(m.attemptId, p) },
    key,
    data,
  );
  await store((s) => s.put({ key, iv, cipher, expiry: Date.parse(p.expires) }, m.attemptId));
  try {
    const result = await restoreForm(m.attemptId, p, device);
    if (!result) throw Error("Stored copy unavailable.");
    const receipt = await reportPreparation({
      attempt: m.attemptId,
      version: p.version,
      count: m.itemOrder.length,
      rehearsal: import.meta.env.DEV,
      device,
      expires: p.expires,
      revision: p.revision,
    });
    const at = Date.parse(receipt.at);
    if (checkTime(p, at, Date.now())) throw Error("Check the workstation time and reconnect.");
    localStorage.setItem("clock:" + m.attemptId, String(at));
    localStorage.setItem("last-contact:" + m.attemptId, String(at));
    return result;
  } catch (e) {
    await removeForm(m.attemptId);
    throw e;
  }
}
