import { authorizeReporting, reportingHeaders } from "@/lib/reporting/access";
import { financeInputSchema, getFinanceCatalogs, getFinanceReport } from "@/lib/reporting/finance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = authorizeReporting(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const raw: Record<string, unknown> = Object.fromEntries(params);
  if (params.has("limit")) raw.limit = Number(params.get("limit"));
  if (params.has("offset")) raw.offset = Number(params.get("offset"));
  const catalogs = params.get("report") === "catalogs";
  if (catalogs && [...params.keys()].some((key) => key !== "report")) {
    return Response.json({ error: "El catálogo solo acepta report=catalogs." }, { status: 400, headers: reportingHeaders });
  }
  const input = catalogs ? null : financeInputSchema.safeParse(raw);
  if (!catalogs && !input?.success) {
    return Response.json({ error: "Parámetros no válidos.", details: input && !input.success ? input.error.flatten() : undefined }, {
      status: 400, headers: reportingHeaders,
    });
  }
  try {
    const result = catalogs ? await getFinanceCatalogs() : await getFinanceReport(input?.data);
    return Response.json(result, { headers: reportingHeaders });
  } catch {
    return Response.json({ error: "No se pudo consultar el reporte. Intenta de nuevo más tarde." }, {
      status: 503, headers: reportingHeaders,
    });
  }
}
