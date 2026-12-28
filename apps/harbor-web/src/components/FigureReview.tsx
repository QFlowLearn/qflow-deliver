import { useEffect, useState } from "preact/hooks";
import { loadFigure } from "@/lib/runtime-session";
export function FigureReview({ assignment, id }: { assignment: string; id: string }) {
  const [data, set] = useState<Awaited<ReturnType<typeof loadFigure>>>();
  const [index, select] = useState(0);
  const [error, fail] = useState("");
  useEffect(() => {
    let closed = false,
      url = "";
    loadFigure(assignment, id).then(
      (result) => {
        if (closed) {
          URL.revokeObjectURL(result.url);
          return;
        }
        url = result.url;
        set(result);
      },
      (e) => fail(String(e)),
    );
    return () => {
      closed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [assignment, id]);
  if (!data) return <p role="status">{error || "Loading figure…"}</p>;
  const answer = data.answers[index] ?? [];
  return (
    <details>
      <summary>Delivered figure · {data.answers.length} responses</summary>
      <figure>
        <div style={{ position: "relative" }}>
          <img src={data.url} alt={data.href} style={{ display: "block", width: "100%" }} />
          {!data.points && data.width > 0 && data.height > 0 && (
            <svg
              aria-hidden="true"
              viewBox={"0 0 " + data.width + " " + data.height}
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                pointerEvents: "none",
              }}
            >
              {answer.map((v, i) => {
                const [first, second] = v.split(" ");
                const region = data.choices.find((c) => c.id === (second ?? first));
                if (!region?.coords) return null;
                const [x, y, a, b] = region.coords.split(/[,\s]+/).map(Number);
                return (
                  <g
                    key={i}
                    stroke="#92400e"
                    stroke-width={Math.max(1, data.width / 400)}
                    fill="#fbbf2444"
                  >
                    {region.shape === "circle" ? (
                      <circle cx={x} cy={y} r={a} />
                    ) : region.shape === "rect" ? (
                      <rect x={x} y={y} width={a - x} height={b - y} />
                    ) : (
                      <polygon points={region.coords} />
                    )}
                    <text x={x} y={y} stroke="none" fill="currentColor" font-size={data.width / 40}>
                      {i + 1}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
          {data.points &&
            data.width > 0 &&
            data.height > 0 &&
            answer.map((v, i) => {
              const [x, y] = v.split(" ").map(Number);
              return (
                <span
                  key={i}
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: (x / data.width) * 100 + "%",
                    top: (y / data.height) * 100 + "%",
                    transform: "translate(-50%,-50%)",
                    width: 14,
                    height: 14,
                    borderRadius: "50%",
                    background: "#fbbf24",
                    border: "2px solid black",
                  }}
                />
              );
            })}
        </div>
        <figcaption>
          {data.href} · {data.version}
        </figcaption>
      </figure>
      {!!data.answers.length && (
        <label>
          Response{" "}
          <select value={index} onChange={(e) => select(Number(e.currentTarget.value))}>
            {data.answers.map((_, n) => (
              <option key={n} value={n}>
                {n + 1}
              </option>
            ))}
          </select>{" "}
          {answer
            .map((v, i) => {
              if (data.points) return v;
              const [first, second] = v.split(" ");
              const label = data.choices.find((c) => c.id === first)?.label || first;
              return i + 1 + ". " + label + (second ? " → " + second : "");
            })
            .join(" · ")}
        </label>
      )}
    </details>
  );
}
