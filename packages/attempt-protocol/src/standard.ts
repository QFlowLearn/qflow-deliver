export type Decision = {
  edition: string;
  revision: number;
  state: "Meets" | "Below" | "Pending";
  requirements: {
    label: string;
    minimum: string;
    boundary: string;
    earned: string;
    maximum: string;
    state: "Meets" | "Below" | "Pending";
    reason: string;
  }[];
};
export type DecisionChange = { followUp?: string; before: Decision; after: Decision };
export function explainDecision(d: Decision) {
  return (
    d.state +
    " · " +
    d.requirements
      .map(
        (r) =>
          r.label +
          " " +
          r.earned +
          "/" +
          r.maximum +
          " requires " +
          r.boundary +
          " (" +
          r.minimum +
          ") " +
          (r.reason || r.state),
      )
      .join(" · ") +
    " · Revision " +
    d.revision
  );
}
export function decisionImpact(changes: DecisionChange[]) {
  if (!changes.length) return "";
  const count = (s: Decision["state"]) => changes.filter((c) => c.after.state === s).length;
  const moved = (s: Decision["state"]) =>
    changes.filter((c) => c.after.state === s && c.before.state !== s).length;
  return (
    "Passing standard " +
    changes[0].after.requirements
      .map((r, i) => {
        const b = changes[0].before.requirements[i];
        if (!b || b.label !== r.label)
          return r.label + " at least " + r.minimum + " (" + r.boundary + "/" + r.maximum + ")";
        return (
          r.label +
          " at least " +
          r.minimum +
          " (" +
          b.boundary +
          "/" +
          b.maximum +
          " to " +
          r.boundary +
          "/" +
          r.maximum +
          ")"
        );
      })
      .join(", ") +
    ". Of " +
    changes.length +
    ", " +
    changes.filter((c) => c.before.state === "Meets").length +
    " originally met the standard. Now " +
    count("Meets") +
    " meet it, " +
    count("Below") +
    " below, " +
    count("Pending") +
    " pending. Changes to meets " +
    moved("Meets") +
    ", to below " +
    moved("Below") +
    ", to pending " +
    moved("Pending") +
    ". Edition " +
    changes[0].after.edition +
    "."
  );
}
