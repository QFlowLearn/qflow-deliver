import { durationSeconds } from "@/lib/duration-entry";
export function DurationInput(props: {
  label: string;
  value: string;
  onInput: (value: string) => void;
  testId?: string;
}) {
  const invalid = Number.isNaN(durationSeconds(props.value));
  return (
    <label class="field">
      <span>{props.label} (minutes)</span>
      <input
        value={props.value}
        data-testid={props.testId}
        placeholder="30 or 30:15"
        aria-invalid={invalid}
        onInput={(e) => props.onInput(e.currentTarget.value)}
      />
      {invalid && <span role="alert">Enter minutes or minutes:seconds, for example 2:30.</span>}
    </label>
  );
}
