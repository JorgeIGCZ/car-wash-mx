import { z } from "zod";
import { prisma } from "@/lib/prisma";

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
  report: z.enum(["summary", "income", "expenses", "commissions"]).default("summary")
    .describe("summary: totales y ganancia neta; income: ingresos por servicio/vehículo/pago; expenses: egresos por concepto; commissions: comisiones históricas por persona, tipo y valor."),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10000).default(0),
};

export const financeInputSchema = z.object(financeInputShape).strict().superRefine((input, ctx) => {
  const days = (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / DAY_MS + 1;
  if (days < 1 || days > 366) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["to"], message: "El rango debe estar ordenado y contener entre 1 y 366 días." });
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

export async function getFinanceCatalogs() {
  const [services, vehicles] = await prisma.$transaction([
    prisma.servicePackage.findMany({ select: { id: true, name: true, category: true, active: true }, orderBy: { id: "asc" } }),
    prisma.vehicleType.findMany({ select: { id: true, name: true, active: true }, orderBy: { id: "asc" } }),
  ]);
  return { currency: "MXN", timeZone: TIME_ZONE, services, vehicles,
    serviceCategories: { NORMAL: "Lavado normal", INTERIOR: "Interiores", SPECIAL: "Servicio especial" },
    paymentTypes: { CASH: "Efectivo", CARD: "Tarjeta", TRANSFER: "Transferencia" },
    commissionTypes: { PERCENTAGE: "Porcentaje", FIXED: "Monto fijo" },
    expenseCategories: null, expenseClassification: "Concepto libre, tomado de caja y reembolsable.",
  };
}
