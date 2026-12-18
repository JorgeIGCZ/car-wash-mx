import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authorizeReporting, reportingHeaders } from "@/lib/reporting/access";
import { catalogInputShape, financeInputShape, getFinanceCatalogs, getFinanceReport } from "@/lib/reporting/finance";

export function createReportingServer() {
  const server = new McpServer({ name: "turbo-wash-finanzas", version: "1.1.0" });
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  server.registerTool("consultar_finanzas", {
    title: "Consultar finanzas de Turbo Wash",
    description: "Usa esta herramienta para consultar finanzas de Turbo Wash por fechas. Para quién capturó un egreso, fechas individuales, notas o socios usa report=expense_details y search para buscar conceptos como publicidad; no reconstruyas fechas con consultas día por día. wash_details incluye responsable asignado, participantes, paquete, vehículo y comisiones; commission_details enlaza cada comisión histórica con su persona y servicio. summary/income/expenses/commissions conservan los resúmenes globales sin filtros de detalle. Solo lectura, MXN decimal, fechas inclusivas de Ciudad de México, máximo 366 días. Seguir hasMore/nextOffset. No acredita pagos ni auditoría del último editor.",
    inputSchema: financeInputShape, annotations,
  }, async (input) => {
    try {
      const result = await getFinanceReport(input);
      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
    } catch {
      return { isError: true, content: [{ type: "text", text: "No se pudo consultar el reporte. Verifica fechas reales, rango de 1 a 366 días y que los filtros correspondan al reporte elegido. Si son correctos, reintenta más tarde." }] };
    }
  });
  server.registerTool("consultar_catalogos_financieros", {
    title: "Consultar catálogos, personal, reglas y relaciones",
    description: "Usa esta herramienta para conocer IDs y relaciones financieras: personal (nombres, roles, activo, socio y porcentaje), paquetes, vehículos, precios actuales y reglas actuales de comisión con sus personas/paquetes/vehículos. Incluye inactivos. Cada colección pagina por limit/offset; seguir pagination.hasMore. relationships explica claves foráneas y significados. Los precios/reglas actuales no reemplazan importes históricos. Egresos tienen concepto libre, sin categorías formales.",
    inputSchema: catalogInputShape, annotations,
  }, async (input) => {
    try {
      const result = await getFinanceCatalogs(input);
      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
    } catch {
      return { isError: true, content: [{ type: "text", text: "No se pudieron consultar los catálogos. Reintenta más tarde." }] };
    }
  });
  return server;
}

export async function handleReportingMcp(request: Request) {
  const denied = authorizeReporting(request);
  if (denied) return denied;
  if (request.method !== "POST") {
    return Response.json({ error: "Este MCP usa POST sin sesiones ni streaming SSE." }, {
      status: 405, headers: { ...reportingHeaders, Allow: "POST" },
    });
  }
  const server = createReportingServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    // JSON mode has completed the tool before returning; closing releases transport state.
    const body = await response.text();
    return new Response(body || null, { status: response.status, headers: { ...Object.fromEntries(response.headers), ...reportingHeaders } });
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "No se pudo procesar la consulta." } }, {
      status: 500, headers: reportingHeaders,
    });
  } finally {
    await server.close();
  }
}
