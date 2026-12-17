import { createHash, timingSafeEqual } from "node:crypto";

export const reportingHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

// A dedicated server-side credential grants global financial READ access only.
// Browser session cookies deliberately do not authorize this integration.
export function authorizeReporting(request: Request) {
  const secret = process.env.REPORTING_API_KEY;
  if (!secret || secret.length < 32) {
    return Response.json({ error: "La integración de consultas está deshabilitada." }, {
      status: 503, headers: reportingHeaders,
    });
  }
  const match = /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization") ?? "");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!match || !timingSafeEqual(digest(match[1]), digest(secret))) {
    return Response.json({ error: "Credencial de consulta no válida." }, {
      status: 401,
      headers: { ...reportingHeaders, "WWW-Authenticate": 'Bearer realm="turbo-wash-reporting"' },
    });
  }
  const origin = request.headers.get("origin");
  // Cloud connectors generally omit Origin. Cross-origin browser calls are denied.
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Origen no permitido." }, {
      status: 403, headers: reportingHeaders,
    });
  }
  return null;
}
