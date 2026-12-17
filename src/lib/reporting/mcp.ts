import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authorizeReporting, reportingHeaders } from "@/lib/reporting/access";
import { financeInputShape, getFinanceCatalogs, getFinanceReport } from "@/lib/reporting/finance";

export function createReportingServer() {
  const server = new McpServer({ name: "turbo-wash-finanzas", version: "1.0.0" });
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  server.registerTool("consultar_finanzas", {
    title: "Consultar finanzas de Turbo Wash",
    description: "Usa esta herramienta para consultar ingresos, egresos, comisiones históricas y ganancia neta de Turbo Wash por fechas. Solo lectura. Importes en MXN como cadenas decimales; fechas de Ciudad de México, ambos extremos incluidos, máximo 366 días. Resumen global; desgloses paginados (hasMore/nextOffset). No calcula impuestos ni acredita pagos. No clasifiques conceptos libres como categorías oficiales.",
    inputSchema: financeInputShape, annotations,
  }, async (input) => {
    try {
      const result = await getFinanceReport(input);
      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
    } catch {
      return { isError: true, content: [{ type: "text", text: "No se pudo consultar el reporte. Verifica las fechas reales y el rango de 1 a 366 días. Si son correctos, reintenta más tarde." }] };
    }
  });
  server.registerTool("consultar_catalogos_financieros", {
    title: "Consultar tipos de servicio, pago y comisión",
    description: "Usa esta herramienta para conocer los servicios y tipos de vehículo, las categorías de ingreso y los tipos de pago/comisión disponibles en Turbo Wash. Incluye catálogos inactivos para interpretar históricos. Egresos se registran por concepto libre; no existen categorías formales de egreso.",
    inputSchema: {}, annotations,
  }, async () => {
    try {
      const result = await getFinanceCatalogs();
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
