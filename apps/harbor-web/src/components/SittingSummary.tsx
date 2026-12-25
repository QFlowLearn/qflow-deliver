import type { StudentSitting } from "@harbor/attempt-protocol";

export function duration(seconds: number | null) {
  if (seconds === null) return "Unlimited";
  return [Math.floor(seconds / 60) + " min", seconds % 60 ? (seconds % 60) + " sec" : ""]
    .join(" ")
    .trim();
}
export function SittingSummary({ seat }: { seat: StudentSitting }) {
  const date = (iso: string) =>
    new Date(iso).toLocaleString(undefined, {
      timeZone: seat.zone,
      dateStyle: "medium",
      timeStyle: "medium",
    });
  return (
    <div class="sitting-summary">
      <strong>
        {seat.name} · {seat.mode === "remote" ? "Remote" : "On site"}
      </strong>
      <p>{seat.instructions}</p>
      {seat.viaLms && <p>Start from the original exam link in your LMS.</p>}
      <p>
        Enter {date(seat.opens)} – {date(seat.lastStart)} ({seat.zone})
      </p>
      <p>
        {duration(seat.seconds)} · {seat.software}
        {seat.close && " · Room closes " + date(seat.close)}
      </p>
    </div>
  );
}
