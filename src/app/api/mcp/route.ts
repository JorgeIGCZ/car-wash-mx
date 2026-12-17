import { handleReportingMcp } from "@/lib/reporting/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handleReportingMcp;
export const GET = handleReportingMcp;
export const DELETE = handleReportingMcp;
