import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { detailFilterNames, detailFiltersByReport, getFinancialDetails, reportingPersonSelect } from "@/lib/reporting/details";

const DAY_MS = 86_400_000;
const TIME_ZONE = "America/Mexico_City";

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
    && value >= "2000-01-01" && value <= "2099-12-31";
}

export const financeInputShape = {
  from: z.string().refine(isCalendarDate, "Usa una fecha real YYYY-MM-DD entre 2000 y 2099.")
    .describe("Primer día incluido, YYYY-MM-DD, hora de Ciudad de México."),
  to: z.string().refine(isCalendarDate, "Usa una fecha real YYYY-MM-DD entre 2000 y 2099.")
    .describe("Último día incluido, YYYY-MM-DD, hora de Ciudad de México. Máximo 366 días por consulta."),
  report: z.enum(["summary", "income", "expenses", "commissions", "expense_details", "wash_details", "commission_details"]).default("summary")
    .describe("summary: totales; income/expenses/commissions: agrupaciones; expense_details: egresos con fecha, capturista, notas y socio; wash_details: servicios con responsable, participantes, vehículo, paquete y comisiones; commission_details: cada comisión con persona y servicio."),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10000).default(0),
  expenseId: z.number().int().positive().optional().describe("Solo expense_details: ID exacto del egreso."),
  washId: z.number().int().positive().optional().describe("wash_details/commission_details: ID del servicio."),
  userId: z.number().int().positive().optional().describe("wash_details: responsable, participante o comisionista; commission_details: persona que genera la comisión."),
  createdById: z.number().int().positive().optional().describe("Detalles: capturista original del egreso o responsable asignado del servicio."),
  partnerId: z.number().int().positive().optional().describe("Solo expense_details: socio asociado al reembolso."),
  packageId: z.number().int().positive().optional().describe("Detalles de servicios/comisiones: paquete."),
  vehicleTypeId: z.number().int().positive().optional().describe("Detalles de servicios/comisiones: tipo de vehículo."),
  search: z.string().trim().min(1).max(160).optional().describe("expense_details: contiene este texto en concepto (ej. publicidad). wash_details: buscar en placa, notas, descripción especial o nombre de paquete."),
  takenFromCash: z.boolean().optional().describe("Solo expense_details: egreso tomado de caja."),
  reimbursable: z.boolean().optional().describe("Solo expense_details: egreso marcado reembolsable."),
  paymentType: z.enum(["CASH", "CARD", "TRANSFER"]).optional().describe("Detalles de servicios/comisiones: forma de pago del servicio."),
  category: z.enum(["NORMAL", "INTERIOR", "SPECIAL"]).optional().describe("Detalles de servicios/comisiones: categoría del paquete."),
};

export const financeInputSchema = z.object(financeInputShape).strict().superRefine((input, ctx) => {
  const days = (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / DAY_MS + 1;
  if (days < 1 || days > 366) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["to"], message: "El rango debe estar ordenado y contener entre 1 y 366 días." });
  }
  const allowed = detailFiltersByReport[input.report] ?? [];
  for (const filter of detailFilterNames) {
    if (input[filter] !== undefined && !allowed.includes(filter)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [filter], message: `El filtro ${filter} no aplica al reporte ${input.report}. Usa un reporte de detalle compatible.` });
    }
  }
});

// Mexico City uses UTC-06 throughout the supported operational period (2023+).
// Resolve through Intl instead of the process TZ, including older supported dates.
function mexicoMidnight(day: string) {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  let result = utc;
  for (let i = 0; i < 2; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(result)).map((part) => [part.type, part.value]));
    const seconds = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
    const offsetSeconds = seconds > 43200 ? seconds - 86400 : seconds;
    result -= offsetSeconds * 1000;
  }
  return new Date(result);
}

export function financeDateRange(from: string, to: string) {
  const nextDay = new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
  return { gte: mexicoMidnight(from), lt: mexicoMidnight(nextDay) };
}

const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
const money = (value: number) => (value / 100).toFixed(2);

function page<T>(items: T[], limit: number, offset: number) {
  const hasMore = items.length > limit;
  return { items: items.slice(0, limit), limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null };
}

export async function getFinanceReport(rawInput: unknown) {
  const input = financeInputSchema.parse(rawInput);
  const date = financeDateRange(input.from, input.to);
  const washWhere = { deletedAt: null, createdAt: date };
  const expenseWhere = { expenseDate: date };
  const metadata = { currency: "MXN", timeZone: TIME_ZONE, from: input.from, to: input.to,
    generatedAt: new Date().toISOString(), report: input.report, monetaryFormat: "decimal string, 2 decimals" };

  if (detailFiltersByReport[input.report]) {
    return { ...metadata, ...await getFinancialDetails(input, date) };
  }

  if (input.report === "summary") {
    const [income, commissions, expenses, cashExpenses, reimbursements] = await prisma.$transaction([
      prisma.wash.aggregate({ where: washWhere, _sum: { chargedPrice: true }, _count: true }),
      prisma.washCommission.aggregate({ where: { wash: washWhere }, _sum: { amount: true } }),
      prisma.expense.aggregate({ where: expenseWhere, _sum: { amount: true }, _count: true }),
      prisma.expense.aggregate({ where: { ...expenseWhere, takenFromCash: true }, _sum: { amount: true } }),
      prisma.expense.aggregate({ where: { ...expenseWhere, takenFromCash: false, reimbursable: true, partnerId: { not: null } }, _sum: { amount: true } }),
    ]);
    const incomeCents = cents(income._sum.chargedPrice);
    const commissionCents = cents(commissions._sum.amount);
    const expenseCents = cents(expenses._sum.amount);
    return { ...metadata, report: "summary" as const, serviceCount: income._count, expenseCount: expenses._count,
      income: money(incomeCents), commissions: money(commissionCents), expenses: money(expenseCents),
      netIncome: money(incomeCents - commissionCents - expenseCents),
      expensesFromCash: money(cents(cashExpenses._sum.amount)),
      reimbursableExpensesOutsideCash: money(cents(reimbursements._sum.amount)),
      definition: "Ganancia neta = ingresos - comisiones históricas - egresos. Los reembolsos ya forman parte de egresos; no descontarlos de nuevo. Esto no es el saldo de efectivo disponible ni acredita pagos de comisiones o reembolsos.",
    };
  }

  if (input.report === "income") {
    const [groups, total, packages, vehicles] = await prisma.$transaction([
      prisma.wash.groupBy({ by: ["packageId", "vehicleTypeId", "paymentType"], where: washWhere,
        _sum: { chargedPrice: true }, _count: true,
        orderBy: [{ packageId: "asc" }, { vehicleTypeId: "asc" }, { paymentType: "asc" }],
        take: input.limit + 1, skip: input.offset }),
      prisma.wash.aggregate({ where: washWhere, _sum: { chargedPrice: true }, _count: true }),
      prisma.servicePackage.findMany({ select: { id: true, name: true, category: true } }),
      prisma.vehicleType.findMany({ select: { id: true, name: true } }),
    ]);
    return { ...metadata, report: "income" as const, total: money(cents(total._sum.chargedPrice)), serviceCount: total._count,
      ...page(groups.map((group) => ({ packageId: group.packageId,
        service: packages.find((item) => item.id === group.packageId)?.name,
        category: packages.find((item) => item.id === group.packageId)?.category,
        vehicleTypeId: group.vehicleTypeId, vehicleType: vehicles.find((item) => item.id === group.vehicleTypeId)?.name,
        paymentType: group.paymentType, serviceCount: group._count, income: money(cents(group._sum?.chargedPrice)),
      })), input.limit, input.offset) };
  }

  if (input.report === "expenses") {
    const [groups, total] = await prisma.$transaction([
      prisma.expense.groupBy({ by: ["concept", "takenFromCash", "reimbursable"], where: expenseWhere,
        _sum: { amount: true }, _count: true,
        orderBy: [{ concept: "asc" }, { takenFromCash: "asc" }, { reimbursable: "asc" }],
        take: input.limit + 1, skip: input.offset }),
      prisma.expense.aggregate({ where: expenseWhere, _sum: { amount: true }, _count: true }),
    ]);
    return { ...metadata, report: "expenses" as const, total: money(cents(total._sum.amount)), expenseCount: total._count,
      classification: "Agrupado por concepto capturado y origen/reembolso. El sistema no tiene un catálogo formal de categorías de egreso.",
      ...page(groups.map((group) => ({ concept: group.concept, takenFromCash: group.takenFromCash,
        reimbursable: group.reimbursable, expenseCount: group._count, amount: money(cents(group._sum?.amount)),
      })), input.limit, input.offset) };
  }

  const [groups, total, users] = await prisma.$transaction([
    prisma.washCommission.groupBy({ by: ["userId", "type", "value"], where: { wash: washWhere },
      _sum: { amount: true }, _count: true,
      orderBy: [{ userId: "asc" }, { type: "asc" }, { value: "asc" }],
      take: input.limit + 1, skip: input.offset }),
    prisma.washCommission.aggregate({ where: { wash: washWhere }, _sum: { amount: true } }),
    prisma.user.findMany({ where: { washCommissions: { some: { wash: washWhere } } }, select: { id: true, name: true } }),
  ]);
  return { ...metadata, report: "commissions" as const, total: money(cents(total._sum.amount)),
    definition: "Comisiones históricas guardadas por servicio, sin recalcular con reglas actuales. No implica que estén pagadas. serviceCount por persona/tipo puede contar el mismo servicio para varias personas.",
    ...page(groups.map((group) => ({ userId: group.userId, name: users.find((item) => item.id === group.userId)?.name,
      type: group.type, value: Number(group.value).toFixed(2), serviceCount: group._count,
      amount: money(cents(group._sum?.amount)),
    })), input.limit, input.offset) };
}

export const catalogInputShape = {
  limit: z.number().int().min(1).max(100).default(100),
  offset: z.number().int().min(0).max(10000).default(0),
};
export const catalogInputSchema = z.object(catalogInputShape).strict();

export async function getFinanceCatalogs(rawInput: unknown = {}) {
  const { limit, offset } = catalogInputSchema.parse(rawInput);
  const pagination = { take: limit + 1, skip: offset };
  const [services, vehicles, personnel, prices, rules] = await prisma.$transaction([
    prisma.servicePackage.findMany({ select: { id: true, name: true, description: true, category: true, active: true, requiresCustomPrice: true, requiresDescription: true }, orderBy: { id: "asc" }, ...pagination }),
    prisma.vehicleType.findMany({ select: { id: true, name: true, active: true, requiresCustom: true }, orderBy: { id: "asc" }, ...pagination }),
    prisma.user.findMany({ select: { ...reportingPersonSelect, isPartner: true, partnerSharePercentage: true }, orderBy: { id: "asc" }, ...pagination }),
    prisma.servicePrice.findMany({ select: { id: true, packageId: true, vehicleTypeId: true, amount: true,
      package: { select: { id: true, name: true, category: true } }, vehicleType: { select: { id: true, name: true } },
    }, orderBy: { id: "asc" }, ...pagination }),
    prisma.commissionRule.findMany({ select: { id: true, userId: true, packageId: true, vehicleTypeId: true, category: true,
      scopeKey: true, type: true, value: true, user: { select: reportingPersonSelect },
      package: { select: { id: true, name: true, category: true } }, vehicleType: { select: { id: true, name: true } },
    }, orderBy: { id: "asc" }, ...pagination }),
  ]);
  const more = { services: services.length > limit, vehicles: vehicles.length > limit, personnel: personnel.length > limit, prices: prices.length > limit, commissionRules: rules.length > limit };
  const hasMore = Object.values(more).some(Boolean);
  return { currency: "MXN", timeZone: TIME_ZONE, generatedAt: new Date().toISOString(),
    services: services.slice(0, limit), vehicles: vehicles.slice(0, limit),
    personnel: personnel.slice(0, limit).map((person) => ({ ...person, partnerSharePercentage: person.partnerSharePercentage === null ? null : Number(person.partnerSharePercentage).toFixed(2) })),
    prices: prices.slice(0, limit).map((price) => ({ ...price, amount: Number(price.amount).toFixed(2) })),
    commissionRules: rules.slice(0, limit).map((rule) => ({ ...rule, value: Number(rule.value).toFixed(2) })),
    pagination: { limit, offset, hasMore, more, nextOffset: hasMore && offset + limit <= 10000 ? offset + limit : null,
      definition: "Cada colección pagina independientemente con el mismo limit/offset. Seguir pagination.hasMore hasta completar todas; las colecciones cortas pueden estar vacías en páginas posteriores." },
    relationships: [
      { from: "Expense.createdById", to: "User.id", meaning: "Capturista original del egreso; no identifica quién lo editó después." },
      { from: "Expense.partnerId", to: "User.id", meaning: "Socio asociado al reembolso, cuando existe." },
      { from: "Wash.createdById", to: "User.id", meaning: "Responsable asignado del servicio; puede capturarse a su nombre." },
      { from: "Wash.packageId", to: "ServicePackage.id", meaning: "Paquete y categoría del ingreso." },
      { from: "Wash.vehicleTypeId", to: "VehicleType.id", meaning: "Tipo de vehículo." },
      { from: "WashParticipant.(washId,userId)", to: "Wash.id / User.id", meaning: "Participantes adicionales al responsable." },
      { from: "WashCommission.(washId,userId)", to: "Wash.id / User.id", meaning: "Comisión histórica de cada persona en cada servicio." },
      { from: "CommissionRule.userId/packageId/vehicleTypeId", to: "User / ServicePackage / VehicleType", meaning: "Reglas actuales: paquete+vehículo prevalece sobre paquete y luego categoría; no recalcular el histórico." },
      { from: "ServicePrice.(packageId,vehicleTypeId)", to: "ServicePackage.id / VehicleType.id", meaning: "Precio actual; no sustituye Wash.chargedPrice histórico." },
    ],
    detailReports: ["expense_details", "wash_details", "commission_details"],
    dataLimits: "Los nombres, roles, estado de personas, socios y porcentajes son actuales. No hay auditoría del último editor ni estado de pago de comisiones/reembolsos. Las notas son datos operativos. No se exponen credenciales, correos, sesiones, archivos ni enlaces privados.",
    serviceCategories: { NORMAL: "Lavado normal", INTERIOR: "Interiores", SPECIAL: "Servicio especial" },
    paymentTypes: { CASH: "Efectivo", CARD: "Tarjeta", TRANSFER: "Transferencia" },
    commissionTypes: { PERCENTAGE: "Porcentaje", FIXED: "Monto fijo" },
    expenseCategories: null, expenseClassification: "Concepto libre, tomado de caja y reembolsable.",
  };
}
