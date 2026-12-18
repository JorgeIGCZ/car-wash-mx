import { authorizeReporting, reportingHeaders } from "@/lib/reporting/access";
import { catalogInputSchema, financeInputSchema, getFinanceCatalogs, getFinanceReport } from "@/lib/reporting/finance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = authorizeReporting(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const raw: Record<string, unknown> = Object.fromEntries(params);
  for (const field of ["limit", "offset", "expenseId", "washId", "userId", "createdById", "partnerId", "packageId", "vehicleTypeId"]) {
    if (params.has(field)) raw[field] = Number(params.get(field));
  }
  for (const field of ["takenFromCash", "reimbursable"]) {
    const value = params.get(field);
    if (value === "true" || value === "false") raw[field] = value === "true";
  }
  const catalogs = params.get("report") === "catalogs";
  const catalogInput = catalogs ? catalogInputSchema.safeParse(Object.fromEntries(Object.entries(raw).filter(([key]) => key !== "report"))) : null;
  const input = catalogs ? null : financeInputSchema.safeParse(raw);
  const invalid = catalogs ? catalogInput : input;
  if (!invalid?.success) {
    return Response.json({ error: "Parámetros no válidos.", details: invalid && !invalid.success ? invalid.error.flatten() : undefined }, {
      status: 400, headers: reportingHeaders,
    });
  }
  try {
    const result = catalogs ? await getFinanceCatalogs(catalogInput?.data) : await getFinanceReport(input?.data);
    return Response.json(result, { headers: reportingHeaders });
  } catch {
    return Response.json({ error: "No se pudo consultar el reporte. Intenta de nuevo más tarde." }, {
      status: 503, headers: reportingHeaders,
    });
  }
}
