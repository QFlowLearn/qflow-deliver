export const examPages = new Set([
  "/assessments",
  "/assignments",
  "/analytics",
  "/roster",
  "/manual-scoring",
]);

export function examHref(current: string, path: string, assignment?: string) {
  const url = new URL(current);
  if (url.pathname !== path || (assignment && assignment !== url.searchParams.get("exam"))) {
    if (url.hash.startsWith("#exam-")) url.hash = "";
  }
  url.pathname = path;
  if (!examPages.has(path)) url.searchParams.delete("exam");
  else if (assignment) url.searchParams.set("exam", assignment);
  if (path !== "/assessments" && path !== "/assignments")
    url.searchParams.delete("assessmentVersionId");
  return url.pathname + url.search + url.hash;
}
