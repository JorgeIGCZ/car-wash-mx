import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const detailFilterNames = ["expenseId", "washId", "userId", "createdById", "partnerId", "packageId", "vehicleTypeId", "search", "takenFromCash", "reimbursable", "paymentType", "category"] as const;
export const detailFiltersByReport: Record<string, readonly string[]> = {
  expense_details: ["expenseId", "createdById", "partnerId", "search", "takenFromCash", "reimbursable"],
  wash_details: ["washId", "createdById", "userId", "packageId", "vehicleTypeId", "search", "paymentType", "category"],
  commission_details: ["washId", "userId", "createdById", "packageId", "vehicleTypeId", "paymentType", "category"],
};

export const reportingPersonSelect = { id: true, name: true, role: true, active: true } satisfies Prisma.UserSelect;
const packageSelect = { id: true, name: true, category: true, active: true } satisfies Prisma.ServicePackageSelect;
const vehicleSelect = { id: true, name: true, active: true } satisfies Prisma.VehicleTypeSelect;
const money = (value: unknown) => Number(value ?? 0).toFixed(2);
const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" });
function localDay(date: Date) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function page<T>(items: T[], limit: number, offset: number) {
  const hasMore = items.length > limit;
  const rangeLimitReached = hasMore && offset + limit > 10000;
  return { items: items.slice(0, limit), limit, offset, hasMore, nextOffset: hasMore && !rangeLimitReached ? offset + limit : null, rangeLimitReached };
}

type DetailInput = {
  report: string; limit: number; offset: number;
  expenseId?: number; washId?: number; userId?: number; createdById?: number;
  partnerId?: number; packageId?: number; vehicleTypeId?: number; search?: string;
  takenFromCash?: boolean; reimbursable?: boolean;
  paymentType?: "CASH" | "CARD" | "TRANSFER";
  category?: "NORMAL" | "INTERIOR" | "SPECIAL";
};

const serviceSelect = {
  id: true, createdAt: true, chargedPrice: true, paymentType: true, createdById: true,
  packageId: true, vehicleTypeId: true,
  createdBy: { select: reportingPersonSelect },
  package: { select: packageSelect }, vehicleType: { select: vehicleSelect },
} satisfies Prisma.WashSelect;

export async function getFinancialDetails(input: DetailInput, date: { gte: Date; lt: Date }) {
  if (input.report === "expense_details") {
    const where: Prisma.ExpenseWhereInput = {
      expenseDate: date, id: input.expenseId, createdById: input.createdById,
      partnerId: input.partnerId, takenFromCash: input.takenFromCash, reimbursable: input.reimbursable,
      ...(input.search ? { concept: { contains: input.search } } : {}),
    };
    const [records, total] = await prisma.$transaction([
      prisma.expense.findMany({ where, select: {
        id: true, expenseDate: true, concept: true, amount: true, notes: true,
        takenFromCash: true, reimbursable: true, createdAt: true, updatedAt: true,
        createdById: true, partnerId: true,
        createdBy: { select: reportingPersonSelect }, partner: { select: reportingPersonSelect },
      }, orderBy: [{ expenseDate: "desc" }, { id: "desc" }], take: input.limit + 1, skip: input.offset }),
      prisma.expense.aggregate({ where, _sum: { amount: true }, _count: true }),
    ]);
    return { report: "expense_details" as const, total: money(total._sum.amount), count: total._count,
      definition: "expenseDate/expenseDay son la fecha operativa del egreso; createdAt es su captura. createdBy es el capturista original; partner es el socio asociado al reembolso, no el capturista. updatedAt no identifica quién editó el registro. El total incluye todos los registros que coinciden con los filtros.",
      ...page(records.map((record) => ({ ...record, amount: money(record.amount), expenseDate: record.expenseDate.toISOString(),
        expenseDay: localDay(record.expenseDate), createdAt: record.createdAt.toISOString(), updatedAt: record.updatedAt.toISOString(),
      })), input.limit, input.offset) };
  }

  const where: Prisma.WashWhereInput = {
    deletedAt: null, createdAt: date, id: input.washId, createdById: input.createdById,
    packageId: input.packageId, vehicleTypeId: input.vehicleTypeId, paymentType: input.paymentType,
    ...(input.category ? { package: { category: input.category } } : {}),
  };
  if (input.report === "wash_details") {
    if (input.userId) where.AND = [{ OR: [
      { createdById: input.userId }, { participants: { some: { userId: input.userId } } },
      { commissions: { some: { userId: input.userId } } },
    ] }];
    if (input.search) where.OR = [
      { plate: { contains: input.search } }, { notes: { contains: input.search } },
      { customServiceDescription: { contains: input.search } }, { package: { name: { contains: input.search } } },
    ];
    const [records, total, commissions] = await prisma.$transaction([
      prisma.wash.findMany({ where, select: {
        ...serviceSelect, plate: true, notes: true, customServiceDescription: true, updatedAt: true,
        participants: { select: { userId: true, user: { select: reportingPersonSelect } }, orderBy: { userId: "asc" } },
        commissions: { select: { userId: true, type: true, value: true, amount: true, user: { select: reportingPersonSelect } }, orderBy: { userId: "asc" } },
      }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: input.limit + 1, skip: input.offset }),
      prisma.wash.aggregate({ where, _sum: { chargedPrice: true }, _count: true }),
      prisma.washCommission.aggregate({ where: { wash: where }, _sum: { amount: true } }),
    ]);
    return { report: "wash_details" as const, total: money(total._sum.chargedPrice), count: total._count,
      commissions: money(commissions._sum.amount),
      definition: "createdAt/serviceDay es la fecha operativa editable del servicio. createdBy es el responsable asignado: un administrativo puede capturar a su nombre; no prueba quién operó la captura. netBeforeExpenses solo descuenta comisiones del servicio, no egresos. Totales sobre todos los resultados filtrados.",
      ...page(records.map((record) => {
        const totalCommissionCents = record.commissions.reduce((sum, item) => sum + cents(item.amount), 0);
        return { ...record, createdAt: record.createdAt.toISOString(), serviceDay: localDay(record.createdAt), updatedAt: record.updatedAt.toISOString(),
          chargedPrice: money(record.chargedPrice), totalCommission: (totalCommissionCents / 100).toFixed(2),
          netBeforeExpenses: ((cents(record.chargedPrice) - totalCommissionCents) / 100).toFixed(2),
          commissions: record.commissions.map((item) => ({ ...item, value: money(item.value), amount: money(item.amount) })),
        };
      }), input.limit, input.offset) };
  }

  const commissionWhere = { wash: where, userId: input.userId };
  const [records, total] = await prisma.$transaction([
    prisma.washCommission.findMany({ where: commissionWhere, select: {
      washId: true, userId: true, type: true, value: true, amount: true,
      user: { select: reportingPersonSelect }, wash: { select: serviceSelect },
    }, orderBy: [{ wash: { createdAt: "desc" } }, { washId: "desc" }, { userId: "asc" }], take: input.limit + 1, skip: input.offset }),
    prisma.washCommission.aggregate({ where: commissionWhere, _sum: { amount: true }, _count: true }),
  ]);
  return { report: "commission_details" as const, total: money(total._sum.amount), count: total._count,
    definition: "Cada fila relaciona una persona con un servicio y su comisión histórica guardada. Las reglas actuales no recalculan estos valores. No acredita pagos. createdBy del servicio es su responsable asignado.",
    ...page(records.map((record) => ({ ...record, value: money(record.value), amount: money(record.amount),
      wash: { ...record.wash, chargedPrice: money(record.wash.chargedPrice), createdAt: record.wash.createdAt.toISOString(), serviceDay: localDay(record.wash.createdAt) },
    })), input.limit, input.offset) };
}
