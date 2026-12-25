import { SignJWT, jwtVerify } from "jose";
import { LaunchRequestError } from "../launch/create-preview-attempt";

export interface ConnectionEnv {
  CONSTRUCTOR_PROCTOR_JSON?: string;
}
export interface Connection {
  origin: string;
  integration: string;
  secret: string;
  account: string;
  campus: string;
  player: string;
  support: string;
  notice: string;
  alternative: string;
  retention: string;
  continuity: string;
  reviewers: string[];
}
function https(value: string) {
  try {
    return new URL(value).origin === value && value.startsWith("https://");
  } catch {
    return false;
  }
}
export function connection(env: ConnectionEnv, tenant: string): Connection {
  try {
    const config = JSON.parse(env.CONSTRUCTOR_PROCTOR_JSON ?? "");
    const c: Connection = Object.hasOwn(config, tenant) && config[tenant];
    if (
      c &&
      [
        "origin",
        "integration",
        "secret",
        "account",
        "campus",
        "player",
        "support",
        "notice",
        "alternative",
        "retention",
        "continuity",
      ].every((k) => typeof config[tenant][k] === "string" && config[tenant][k].trim()) &&
      c.secret.length >= 32 &&
      https(c.origin) &&
      https(c.player) &&
      c.origin !== c.player &&
      /^[a-zA-Z0-9_-]+$/.test(c.integration) &&
      Array.isArray(c.reviewers) &&
      c.reviewers.length &&
      c.reviewers.every((v) => typeof v === "string" && v.trim())
    )
      return c;
  } catch {
    /* Never echo a secret or JSON parser diagnostic. */
  }
  throw new LaunchRequestError(503, "Constructor Proctor is not configured for this institution.");
}
export function requirements(c: Connection) {
  const {
    origin,
    account,
    integration,
    player,
    support,
    notice,
    alternative,
    retention,
    continuity,
  } = c;
  return {
    binding: JSON.stringify([origin, account, integration, player]),
    support,
    notice,
    alternative,
    retention,
    continuity,
  };
}
export function pinned(env: ConnectionEnv, tenant: string, binding: string) {
  const c = connection(env, tenant);
  if (requirements(c).binding !== binding)
    throw new LaunchRequestError(409, "Proctor connection changed. Contact exam staff.");
  return c;
}
const key = (c: Connection) => new TextEncoder().encode(c.secret);
function sign(c: Connection, payload: Record<string, unknown>, seconds = 30) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .sign(key(c));
}
export async function authenticate(c: Connection, header: string | null) {
  try {
    if (header?.startsWith("JWT ")) {
      const { payload } = await jwtVerify(header.slice(4), key(c), {
        algorithms: ["HS256"],
        requiredClaims: ["exp"],
      });
      if (Object.keys(payload).length === 1 && payload.exp! <= Math.floor(Date.now() / 1000) + 30)
        return;
    }
  } catch {
    /* reject invalid or expired callbacks */
  }
  throw new LaunchRequestError(401, "Invalid proctor callback");
}
export async function form(
  c: Connection,
  id: string,
  opening?: { opens: string; end: string; seconds: number },
) {
  const path = opening ? "start/" : "archive/" + id + "/";
  const token = await sign(
    c,
    opening
      ? {
          sessionId: id,
          userId: id,
          accountId: c.account,
          accountName: c.campus,
          examId: id,
          examName: "Scheduled assessment",
          duration: Math.ceil(opening.seconds / 60),
          startDate: opening.opens,
          endDate: opening.end,
          proctoring: "online",
          schedule: false,
          identification: "passport",
          sessionUrl: c.player + "/?checkin=" + id,
        }
      : { sessionId: id, userId: crypto.randomUUID() },
    60,
  );
  return { url: c.origin + "/integration/simple/" + c.integration + "/" + path, token };
}
export type State =
  | "Pending review"
  | "Admitted"
  | "Declined"
  | "Provider unavailable"
  | "Finished";
export async function provider(c: Connection, id: string, finish = false): Promise<State> {
  try {
    const res = await fetch(
      c.origin +
        "/api/v2/integration/simple/" +
        c.integration +
        "/sessions/" +
        id +
        (finish ? "/finish/" : "/status/"),
      {
        method: finish ? "POST" : "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: "JWT " + (await sign(c, {})),
          "Content-Type": "application/json",
        },
        ...(finish ? { body: "{}" } : {}),
      },
    );
    if (!finish && res.status === 404) return "Pending review";
    if (res.status !== 200) return "Provider unavailable";
    if (finish) return "Finished";
    const body = await res.json<{ sessionId: string; accountId: string; status: string }>();
    if (body.sessionId !== id || body.accountId !== c.account) return "Provider unavailable";
    switch (body.status) {
      case "started":
        return "Admitted";
      case "late_to_start":
        return "Declined";
      case "finished":
        return "Finished";
      case "not_scheduled":
      case "early_to_start":
      case "ready_to_start":
        return "Pending review";
    }
  } catch {
    /* transport errors and malformed responses are unavailable */
  }
  return "Provider unavailable";
}
