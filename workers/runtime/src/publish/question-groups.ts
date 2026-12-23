import type { QuestionGroup } from "@harbor/content-model";
import {
  parseQtiFixedTestOrdering,
  type QtiAssessmentTestPackageModel,
} from "@longsightgroup/qti3-core";
import path from "node:path";
import type { PreparedQtiItem } from "./qti-package-preparation";
import { PublishInputError } from "./publish-errors";

function invalid(): never {
  throw new PublishInputError(
    422,
    "Incomplete or incompatible question group. Restore its members in one fixed section.",
  );
}
export function prepareGroups(
  items: readonly PreparedQtiItem[],
  test: QtiAssessmentTestPackageModel | undefined,
  adaptive: boolean,
) {
  const groups = new Map<string, QuestionGroup>();
  for (const item of items) {
    const xml = new TextDecoder().decode(item.bytes);
    const markers = [...xml.matchAll(/\bclass=["']qflow-group-([^"']*)["']/g)];
    if (!markers.length) continue;
    const m = /^([a-f0-9-]{36})_(\d+)_([a-f0-9-]{36})_(shared|staged)_(\d+)_(\d+)$/.exec(
      markers[0][1],
    );
    if (!m || markers.length !== 1 || adaptive || item.adaptive) invalid();
    const [, id, rev, instance, mode, position, size] = m;
    const n = Number(position),
      count = Number(size),
      revision = Number(rev);
    if (
      count < 2 ||
      count > 100 ||
      n < 1 ||
      n > count ||
      !Number.isSafeInteger(revision) ||
      revision < 1
    )
      invalid();
    const g: QuestionGroup = groups.get(instance) ?? {
      id,
      revision,
      instance,
      mode: mode === "shared" ? "shared" : "staged",
      members: Array<string>(count).fill(""),
    };
    if (
      g.members.length !== count ||
      g.members[n - 1] ||
      g.id !== id ||
      g.mode !== mode ||
      g.revision !== revision
    )
      invalid();
    const exhibits = [...xml.matchAll(/\bclass=["']qflow-exhibit-([^"']*)["']/g)].map((match) => {
      const parsed = /^([a-f0-9-]{36})_(\d+)$/.exec(match[1]);
      if (!parsed || !Number.isSafeInteger(+parsed[2]) || +parsed[2] < 1) invalid();
      return { id: parsed[1], revision: +parsed[2] };
    });
    if (exhibits.length) {
      if (new Set(exhibits.map((e) => e.id)).size !== exhibits.length) invalid();
      g.exhibits = { ...g.exhibits, [item.id]: exhibits };
    }
    g.members[n - 1] = item.id;
    groups.set(instance, g);
  }
  if (!groups.size) return {};
  if (!test) invalid();
  const parsed = parseQtiFixedTestOrdering(test.xml);
  if (!parsed.ok) invalid();
  const byPath = new Map(items.map((i) => [i.href, i.id]));
  for (const g of groups.values()) {
    if (g.members.includes("") || new Set(g.members).size !== g.members.length) invalid();
    if (
      !parsed.value.sections.some((section) => {
        const ids = section.items.map((ref) =>
          byPath.get(path.posix.join(path.posix.dirname(test.href), ref.href)),
        );
        const start = ids.indexOf(g.members[0]);
        return (
          start >= 0 &&
          g.members.every(
            (id, k) =>
              ids[start + k] === id &&
              !!section.items[start + k].fixed === !!section.items[start].fixed,
          )
        );
      })
    )
      invalid();
  }
  return { questionGroups: [...groups.values()] };
}
