import { useState } from "preact/hooks";
import type { RefObject } from "preact";
import {
  institutionRoles,
  type CampusName,
  type InstitutionWorkspace,
  type TimingPreview,
} from "@harbor/attempt-protocol";

const operations: Record<string, string> = {
  create: "Add unit",
  map: "Map sections",
  place: "Place exam",
  edit: "Rename or assign owner",
  retire: "Retire",
  roster: "Reconcile students",
  grant: "Grant access",
  revoke: "Revoke access",
  policy: "Set defaults",
  timing: "Check exam timing",
  rollover: "Copy to next period",
};
function date(value: string) {
  return new Date(value).toLocaleString();
}
function Field({
  name,
  label,
  items,
  optional,
  change,
  initial,
}: {
  name: string;
  label: string;
  items: CampusName[];
  optional?: string;
  change?: (v: string) => void;
  initial?: string;
}) {
  return (
    <label class="field">
      <span>{label}</span>
      <select
        name={name}
        required={!optional}
        defaultValue={initial ?? ""}
        onChange={(e) => change?.(e.currentTarget.value)}
      >
        <option value="">{optional ?? "Choose…"}</option>
        {items.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
}
function Checks({
  items,
  name,
  label,
  initial = [],
}: {
  items: CampusName[];
  name: string;
  label: string;
  initial?: string[];
}) {
  const [query, search] = useState("");
  const [selected, set] = useState(() => new Set(initial));
  const matches = items.filter(
    (item) => !selected.has(item.id) && item.name.toLowerCase().includes(query.toLowerCase()),
  );
  const visible = [...items.filter((item) => selected.has(item.id)), ...matches.slice(0, 60)];
  return (
    <fieldset class="campus-checks">
      <legend>
        {label} {selected.size > 0 && "(" + selected.size + ")"}
      </legend>
      {items.length > 20 && (
        <input
          type="search"
          aria-label={"Find " + label}
          placeholder="Search"
          value={query}
          onInput={(e) => search(e.currentTarget.value)}
        />
      )}
      {visible.map((item) => (
        <label key={item.id}>
          <input
            type="checkbox"
            name={name}
            value={item.id}
            checked={selected.has(item.id)}
            onChange={(e) => {
              const next = new Set(selected);
              if (e.currentTarget.checked) next.add(item.id);
              else next.delete(item.id);
              set(next);
            }}
          />{" "}
          {item.name}
        </label>
      ))}
      {!visible.length && <p>None available</p>}
      {matches.length > 60 && <p>Showing 60 of {matches.length} matches</p>}
    </fieldset>
  );
}
export function Timing({ timing: t }: { timing: TimingPreview }) {
  const time = (seconds: number | null) => (seconds === null ? "—" : seconds / 60 + " min");
  return (
    <>
      <p>
        {t.minutes === null ? "Untimed" : t.minutes + " min"} · {t.source}
      </p>
      {t.conflict && <p role="alert">{t.conflict}</p>}
      {t.republish && <strong>Republish the sitting to apply these changes.</strong>}
      <table>
        <thead>
          <tr>
            <th>Learner</th>
            <th>Published</th>
            <th>Proposed</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {t.people.map((p, i) => (
            <tr key={i}>
              <th>{p.name}</th>
              <td>{time(p.original)}</td>
              <td>{time(p.effective)}</td>
              <td>{p.source}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
export function InstitutionForms({
  page,
  data: d,
  button,
  clear,
}: {
  page: string;
  data: InstitutionWorkspace;
  clear: () => void;
  button: RefObject<HTMLButtonElement>;
}) {
  const tasks: Record<string, string[]> = {
    Structure: ["create", "map", "place", "edit", "retire"],
    Enrollment: d.admin ? ["roster"] : [],
    Access: ["grant", "revoke"],
    Policies: ["timing", "policy"],
    Rollover: ["rollover"],
  };
  const choices = tasks[page] ?? [];
  const [op, choose] = useState(choices[0]);
  const [scope, setScope] = useState("");
  const [kind, type] = useState("school");
  const [account, inspect] = useState("");
  const [source, select] = useState("");
  const [search, filter] = useState("");
  const [role, setRole] = useState(d.admin ? "manager" : "advisor");
  const active = d.units.filter((u) => !u.retired);
  const names = new Map(
    [...d.sections, ...d.units, ...d.exams, ...d.people].map((u) => [u.id, u.name]),
  );
  const name = (id: string | null) =>
    id ? (names.get(id) ?? (id === "campus" ? "Campus" : id)) : "—";
  const units = active.map((u) => ({
    ...u,
    name: [u.name, u.parent && name(u.parent), u.period && name(u.period)]
      .filter(Boolean)
      .join(" · "),
  }));
  const list = (...kinds: string[]) => units.filter((u) => kinds.includes(u.kind));
  const schools = list("school"),
    periods = list("period"),
    programs = list("program"),
    courses = list("course"),
    cohorts = list("cohort");
  const selected = active.find((u) => u.id === scope);
  const people = d.people.map((p) => ({ id: p.id, name: p.name + " · " + (p.email || p.id) }));
  const sections = d.sections.map((s) => ({
    ...s,
    name: s.name + " · " + s.source + " · " + s.external,
  }));
  const linked = new Set([...cohorts.map((u) => u.id), ...d.classes.map((x) => x.section)]);
  const unlabeled = sections.filter((s) => !linked.has(s.id));
  const managed = cohorts.filter((c) =>
    d.sections.some((s) => s.id === c.id && s.source === "institution"),
  );
  const exams = d.exams.map((x) => ({
    ...x,
    name: x.name + " · " + name(x.course) + " · " + x.id,
  }));
  const scopeName = (id: string) =>
    units.find((u) => u.id === id)?.name ?? exams.find((e) => e.id === id)?.name ?? name(id);
  const current = d.grants.filter((g) => g.actor === account);
  const [asOf] = useState(() => Date.now());
  const valid = (g: (typeof current)[number]) =>
    !g.revoked && (!g.expires || Date.parse(g.expires) > asOf);
  const owner = (initial?: string | null) => (
    <Field
      name="owner"
      label="Owner"
      items={people}
      optional="Unassigned"
      initial={initial ?? ""}
    />
  );
  const preview = (
    <button ref={button} type="submit" class="primary-action">
      {op === "timing" ? "Preview timing" : "Preview changes"}
    </button>
  );
  const selector = (label: string, items: CampusName[]) => (
    <Field label={label} items={items} name="scope" change={setScope} />
  );
  const peopleIn = (sections: string[]) =>
    new Set(d.members.filter((m) => sections.includes(m.section)).map((m) => m.learner));
  const group = (course: string) =>
    d.classes.filter((m) => m.course === course).map((m) => m.section);
  const query = (text: string) => text.toLowerCase().includes(search.toLowerCase());
  const searchField = (
    <label class="field">
      <span>Filter</span>
      <input type="search" value={search} onInput={(e) => filter(e.currentTarget.value)} />
    </label>
  );
  const grantScopes =
    role === "support"
      ? schools
      : ["manager", "lead", "advisor", "approver"].includes(role)
        ? list("school", "program", ...(role === "manager" ? [] : ["cohort"]))
        : [
            ...(role === "invigilator" ? [] : list("school", "program", "cohort", "course")),
            ...exams.filter((e) => e.course),
          ];
  return (
    <>
      <div class="campus-title">
        <h2>{page}</h2>
        {choices.length > 1 && (
          <div class="card-actions">
            {choices.map((k) => (
              <button
                type="button"
                class="secondary-action"
                key={k}
                aria-pressed={k === op}
                onClick={() => {
                  choose(k);
                  type("school");
                  setScope("");
                  select("");
                  clear();
                }}
              >
                {operations[k]}
              </button>
            ))}
          </div>
        )}
      </div>
      {page === "Access" && (
        <>
          <Field items={people} label="Staff account" name="actor" change={inspect} />
          {account && (
            <>
              <h3>Effective access</h3>
              {!current.length ? (
                <p>No grants</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Role</th>
                      <th>Scope</th>
                      <th>Granted by</th>
                      <th>Status or expiry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.map((g) => (
                      <tr key={g.id}>
                        <th>
                          {Object.hasOwn(institutionRoles, g.role)
                            ? institutionRoles[g.role as keyof typeof institutionRoles]
                            : g.role}
                        </th>
                        <td>
                          {scopeName(g.scope)}
                          {valid(g) &&
                            g.effects &&
                            (g.effects.length ? (
                              <details>
                                <summary>
                                  {g.effects.length} active{" "}
                                  {g.role === "invigilator"
                                    ? "room"
                                    : ["manager", "advisor", "lead", "approver"].includes(g.role)
                                      ? "cohort"
                                      : "exam"}
                                  {g.effects.length !== 1 && "s"}
                                </summary>
                                {g.effects.map((effect, i) => (
                                  <p key={i}>{effect}</p>
                                ))}
                              </details>
                            ) : (
                              <p>No active assignments</p>
                            ))}
                        </td>
                        <td>{name(g.issuer)}</td>
                        <td>
                          {g.revoked
                            ? "Revoked"
                            : !valid(g)
                              ? "Expired"
                              : d.units.find((u) => u.id === g.scope)?.retired
                                ? "Retired"
                                : g.expires
                                  ? date(g.expires)
                                  : "Ongoing"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </>
      )}
      <div key={op} class="campus-fields">
        {op && <input type="hidden" name="operation" value={op} />}
        {op === "create" && (
          <>
            <Field
              label="Unit type"
              name="kind"
              change={(k) => {
                type(k);
                select("");
              }}
              initial="school"
              items={[
                { id: "school", name: "School" },
                { id: "program", name: "Program" },
                { id: "period", name: "Academic period" },
                { id: "cohort", name: "Cohort" },
                { id: "course", name: "Course offering" },
              ]}
            />
            {kind === "cohort" && (
              <Field
                name="section"
                label="Cohort source"
                items={sections.filter((s) => !d.units.some((u) => u.id === s.id))}
                optional="New managed cohort"
                change={select}
              />
            )}
            {(!source || kind !== "cohort") && (
              <label class="field">
                <span>Name</span>
                <input name="name" required maxLength={120} />
              </label>
            )}
            {(kind === "program" || kind === "course") && (
              <Field name="parent" label="School" items={schools} />
            )}
            {kind === "cohort" && <Field name="parent" label="Program" items={programs} />}
            {(kind === "cohort" || kind === "course") && (
              <Field name="period" label="Academic period" items={periods} />
            )}
            {owner()}
          </>
        )}
        {(op === "retire" || op === "edit") && (
          <>
            {selector("Unit", units)}
            {op === "edit" && selected && (
              <div class="campus-fields" key={scope}>
                <label class="field">
                  <span>Name</span>
                  <input required name="name" defaultValue={selected.name} />
                </label>
                {owner(selected.owner)}
              </div>
            )}
          </>
        )}
        {op === "map" && (
          <>
            {selector(
              "Course offering",
              courses.filter((u) => !d.exams.some((e) => e.course === u.id)),
            )}
            {selected && (
              <div key={scope} class="campus-fields">
                <Checks
                  name="cohorts"
                  initial={d.links.filter((l) => l.course === scope).map((l) => l.cohort)}
                  label="Cohorts"
                  items={cohorts.filter((u) => u.period === selected.period)}
                />
                <Checks
                  initial={group(scope)}
                  name="sections"
                  label="Course sections"
                  items={sections}
                />
              </div>
            )}
          </>
        )}
        {op === "place" && (
          <>
            {selector(
              "Course offering",
              courses.filter((u) => d.links.some((l) => l.course === u.id)),
            )}
            <Field name="assignment" label="Unmapped exam" items={exams.filter((e) => !e.course)} />
            <label class="field">
              <span>Expected assessment date</span>
              <input type="date" name="expected" required />
            </label>
          </>
        )}
        {op === "roster" && (
          <>
            {selector("Managed cohort", managed)}
            <Field
              label="Enrollment source"
              name="source"
              optional="Select existing students"
              items={sections.filter((s) => s.id !== scope)}
              change={select}
            />
            {!source && <Checks name="people" label="Students" items={people} />}
            <Field
              label="Transfer from"
              name="from"
              items={managed.filter((u) => u.id !== scope)}
              optional="Keep other memberships"
            />
            <Field
              name="mode"
              initial="add"
              label="Reconciliation"
              items={[
                { id: "add", name: "Add selected students" },
                { id: "replace", name: "Replace membership with selection" },
              ]}
            />
          </>
        )}
        {op === "grant" && (
          <>
            <Field
              name="role"
              initial={role}
              label="Role"
              items={Object.entries(institutionRoles)
                .filter(([id]) => d.admin || ["lead", "advisor"].includes(id))
                .map(([id, name]) => ({ name, id }))}
              change={setRole}
            />
            <Field key={role} name="scope" label="Scope" items={grantScopes} />
            <label class="field">
              <span>Expires · local time</span>
              <input required={role === "invigilator"} name="expires" type="datetime-local" />
            </label>
          </>
        )}
        {op === "revoke" && (
          <Field
            name="grant"
            label="Active grant"
            items={current
              .filter(valid)
              .map((g) => ({ id: g.id, name: g.role + " · " + scopeName(g.scope) }))}
          />
        )}
        {op === "policy" && (
          <>
            {selector("Applies to", [{ id: "campus", name: "Campus" }, ...units])}
            {scope && (
              <div key={scope} class="campus-fields">
                <label class="field">
                  <span>Default minutes</span>
                  <input
                    type="number"
                    name="minutes"
                    min="1"
                    max="1440"
                    placeholder="Inherit"
                    defaultValue={d.policies.find((p) => p.scope === scope)?.minutes ?? ""}
                  />
                </label>
                <Field
                  label="Device check"
                  name="readiness"
                  optional="Inherit"
                  initial={
                    ["optional", "required"][
                      d.policies.find((p) => p.scope === scope)?.readiness ?? -1
                    ]
                  }
                  items={[
                    { id: "required", name: "Required" },
                    { id: "optional", name: "Optional" },
                  ]}
                />
              </div>
            )}
          </>
        )}
        {op === "timing" && (
          <Field label="Exam" name="assignment" items={exams.filter((e) => e.course)} />
        )}
        {op === "rollover" && (
          <>
            {selector("From period", periods)}
            <Field name="period" label="To period" items={periods.filter((p) => p.id !== scope)} />
            {scope && (
              <Checks
                name="units"
                label="Copy structure and defaults"
                items={units.filter((u) => u.period === scope)}
              />
            )}
          </>
        )}
        {op && preview}
      </div>
      {page === "Structure" && (
        <>
          {units.length > 0 && (
            <>
              <h3>Academic units</h3>
              {searchField}
              <table>
                <thead>
                  <tr>
                    <th>Unit</th>
                    <th>Type</th>
                    <th>Owner</th>
                    <th>Exams</th>
                  </tr>
                </thead>
                <tbody>
                  {units
                    .filter((u) => query(u.name))
                    .map((u) => (
                      <tr key={u.id}>
                        <th>{u.name}</th>
                        <td>{u.kind}</td>
                        <td>{name(u.owner)}</td>
                        <td>
                          {exams
                            .filter((e) => e.course === u.id)
                            .map((e) => e.name.split(" · ")[0])
                            .join(", ") || "—"}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )}
          <details>
            <summary>Unmapped sections ({unlabeled.length})</summary>
            {unlabeled.map((s) => (
              <p key={s.id}>{s.name}</p>
            ))}
          </details>
        </>
      )}
      {page === "Enrollment" && (
        <>
          <h3>{peopleIn(cohorts.map((u) => u.id)).size} distinct students</h3>
          {searchField}
          {[...cohorts, ...courses].map((u) => {
            const ids = peopleIn(u.kind === "course" ? group(u.id) : [u.id]);
            return (
              <details key={u.id}>
                <summary>
                  {u.name} · {ids.size} students
                </summary>
                {d.people
                  .filter((p) => ids.has(p.id) && query(p.name))
                  .map((p) => (
                    <p key={p.id}>
                      {p.name} · {p.email || p.id}
                    </p>
                  ))}
              </details>
            );
          })}
          <h3>Section sources</h3>
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th>Managed by</th>
                <th>External ID</th>
                <th>Last update</th>
              </tr>
            </thead>
            <tbody>
              {d.sections
                .filter((s) => query(s.name))
                .map((s) => (
                  <tr key={s.id}>
                    <th>{s.name}</th>
                    <td>
                      {s.source}
                      <br />
                      {s.source === "institution" ? "Local roster" : "Source-managed roster"}
                    </td>
                    <td>{s.external}</td>
                    <td>{date(s.synced)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}
      {page === "Activity" && (
        <>
          {searchField}
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Staff</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {d.history
                .filter((h) => query(h.summary + " " + name(h.actor)))
                .map((h, n) => (
                  <tr key={n}>
                    <td>{date(h.at)}</td>
                    <td>{name(h.actor)}</td>
                    <td>{h.summary}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
