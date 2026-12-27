import { useState, useEffect } from "preact/hooks";
import { readQtiResponseSnapshots } from "@harbor/attempt-protocol";
import { hasQtiResponseValue } from "@/lib/harbor-runtime/validation";

export type Mark = { start: number; end: number };
export type Work = { flag: boolean; crossed: string[]; marks: Mark[]; note: string };
export const blank: Work = { flag: false, crossed: [], marks: [], note: "" };
type Pages = Record<string, Work>;
function read(key: string): Pages {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
export function usePrivateWork(attempt?: string, version?: string, finished = false) {
  const key = attempt && version ? "qflow.work." + JSON.stringify([attempt, version]) : "";
  const [cache, set] = useState<{ key: string; pages: Pages }>(() => ({
    key,
    pages: key ? read(key) : {},
  }));
  const [warning, warn] = useState(false);
  const pages = key === cache.key ? cache.pages : {};
  useEffect(() => {
    if (!key) return;
    if (finished) {
      try {
        sessionStorage.removeItem(key);
      } catch {
        warn(true);
      }
      set({ key, pages: {} });
    } else if (cache.key !== key) {
      set({ key, pages: read(key) });
      warn(false);
    }
  }, [key, finished, cache.key]);
  function save(id: string, work: Work) {
    if (!key || finished) return;
    const next = { ...pages, [id]: work };
    set({ key, pages: next });
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      warn(true);
    }
  }
  return { pages, save, warning };
}
export function countWork(ids: readonly string[], pages: Pages, states: Record<string, unknown>) {
  let answered = 0,
    flagged = 0,
    crossed = 0;
  const remaining: number[] = [],
    flags: number[] = [];
  ids.forEach((id, index) => {
    if (readQtiResponseSnapshots(states[id]).some((r) => hasQtiResponseValue(r.value))) answered++;
    else remaining.push(index + 1);
    if (pages[id]?.flag) {
      flagged++;
      flags.push(index + 1);
    }
    crossed += pages[id]?.crossed?.length ?? 0;
  });
  return { answered, remaining, flags, flagged, crossed };
}

// Offsets refer only to visible question text. Never rewrite renderer markup or responses.
export function questionText(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Node; start: number; end: number }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (
      node.parentElement?.closest(
        "input,textarea,select,button,[hidden],[aria-hidden=true],style,script",
      )
    )
      continue;
    const start = text.length;
    text += node.textContent;
    nodes.push({ node, start, end: text.length });
  }
  function range(m: Mark) {
    const a = nodes.find((n) => m.start >= n.start && m.start < n.end),
      b = nodes.find((n) => m.end > n.start && m.end <= n.end);
    if (!a || !b || m.start >= m.end) return [];
    const r = document.createRange();
    r.setStart(a.node, m.start - a.start);
    r.setEnd(b.node, m.end - b.start);
    return [r];
  }
  function selected(r: Range) {
    const a = nodes.find((n) => n.node === r.startContainer),
      b = nodes.find((n) => n.node === r.endContainer);
    if (a && b && !r.collapsed)
      return { start: a.start + r.startOffset, end: b.start + r.endOffset };
  }
  return { text, range, selected };
}
