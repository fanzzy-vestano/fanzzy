import { timingSafeEqual } from "node:crypto";
import { createAdminSessionCookie } from "../../../lib/admin-auth";

const json = (body: Record<string, unknown>, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const passwordsMatch = (received: string, expected: string) => {
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
};

const posPassword = () => process.env.POS_ACCESS_PASSWORD?.trim()
  || (process.env.FANZZY_ENV === "local-test" || process.env.NEXT_PUBLIC_FANZZY_ENV === "local-test" ? "admin@pos" : "");

export async function POST(request: Request) {
  const configuredPassword = posPassword();
  if (!configuredPassword) return json({ error: "POS access is not configured." }, 503);

  let body: { password?: unknown };
  try {
    body = await request.json() as { password?: unknown };
  } catch {
    return json({ error: "Enter the POS password." }, 400);
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!passwordsMatch(password, configuredPassword)) {
    return json({ error: "Incorrect POS password." }, 401);
  }

  return json({ authenticated: true }, 200, { "set-cookie": createAdminSessionCookie() });
}
