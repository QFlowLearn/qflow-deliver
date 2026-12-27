import { defaultTools, type ExamTools, type Toolkit } from "@harbor/attempt-protocol";
import { LaunchRequestError } from "../launch/create-preview-attempt";
function invalid(message: string): never {
  throw new LaunchRequestError(400, message);
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid("Review exam tool settings.");
  return value as Record<string, unknown>;
}
function field(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    invalid("Provide a reference title, version and readable plain text (up to 8000 characters).");
  return value.trim();
}
function settings(raw: unknown) {
  const result: Partial<ExamTools> = {};
  for (const [key, value] of Object.entries(record(raw))) {
    switch (key) {
      case "flags":
      case "eliminate":
      case "highlight":
      case "scratch":
        if (typeof value !== "boolean") invalid("Choose on or off for " + key);
        result[key] = value;
        break;
      case "timer":
        if (value !== "visible" && value !== "optional")
          invalid("Choose a visible or optional timer.");
        result.timer = value;
        break;
      case "calculator":
        if (value !== "none" && value !== "basic")
          invalid(
            "Only the basic calculator is supported. Arrange an approved alternative for other modes.",
          );
        result.calculator = value;
        break;
      case "reference": {
        if (value === null) {
          result.reference = null;
          break;
        }
        const r = record(value);
        result.reference = {
          title: field(r.title, 100),
          version: field(r.version, 40),
          text: field(r.text, 8000),
        };
        if (/[\u202a-\u202e]|<\/?[a-z]+[ >]|https?:\/\//i.test(result.reference.text))
          invalid(
            "Use plain text in reading order without markup, external links or direction overrides.",
          );
        break;
      }
      default:
        invalid("Unknown exam tool " + key);
    }
  }
  return result;
}
export function readToolkit(raw: unknown): Toolkit | undefined {
  if (raw === undefined) return;
  const t = record(raw);
  if (!Array.isArray(t.sections) || JSON.stringify(t).length > 32000)
    invalid("Review sections and limit exam tools to 32000 characters.");
  const ids = new Set<string>();
  const sections = t.sections.map((entry) => {
    const { id, settings: values } = record(entry);
    if (typeof id !== "string" || !id.trim() || ids.has(id))
      invalid("Choose a unique section for each tool override.");
    ids.add(id);
    return { id, settings: settings(values) };
  });
  return { exam: { ...defaultTools, ...settings(t.exam) }, sections };
}
