import { useEffect, useState } from "preact/hooks";
import { loadInstructorLearners } from "@/lib/runtime-session";

type Learner = Awaited<ReturnType<typeof loadInstructorLearners>>["learners"][number];
export function LearnerPicker({
  selected,
  change,
}: {
  selected: string[];
  change: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Learner[] | null>(null);
  const [names, setNames] = useState(new Map<string, string>());
  const [error, setError] = useState("");
  function remember(rows: Learner[]) {
    setNames((old) => {
      const map = new Map(old);
      for (const row of rows) map.set(row.id, row.displayName);
      return map;
    });
  }
  const [initial] = useState(selected);
  useEffect(() => {
    if (initial.length)
      void loadInstructorLearners({ learnerIds: initial.slice(0, 40) })
        .then(({ learners }) => remember(learners))
        .catch(() => setError("Could not load names. Check the selected IDs."));
  }, [initial]);
  async function search() {
    setBusy(true);
    setError("");
    setResults(null);
    try {
      const { learners } = await loadInstructorLearners({ search: query });
      remember(learners);
      setResults(learners);
    } catch {
      setError("Learner search unavailable. Try again or paste IDs.");
    } finally {
      setBusy(false);
    }
  }
  const ids = new Set(selected);
  return (
    <>
      <label class="field">
        <span>Find learners</span>
        <input
          type="search"
          value={query}
          disabled={busy}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setResults(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search().catch(() => setError("Search failed"));
            }
          }}
        />
      </label>
      <button
        type="button"
        class="secondary-action"
        disabled={busy}
        onClick={() => void search().catch(() => setError("Search failed"))}
      >
        {busy ? "Searching…" : "Search learners"}
      </button>
      {error && <p role="alert">{error}</p>}
      {results?.length === 0 && <p role="status">No matching learners</p>}
      <div class="learner-options">
        {results?.map((row) => (
          <label key={row.id}>
            <input
              type="checkbox"
              checked={ids.has(row.id)}
              onChange={(e) => {
                if (e.currentTarget.checked) ids.add(row.id);
                else ids.delete(row.id);
                change([...ids]);
              }}
            />{" "}
            {row.displayName} · {row.email || row.id}
          </label>
        ))}
      </div>
      <details>
        <summary>{ids.size} selected</summary>
        <div class="learner-options">
          {[...ids].map((id) => (
            <button
              type="button"
              class="secondary-action"
              key={id}
              onClick={() => change(selected.filter((x) => x !== id))}
            >
              Remove {names.get(id) ?? id}
            </button>
          ))}
        </div>
      </details>
    </>
  );
}
