import {
  institutionRoles,
  type InstitutionWorkspace,
  type UnitKind,
  type InstitutionRole,
} from "@harbor/attempt-protocol";
import { liveGrant, reject } from "./catalog";
import type { StaffPrincipal } from "../staff/authorization";

export async function plan(
  db: D1Database,
  principal: StaffPrincipal,
  data: InstitutionWorkspace,
  b: Record<string, unknown>,
) {
  const tenant = principal.tenantId,
    actor = principal.learnerId;
  const get = (k: string) => (typeof b[k] === "string" ? b[k].trim() : "");
  const many = (k: string) => [
    ...new Set(Array.isArray(b[k]) ? b[k].map(String) : get(k) ? [get(k)] : []),
  ];
  const operation = get("operation"),
    scope = get("scope"),
    name = get("name"),
    owner = get("owner") || null;
  const active = data.units.filter((u) => !u.retired);
  const unit = (id: string, kind?: UnitKind) =>
    active.find((u) => u.id === id && (!kind || u.kind === kind)) ??
    reject("Select an active " + (kind ?? "unit") + ".");
  const section = (id: string) =>
    data.sections.find((s) => s.id === id) ?? reject("Select a section in your institution.");
  const exam = (id: string) =>
    data.exams.find((e) => e.id === id) ?? reject("Select a delivery assignment.");
  const person = (id: string) =>
    data.people.find((p) => p.id === id) ?? reject("Choose an existing account in your scope.");
  const ensureName = () => {
    if (!name || name.length > 120) reject("Enter a name of 1–120 characters.");
  };
  const errors: string[] = [],
    warnings: string[] = [],
    changes: string[] = [];
  const writes: D1PreparedStatement[] = [];
  const at = new Date().toISOString();
  function add(sql: string, ...values: (string | number | null)[]) {
    writes.push(db.prepare(sql).bind(...values));
  }
  const members = (id: string) =>
    new Set(data.members.filter((m) => m.section === id).map((m) => m.learner));
  const label = (id: string) =>
    data.units.find((u) => u.id === id)?.name ?? data.exams.find((e) => e.id === id)?.name ?? id;
  function create(
    kind: UnitKind,
    id: string,
    title: string,
    parent: string | null,
    period: string | null,
    manager: string | null,
  ) {
    if (
      active.some(
        (u) =>
          u.kind === kind &&
          u.parent === parent &&
          u.period === period &&
          u.name.toLowerCase() === title.toLowerCase(),
      )
    )
      errors.push("Duplicate " + kind + " in this school or period: " + title);
    add(
      "INSERT INTO institution_units(id,tenant,kind,name,parent,period,owner) VALUES (?,?,?,?,?,?,?)",
      id,
      tenant,
      kind,
      title,
      parent,
      period,
      manager,
    );
  }
  function local(id: string, title: string) {
    add(
      "INSERT INTO sections(id,tenant_id,source_kind,source_id,title,created_at,updated_at) VALUES (?,?,'institution',?,?,?,?)",
      id,
      tenant,
      id,
      title,
      at,
      at,
    );
  }
  if (!data.admin && !["grant", "revoke"].includes(operation))
    reject("Campus administrator required.", 403);
  if (owner) person(owner);
  let summary = "";
  switch (operation) {
    case "create": {
      const kind = get("kind") as UnitKind;
      if (!["school", "period", "program", "course", "cohort"].includes(kind))
        reject("Choose a unit type.");
      const linked = kind === "cohort" && get("section") ? section(get("section")) : null;
      if (!linked) ensureName();
      const title = linked?.name ?? name;
      const parent =
        kind === "cohort"
          ? unit(get("parent"), "program").id
          : ["program", "course"].includes(kind)
            ? unit(get("parent"), "school").id
            : null;
      const period = ["cohort", "course"].includes(kind) ? unit(get("period"), "period").id : null;
      const id = linked?.id ?? crypto.randomUUID();
      if (linked && (id === "campus" || data.exams.some((e) => e.id === id)))
        reject("This identifier conflicts with an existing scope.");
      if (linked && data.units.some((u) => u.id === id))
        errors.push("This section already represents a cohort.");
      if (kind === "cohort" && !linked) local(id, title);
      create(kind, id, title, parent, period, owner);
      summary = "Add " + kind + " · " + title;
      if (parent) changes.push(label(parent) + (period ? " · " + label(period) : ""));
      if (owner) changes.push("Owner · " + person(owner).name);
      if (linked)
        changes.push(members(id).size + " students · " + linked.source + " · " + linked.external);
      break;
    }
    case "edit": {
      const u = unit(scope);
      ensureName();
      summary = u.name + " → " + name;
      if (owner !== u.owner) changes.push("Owner · " + (owner ? person(owner).name : "Unassigned"));
      if (
        active.some(
          (x) =>
            x.id !== scope &&
            x.kind === u.kind &&
            x.period === u.period &&
            x.parent === u.parent &&
            x.name.toLowerCase() === name.toLowerCase(),
        )
      )
        errors.push("Name already in use.");
      add(
        "UPDATE institution_units SET name=?,owner=? WHERE id=? AND tenant=?",
        name,
        owner,
        scope,
        tenant,
      );
      if (u.kind === "cohort")
        add(
          "UPDATE sections SET title=?,updated_at=? WHERE id=? AND source_kind='institution'",
          name,
          at,
          scope,
        );
      break;
    }
    case "retire": {
      const u = unit(scope);
      summary = "Retire " + u.name;
      if (active.some((x) => x.parent === scope || x.period === scope))
        errors.push("Retire active children first.");
      if (data.links.some((m) => m.cohort === scope && active.some((x) => x.id === m.course)))
        errors.push("Retire the linked courses first.");
      const affected = new Set([
        scope,
        ...data.exams.filter((e) => e.course === scope).map((e) => e.id),
      ]);
      for (const g of data.grants.filter((g) => affected.has(g.scope) && liveGrant(g)))
        warnings.push("Access ends · " + person(g.actor).name + " · " + g.role);
      add("UPDATE institution_units SET retired=? WHERE id=? AND tenant=?", at, scope, tenant);
      break;
    }
    case "map": {
      const course = unit(scope, "course"),
        cohorts = many("cohorts"),
        sections = many("sections");
      if (!cohorts.length || !sections.length)
        reject("Select at least one cohort and course section.");
      if (data.exams.some((e) => e.course === scope))
        reject("Mappings with linked exams are fixed. Use a new offering.");
      for (const old of data.links.filter((m) => m.course === scope && !cohorts.includes(m.cohort)))
        warnings.push("Remove cohort · " + label(old.cohort));
      for (const old of data.classes.filter(
        (m) => m.course === scope && !sections.includes(m.section),
      ))
        warnings.push("Unlink section · " + section(old.section).name);
      const students = new Set<string>(),
        enrolled = new Set<string>();
      for (const id of cohorts) {
        const group = unit(id, "cohort");
        if (group.period !== course.period) errors.push(group.name + " belongs to another period.");
        for (const member of members(id)) students.add(member);
        changes.push(group.name + " · " + members(id).size + " students");
      }
      for (const id of sections) {
        const s = section(id);
        for (const member of members(id)) enrolled.add(member);
        changes.push(s.name + " · " + s.source + " · " + s.external);
      }
      for (const id of enrolled)
        if (!students.has(id))
          errors.push("Outside selected cohorts · " + person(id).name + " · " + id);
      summary =
        course.name + " · " + students.size + " distinct students · " + enrolled.size + " enrolled";
      add("DELETE FROM institution_courses WHERE course=?", scope);
      add("DELETE FROM institution_sections WHERE course=?", scope);
      for (const id of cohorts) add("INSERT INTO institution_courses VALUES (?,?)", scope, id);
      for (const id of sections) add("INSERT INTO institution_sections VALUES (?,?)", scope, id);
      break;
    }
    case "place": {
      const course = unit(scope, "course"),
        e = exam(get("assignment")),
        due = get("expected");
      if (e.id === "campus" || data.units.some((u) => u.id === e.id))
        reject("This identifier conflicts with an existing scope.");
      if (e.course) reject("Assignment already placed.");
      if (
        !/^\d{4}-\d\d-\d\d$/.test(due) ||
        !Number.isFinite(Date.parse(due)) ||
        new Date(due).toISOString().slice(0, 10) !== due
      )
        reject("Choose a valid expected date.");
      const links = data.links.filter((m) => m.course === scope);
      if (!links.length) reject("Map course sections first.");
      const enrolled = new Set(
        data.classes.filter((m) => m.course === scope).flatMap((m) => [...members(m.section)]),
      );
      const covered = new Set(links.flatMap((m) => [...members(m.cohort)]));
      const { readTargetedLearners } = await import("../routes/instructor/services/roster-data");
      const targets = await readTargetedLearners(db, e.id);
      for (const t of targets)
        if (!enrolled.has(t.learner_id) || !covered.has(t.learner_id))
          errors.push(
            "Unmapped assignment participant · " +
              (data.people.find((p) => p.id === t.learner_id)?.name ?? "Unknown"),
          );
      summary = e.name + " → " + course.name + " · " + due;
      changes.push(
        targets.length + " targeted learners",
        ...links.map((m) => "Advising and reporting · " + label(m.cohort)),
      );
      if (e.published) warnings.push("Published timing stays in force until republication.");
      add("INSERT INTO institution_exams VALUES (?,?,?)", e.id, scope, due);
      break;
    }
    case "grant": {
      const role = get("role") as InstitutionRole,
        target = person(get("actor")),
        expires = get("expires");
      if (!Object.hasOwn(institutionRoles, role) || target.id === actor)
        reject("Choose a different staff member and a role.", target.id === actor ? 403 : 400);
      const u = active.find((x) => x.id === scope);
      if (role === "support" && u?.kind !== "school") reject("Choose a school for support access.");
      const program = u && ["school", "program", "cohort"].includes(u.kind);
      const delegated = ["advisor", "lead", "approver", "manager"].includes(role);
      if (!data.admin && (!["advisor", "lead"].includes(role) || !program))
        reject("Managers can only delegate advising in their unit.", 403);
      if ((delegated && !program) || (role === "manager" && u?.kind === "cohort"))
        reject("Select a school or program, or a cohort for advising and reports.");
      if (!u) {
        const e = exam(scope);
        if (!e.course) reject("Place this assignment first.");
        unit(e.course, "course");
      }
      if (u && u.kind === "period") reject("Choose an academic unit.");
      if (role === "invigilator" && (u || !expires))
        reject(
          "Proctors require a placed assignment and expiration. Assign their room in Scheduling.",
        );
      if (expires && !(Date.parse(expires) > Date.now()))
        reject("Expiration must be in the future.");
      const until = expires ? new Date(expires).toISOString() : null;
      if (!data.admin) {
        const own = data.grants.filter(
          (g) => g.actor === actor && g.role === "manager" && liveGrant(g),
        );
        const parent = u?.kind === "cohort" ? unit(u.parent ?? "") : u;
        if (
          !own.some(
            (g) =>
              (g.scope === scope || g.scope === parent?.id || g.scope === parent?.parent) &&
              (!g.expires || (until && until <= g.expires)),
          )
        )
          reject("Grant exceeds your authority or expiration.", 403);
      }
      if (
        data.grants.some(
          (g) => g.actor === target.id && g.role === role && g.scope === scope && liveGrant(g),
        )
      )
        errors.push("An active grant already exists.");
      summary = institutionRoles[role] + " · " + target.name + " · " + label(scope);
      changes.push("Expires · " + (until ?? "No expiration"));
      const targets =
        role === "support"
          ? { results: [{ id: scope }] }
          : delegated
            ? await db
                .prepare(
                  "SELECT cohort id FROM institution_scope WHERE tenant=?1 AND ?2 IN (school,program,cohort)",
                )
                .bind(tenant, scope)
                .all<{ id: string }>()
            : await db
                .prepare(
                  "SELECT assignment id FROM institution_exam_scopes WHERE tenant=? AND scope=?",
                )
                .bind(tenant, scope)
                .all<{ id: string }>();
      for (const row of targets.results)
        changes.push(
          (role === "support" ? "Diagnostic access · " : delegated ? "Cohort · " : "Exam · ") +
            label(row.id) +
            " · " +
            row.id,
        );
      if (!targets.results.length)
        warnings.push(
          delegated
            ? "No active cohorts in this scope."
            : "No whole exams in scope. Joint exams require explicit access.",
        );
      if (role === "invigilator") warnings.push("No seats until named in a published room.");
      add(
        role === "support"
          ? "INSERT INTO support_grants VALUES (?,?,?,?,?,?,NULL,?,?)"
          : "INSERT INTO institution_grants VALUES (?,?,?,?,?,?,NULL,?,?)",
        crypto.randomUUID(),
        tenant,
        target.id,
        scope,
        role,
        until,
        at,
        actor,
      );
      break;
    }
    case "revoke": {
      const grant = data.grants.find((g) => g.id === get("grant") && liveGrant(g));
      if (!grant || grant.actor === actor || (!data.admin && grant.issuer !== actor))
        reject("Grant unavailable.", 403);
      summary =
        "Revoke " + grant.role + " · " + person(grant.actor).name + " · " + label(grant.scope);
      if (grant.issuer === "Existing advising")
        add("DELETE FROM advising_staff WHERE actor=? AND program=?", grant.actor, grant.scope);
      else if (grant.issuer === "Existing staff access")
        add(
          "UPDATE staff_grants SET revoked_at=? WHERE tenant_id=? AND id=?",
          at,
          tenant,
          grant.id,
        );
      else
        add(
          grant.role === "support"
            ? "UPDATE support_grants SET revoked=? WHERE tenant=? AND id=?"
            : "UPDATE institution_grants SET revoked=? WHERE tenant=? AND id=?",
          at,
          tenant,
          grant.id,
        );
      changes.push(
        ...data.grants
          .filter((g) => g.actor === grant.actor && g.id !== grant.id && liveGrant(g))
          .map((g) => "Retained · " + g.role + " · " + label(g.scope)),
      );
      break;
    }
    case "policy": {
      if (scope !== "campus") unit(scope);
      const minutes = get("minutes") ? Number(get("minutes")) : null;
      if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440))
        reject("Enter 1–1440 minutes.");
      if (!["", "required", "optional"].includes(get("readiness")))
        reject("Choose a readiness policy.");
      const readiness =
        get("readiness") === "required" ? 1 : get("readiness") === "optional" ? 0 : null;
      if (
        scope !== "campus" &&
        readiness === 0 &&
        data.policies.some((p) => p.scope === "campus" && p.readiness)
      )
        errors.push("Campus requires readiness.");
      summary =
        label(scope) +
        " · " +
        (minutes ? minutes + " minutes" : "Inherit timing") +
        " · " +
        (readiness === null
          ? "Inherit readiness"
          : readiness
            ? "Readiness required"
            : "Readiness optional");
      add(
        "INSERT INTO institution_policies VALUES (?,?,?,?) ON CONFLICT(tenant,scope) DO UPDATE SET minutes=excluded.minutes,readiness=excluded.readiness",
        tenant,
        scope,
        minutes,
        readiness,
      );
      for (const e of data.exams.filter((e) => e.course && e.published)) {
        const o = active.find((u) => u.id === e.course);
        if (
          ["campus", o?.parent, o?.period, o?.id].includes(scope) ||
          data.links.some(
            (l) =>
              l.course === e.course &&
              [l.cohort, active.find((u) => u.id === l.cohort)?.parent].includes(scope),
          )
        )
          warnings.push(e.name + " · published settings preserved. Review before republishing.");
      }
      break;
    }
    case "roster": {
      const destination = section(scope);
      if (destination.source !== "institution" || !active.some((u) => u.id === scope))
        reject("Use the roster provider to edit externally managed sections.");
      const source = get("source"),
        from = get("from");
      if (!["", "add", "replace"].includes(get("mode"))) reject("Choose a reconciliation mode.");
      const current = members(scope);
      const incoming = source ? members(section(source).id) : new Set(many("people"));
      if (!source && !incoming.size) reject("Select people or a source section.");
      if (source === scope) reject("Choose a different source.");
      const remove = get("mode") === "replace" ? [...current].filter((x) => !incoming.has(x)) : [];
      const insert = [...incoming].filter((x) => !current.has(x));
      const transfer: string[] = [];
      if (from) {
        if (
          from === scope ||
          section(from).source !== "institution" ||
          !active.some((u) => u.id === from)
        )
          reject("Transfer from a different managed cohort.");
        const prior = members(from);
        for (const id of incoming) if (prior.has(id)) transfer.push(id);
        if (!transfer.length) errors.push("No matching students in the previous cohort.");
      }
      if (remove.length || transfer.length)
        warnings.push(
          "Advisors lose access through the former cohort. Inherited exam access requires all participants to remain in scope. Published seats stay unchanged.",
        );
      for (const id of incoming) person(id);
      for (const id of insert) changes.push("Add · " + person(id).name + " · " + id);
      for (const id of remove) warnings.push("Withdraw · " + person(id).name + " · " + id);
      for (const id of transfer)
        warnings.push("Transfer · " + person(id).name + " · " + label(from) + " → " + label(scope));
      for (const id of [scope, ...(from ? [from] : [])]) {
        const impacted = await db
          .prepare(
            "SELECT a.title FROM assignment_section_targets t JOIN assignments a ON a.id=t.assignment_id WHERE t.section_id=? AND a.status='active'",
          )
          .bind(id)
          .all<{ title: string }>();
        if (impacted.results.length && (remove.length || transfer.length || insert.length))
          errors.push(
            "Active exam targets this cohort. Use a separate course section first: " +
              impacted.results.map((e) => e.title).join(", "),
          );
      }
      summary =
        destination.name +
        " · " +
        incoming.size +
        " distinct students · " +
        insert.length +
        " new · " +
        remove.length +
        " withdrawn · " +
        transfer.length +
        " transferred";
      add(
        "INSERT INTO section_memberships SELECT lower(hex(randomblob(16))),?,value,'learner','active',?,? FROM json_each(?) WHERE true ON CONFLICT(section_id,learner_id) DO UPDATE SET status='active',updated_at=excluded.updated_at",
        scope,
        at,
        at,
        JSON.stringify(insert),
      );
      for (const [id, ids] of [
        [scope, remove],
        [from, transfer],
      ] as const)
        if (ids.length)
          add(
            "UPDATE section_memberships SET status='inactive',updated_at=? WHERE section_id=? AND learner_id IN (SELECT value FROM json_each(?))",
            at,
            id,
            JSON.stringify(ids),
          );
      for (const id of [scope, ...(from ? [from] : [])])
        add("UPDATE sections SET updated_at=? WHERE id=?", at, id);
      break;
    }
    case "rollover": {
      const old = unit(scope, "period"),
        next = unit(get("period"), "period");
      if (old.id === next.id) reject("Choose a new period.");
      const selection = many("units");
      const copy = active
        .filter((u) => u.period === scope && selection.includes(u.id))
        .sort((a, b) => Number(a.kind === "course") - Number(b.kind === "course"));
      if (!copy.length) reject("Select cohorts and courses to copy.");
      const historic = await db
        .prepare(
          "SELECT a.title,c.context FROM campus_courses c JOIN institution_exams e ON e.assignment=c.exam JOIN assignments a ON a.id=c.exam JOIN institution_units u ON e.course=u.id WHERE u.tenant=? AND e.course IN (SELECT value FROM json_each(?))",
        )
        .bind(tenant, JSON.stringify(copy.map((u) => u.id)))
        .all<{ title: string; context: string }>();
      for (const item of historic.results)
        warnings.push(
          item.title + " · " + item.context + " · create a new course link and empty grade column.",
        );
      const ids = new Map(copy.map((u) => [u.id, crypto.randomUUID()]));
      for (const u of copy) {
        const id = ids.get(u.id)!;
        if (!u.owner) errors.push("Assign an owner · " + u.name);
        create(u.kind, id, u.name, u.parent, next.id, u.owner);
        if (u.kind === "cohort") local(id, u.name);
        for (const link of data.links.filter((m) => m.course === u.id)) {
          const cohort = ids.get(link.cohort);
          if (!cohort) errors.push("Also select " + label(link.cohort) + " for " + u.name);
          else add("INSERT INTO institution_courses VALUES (?,?)", id, cohort);
        }
        add(
          "INSERT INTO institution_policies SELECT tenant,?,minutes,readiness FROM institution_policies WHERE scope=? AND tenant=?",
          id,
          u.id,
          tenant,
        );
        changes.push(u.name + " · " + label(u.parent ?? "") + " · " + u.kind);
        if (u.kind === "course") warnings.push(u.name + " needs next term’s section mapping.");
      }
      for (const g of data.grants.filter(
        (g) =>
          !g.revoked &&
          (ids.has(g.scope) || data.exams.some((e) => e.id === g.scope && ids.has(e.course ?? ""))),
      ))
        warnings.push(
          person(g.actor).name +
            " · " +
            g.role +
            " · " +
            (liveGrant(g) ? (g.expires ?? "no expiration") : "expired " + g.expires) +
            " · not copied",
        );
      summary =
        old.name + " → " + next.name + " · " + copy.length + " units, no enrollments or grants";
      break;
    }
    default:
      reject("Choose an administration action.");
  }
  const report = { summary, changes, warnings, errors };
  const token = Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify([actor, tenant, b, report])),
      ),
    ),
  ).join("-");
  return {
    report: { ...report, token },
    writes,
    history: db
      .prepare(
        "INSERT INTO institution_history(tenant,at,actor,operation,scope,summary,changes) VALUES (?,?,?,?,?,?,?)",
      )
      .bind(tenant, at, actor, operation, scope, summary, JSON.stringify(report)),
  };
}
