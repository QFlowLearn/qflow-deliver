import { render } from "preact";
import { totals, type Watch } from "@harbor/attempt-protocol";

export function administrationRecord(data: Watch, title: string) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.opener = null;
  win.document.documentElement.lang = "en";
  win.document.title = "Administration record · " + title;
  const count = totals(data.rows);
  const names = new Map(data.rows.map((r) => [r.id, r.name]));
  // Never copy narrative notes, reasons, resolutions or announcement bodies.
  render(
    <main>
      <style>{`body{font:15px/1.5 system-ui;color:#122942;margin:4vw}table{width:100%;border-collapse:collapse;font-size:13px;text-align:left}th,td{border-bottom:1px solid #bbc4ca;padding:6px;overflow-wrap:anywhere}tr{break-inside:avoid}caption{font-size:18px;font-weight:650;text-align:left;margin-top:2rem}button{padding:8px 14px} @media print{button{display:none} body{margin:0} table{font-size:9pt} thead{display:table-header-group} @page{size:landscape;margin:14mm}}`}</style>
      <button type="button" onClick={() => win.print()}>
        Print record
      </button>
      <h1>{title} · Administration record</h1>
      <p>
        {data.refreshed} · {data.restricted ? "Assigned sittings" : "All sittings"}
      </p>
      <p>
        {data.rows.length} scheduled · {count.active} active · {count.submitted} submitted ·{" "}
        {count.waiting} not started · {count.unknown} unconfirmed ·{" "}
        {data.rows.filter((r) => r.submitting).length} pending submissions ·{" "}
        {data.rows.filter((r) => r.mark === "Late").length} late ·{" "}
        {data.rows.filter((r) => r.mark === "Absent").length} absent ·{" "}
        {data.incidents.filter((i) => !i.resolved).length} open incidents
      </p>
      <table>
        <caption>Attendance and submission reconciliation</caption>
        <thead>
          <tr>
            {[
              "Student",
              "Sitting",
              "Attendance",
              "Start (UTC)",
              "Submission",
              "Receipt",
              "Reference",
              "Last save (UTC)",
              "Save receipt",
              "Last reported pending",
              "Review",
            ].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                {r.name}
                <br />
                {r.id}
              </th>
              <td>{r.room}</td>
              <td>{r.mark ?? (r.attempt ? "Present" : "Unmarked")}</td>
              <td>{r.started ?? "—"}</td>
              <td>{r.submitting ? "Pending" : r.attendance}</td>
              <td>{r.live?.receipt ?? "—"}</td>
              <td>{r.attempt?.slice(-8) ?? "—"}</td>
              <td>{r.live?.saved ?? "—"}</td>
              <td>{r.live?.lastSaveReceiptId ?? "—"}</td>
              <td>{r.pending ?? "Unknown"}</td>
              <td>
                {r.flags.join(" · ")}
                {r.proctor && (
                  <div>
                    {r.proctor.state} {r.proctor.incident} {r.proctor.disposition}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <caption>Incident register</caption>
        <thead>
          <tr>
            <th>Scope</th>
            <th>Category</th>
            <th>Opened (UTC)</th>
            <th>Reporter</th>
            <th>Owner</th>
            <th>Acknowledged</th>
            <th>Resolved</th>
          </tr>
        </thead>
        <tbody>
          {data.incidents.map((i) => (
            <tr key={i.id}>
              <th scope="row">{i.learner_id ? names.get(i.learner_id) : i.room}</th>
              <td>{i.category}</td>
              <td>{i.opened}</td>
              <td>{i.reporter}</td>
              <td>{i.owner ?? "Unassigned"}</td>
              <td>{i.acknowledged ?? "—"}</td>
              <td>{i.resolved ?? "Open"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <caption>Interventions</caption>
        <thead>
          <tr>
            <th>Student</th>
            <th>Action</th>
            <th>Staff</th>
            <th>Time (UTC)</th>
            <th>Previous deadline</th>
            <th>New deadline</th>
            <th>Outcome</th>
          </tr>
        </thead>
        <tbody>
          {data.history.map((h) => (
            <tr key={h.learner_id + h.at}>
              <th scope="row">{names.get(h.learner_id)}</th>
              <td>{h.action}</td>
              <td>{h.actor}</td>
              <td>{h.at}</td>
              <td>{h.previous ?? "—"}</td>
              <td>{h.deadline ?? "—"}</td>
              <td>{h.outcome}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>,
    win.document.body,
  );
  return true;
}
