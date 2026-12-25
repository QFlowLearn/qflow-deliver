import { signHmacSha256Base64Url, verifyHmacSha256Base64Url } from "../security/hmac-signed-value";

// An authenticated SEB or embedded launch may have no institutional cookie.
// This capability only reports local work and requests help on one attempt.
function purpose(id: string, expires: number) {
  return JSON.stringify(["exam-help", id, expires]);
}
export async function helpAccess(secret: string, id: string) {
  const expires = Date.now() + 24 * 60 * 60 * 1000;
  return { expires, signature: await signHmacSha256Base64Url(secret, purpose(id, expires)) };
}
export async function allowsHelp(secret: string, id: string, access: unknown) {
  return (
    !!access &&
    typeof access === "object" &&
    "expires" in access &&
    typeof access.expires === "number" &&
    access.expires > Date.now() &&
    "signature" in access &&
    typeof access.signature === "string" &&
    (await verifyHmacSha256Base64Url(secret, purpose(id, access.expires), access.signature))
  );
}
