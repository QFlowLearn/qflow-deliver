import type { InstructorPublishedAssessmentVersionListItem as Version } from "@harbor/attempt-protocol";
import { useState } from "preact/hooks";

export function PackagePicker({
  versions,
  selected,
  loading,
  choose,
}: {
  versions: readonly Version[];
  selected: string;
  loading: boolean;
  choose: (id: string) => void;
}) {
  const [query, search] = useState("");
  const selectedVersion = versions.find((v) => v.assessmentVersionId === selected);
  const preview = new URLSearchParams({
    mode: "preview",
    assessmentVersionId: selected,
    previewActorId: "qflow_preview",
    previewActorDisplayName: "QFlow Preview",
  });
  const names = versions.map((v) => ({
    v,
    name:
      v.assessmentTitle +
      " · v" +
      v.versionNumber +
      " · " +
      new Date(v.createdAt).toLocaleString() +
      " · " +
      v.assessmentSlug,
  }));
  const counts = new Map<string, number>();
  for (const { name } of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const matches = names.filter(
    ({ v, name }) =>
      v.assessmentVersionId === selected ||
      (name + " " + v.assessmentVersionId).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div class="field field--span-two">
      <label for="package-select">Assessment package</label>
      {versions.length > 8 && (
        <input
          type="search"
          aria-label="Find a published assessment"
          placeholder="Search by title, date or reference"
          value={query}
          onInput={(e) => search(e.currentTarget.value)}
        />
      )}
      <select
        id="package-select"
        value={selected}
        data-testid="assessment-package-select"
        disabled={loading}
        onChange={(e) => {
          choose(e.currentTarget.value);
          search("");
        }}
      >
        <option value="">{loading ? "Loading packages" : "Choose a published assessment"}</option>
        {matches.map(({ v, name }) => (
          <option key={v.assessmentVersionId} value={v.assessmentVersionId}>
            {name}
            {counts.get(name)! > 1 ? " · " + v.assessmentVersionId : ""}
          </option>
        ))}
      </select>
      {selectedVersion && (
        <a target="_blank" rel="noopener" href={"/session?" + preview.toString()}>
          Preview {selectedVersion.assessmentTitle} · v{selectedVersion.versionNumber} ↗
        </a>
      )}
    </div>
  );
}
