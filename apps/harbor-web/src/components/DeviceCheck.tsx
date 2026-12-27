import { useRef, useState } from "preact/hooks";
import {
  nextStep,
  checkAdvice,
  type StudentCheck,
  type CheckIssue,
} from "@harbor/attempt-protocol";
import { checkDevice, securePractice } from "@/lib/runtime-session";
import { secureDevice, soundSample, supportsMedia } from "@/lib/device-check";
import { useHarborRuntime } from "@/lib/harbor-runtime";
import "./readiness.css";

export function DeviceCheck({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const runtime = useHarborRuntime();
  const [info, setInfo] = useState<StudentCheck>();
  const [device, setDevice] = useState("");
  const [message, setMessage] = useState("");
  const [heard, setHeard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [tried, setTried] = useState<string[]>([]);
  const req = info?.requirements;
  const tasks =
    req?.inputs.filter((t) =>
      ["File selection", "Move and match", "Point selection"].includes(t),
    ) ?? [];
  async function checkCamera() {
    setBusy(true);
    try {
      if (
        !navigator.mediaDevices?.getDisplayMedia ||
        !/Chrome\/|Edg\//.test(navigator.userAgent) ||
        /Mobile|Android/.test(navigator.userAgent)
      )
        throw Error();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      stream.getTracks().forEach((track) => track.stop());
      mark("proctor");
    } catch {
      setBlocked(true);
      await run("fail", "proctor");
    } finally {
      setBusy(false);
    }
  }
  const mark = (task: string) => setTried((prev) => [...prev, task]);

  async function run(action: "inspect" | "start" | "help" | "fail", issue?: CheckIssue) {
    setBusy(true);
    setMessage("");
    try {
      if (action === "inspect") {
        setInfo(undefined);
        setHeard(false);
        setTried([]);
        setBlocked(false);
        let marker: string;
        try {
          marker = (await secureDevice(id)).device;
        } catch {
          marker = crypto.randomUUID();
          setDevice(marker);
          setBlocked(true);
          setInfo(await checkDevice(id, marker, "fail", "storage"));
          return;
        }
        setDevice(marker);
        const result = await checkDevice(id, marker);
        if (!supportsMedia(result.requirements)) {
          setBlocked(true);
          setInfo(await checkDevice(id, marker, "fail", "unsupported"));
          return;
        }
        setInfo(result);
      } else if (action === "start" && info) {
        if (req?.generated) {
          const config = await securePractice(id, device);
          window.location.assign(config.configDownloadUrl);
          setMessage("Open the downloaded practice configuration in Safe Exam Browser.");
          return;
        }
        await runtime.launchStudentAssignment(id, { device, configuration: info.configuration });
        if (runtime.errorMessage.value) {
          setInfo(await checkDevice(id, device));
          setMessage(runtime.errorMessage.value);
        }
      } else {
        if (action === "fail") setBlocked(true);
        setInfo(await checkDevice(id, device, action, issue));
      }
    } catch {
      setMessage(
        checkAdvice.connectivity + " If this continues, sign in again or contact exam staff.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        class="secondary-action"
        onClick={() => {
          dialog.current?.showModal();
          return void run("inspect");
        }}
      >
        Check this device
      </button>
      <dialog ref={dialog} class="readiness" aria-label="Device check">
        <h2>Device check</h2>
        <div role="status">
          {busy ? "Checking…" : message}
          {info && (
            <p>
              <strong>{info.status}</strong> · {nextStep(info)}{" "}
              {info.caseId
                ? "Help requested. Received · " + info.caseId
                : info.help && "Help requested."}
            </p>
          )}
        </div>
        {info && req && (
          <>
            <p>
              Setup {info.configuration}
              {info.checkedAt && " · Last check " + new Date(info.checkedAt).toLocaleString()}
            </p>
            {info.reference && (
              <p>
                Support reference <code>{info.reference}</code>
              </p>
            )}
            <ul>
              <li>Sign-in, connection and local answer storage</li>
              {req.secure && <li>Safe Exam Browser verification</li>}
              <li>{req.inputs.join(", ")}</li>
              {req.supports.map((s) => (
                <li key={s}>{s}</li>
              ))}
              {req.exhibit && <li>Sample exhibit in practice</li>}
              {req.video.length > 0 && <li>Video support · {req.video.join(", ")}</li>}
            </ul>
            {req.toolBlocker && <p role="alert">{req.toolBlocker}</p>}
            {req.proctor && (
              <section>
                <strong>Constructor Proctor</strong>
                <p>
                  {req.proctor.notice} {req.proctor.retention}
                </p>
                <p>
                  {req.proctor.support} · {req.proctor.alternative}
                </p>
                <p>
                  This check opens the camera and microphone briefly. No audio or video is sent.
                  Screen sharing permission is checked at provider sign-in.
                </p>
                <button type="button" disabled={busy || blocked} onClick={() => void checkCamera()}>
                  {tried.includes("proctor")
                    ? "Camera and microphone verified"
                    : "Test camera and microphone"}
                </button>
              </section>
            )}
            {req.audio.length > 0 && (
              <div>
                <p>Play the sample tone.</p>
                <audio
                  controls
                  aria-label="Sample tone"
                  src={soundSample()}
                  onEnded={() => setHeard(true)}
                  onError={() => {
                    if (!blocked) return void run("fail", "audio");
                  }}
                />
                <button type="button" disabled={busy} onClick={() => void run("fail", "audio")}>
                  I couldn't hear it
                </button>
              </div>
            )}
            {req.inputs.includes("File selection") && (
              <label>
                Try selecting a local file (no upload)
                <input
                  type="file"
                  onChange={(e) => {
                    if (e.currentTarget.files?.length) mark("File selection");
                  }}
                />
              </label>
            )}
            {tasks.includes("Point selection") && (
              <p>
                Select the target{" "}
                <button
                  aria-pressed={tried.includes("Point selection")}
                  type="button"
                  onClick={() => mark("Point selection")}
                >
                  ◎ {tried.includes("Point selection") ? "Selected" : "Target"}
                </button>
              </p>
            )}
            {tasks.includes("Move and match") && (
              <div class="check-actions">
                <span>Move the circle into the box.</span>
                {!tried.includes("Move and match") && (
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => e.dataTransfer?.setData("text/plain", "circle")}
                    onClick={() => mark("Move and match")}
                    aria-label="Move circle"
                  >
                    ●
                  </button>
                )}
                <span
                  class="sample-box"
                  role="status"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer?.getData("text/plain") === "circle") mark("Move and match");
                  }}
                >
                  {tried.includes("Move and match") ? "● Circle in box" : "Empty box"}
                </span>
              </div>
            )}
            {tasks.length > 0 && (
              <button type="button" disabled={busy} onClick={() => void run("fail", "input")}>
                I couldn't complete an input check
              </button>
            )}
            {req.exhibit && (
              <button type="button" disabled={busy} onClick={() => void run("fail", "exhibit")}>
                Report a missing practice exhibit
              </button>
            )}
            <p>
              Save an answer, review it and submit. Practice is optional and uses no graded
              attempts.
            </p>
            <div class="check-actions">
              <button
                type="button"
                class="primary-action"
                disabled={
                  busy ||
                  !!req.toolBlocker ||
                  blocked ||
                  (!!req.proctor && !tried.includes("proctor")) ||
                  tasks.some((t) => !tried.includes(t)) ||
                  (!!req.audio.length && !heard)
                }
                onClick={() => void run("start")}
              >
                {req.generated ? "Download practice configuration" : "Start practice"}
              </button>
              <button
                type="button"
                disabled={busy || info.issue === "access"}
                onClick={() => void run("fail", "access")}
              >
                Report a blocked access tool privately
              </button>
              <button type="button" disabled={busy || info.help} onClick={() => void run("help")}>
                Request help
              </button>
            </div>
          </>
        )}
        <div class="check-actions">
          <button type="button" disabled={busy} onClick={() => void run("inspect")}>
            Check again
          </button>
          <button type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </dialog>
    </>
  );
}
