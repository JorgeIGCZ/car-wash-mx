import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { getFinanceReport, getFinanceCatalogs } from "../src/lib/reporting/finance";
import { GET } from "../src/app/api/integrations/finance/route";
import { handleReportingMcp } from "../src/lib/reporting/mcp";

const database = new URL(process.env.DATABASE_URL ?? "mysql://invalid/invalid");
if (!["localhost", "127.0.0.1"].includes(database.hostname) || database.pathname !== "/turbo_reporting_test") {
  throw new Error("Las pruebas requieren MySQL local desechable llamado turbo_reporting_test.");
}

test("financial reports match stored records, exclude deleted services, paginate and avoid private fields", async () => {
  const key = "fixture-reporting-key-only-for-tests-2026";
  const previousKey = process.env.REPORTING_API_KEY;
  process.env.REPORTING_API_KEY = key;
  try {
    assert.equal(await prisma.wash.count(), 0, "Use a fresh disposable database.");
    const partner = await prisma.user.create({ data: { name: "Socio prueba", email: "partner@example.test", passwordHash: "PRIVATE_HASH", role: "ADMIN", isPartner: true, partnerSharePercentage: 100 } });
    const worker = await prisma.user.create({ data: { name: "Encargado histórico", email: "PRIVATE_EMAIL@example.test", passwordHash: "PRIVATE_HASH", active: false } });
    const clerk = await prisma.user.create({ data: { name: "Capturista prueba", email: "clerk@example.test", passwordHash: "PRIVATE_HASH", role: "ADMINISTRATIVE" } });
    const service = await prisma.servicePackage.create({ data: { name: "Lavado prueba", slug: "reporting-test", category: "NORMAL", active: false } });
    const vehicle = await prisma.vehicleType.create({ data: { name: "Auto prueba", slug: "reporting-test" } });
    const base = { createdById: partner.id, packageId: service.id, vehicleTypeId: vehicle.id, plate: "PRIVATE_PLATE", notes: "PRIVATE_NOTES", evidenceToken: undefined };
    const firstWash = await prisma.wash.create({ data: { ...base, evidenceToken: "PRIVATE_EVIDENCE_TOKEN", chargedPrice: "100.10", paymentType: "CASH", createdAt: new Date("2026-12-17T06:00:00Z"), participants: { create: { userId: worker.id } }, commissions: { create: { userId: worker.id, type: "PERCENTAGE", value: 10, amount: "10.01" } } } });
    await prisma.wash.create({ data: { ...base, chargedPrice: "200.20", paymentType: "CARD", createdAt: new Date("2026-12-18T05:59:59Z"), commissions: { create: { userId: worker.id, type: "FIXED", value: "20.02", amount: "20.02" } } } });
    await prisma.wash.create({ data: { ...base, chargedPrice: 900, deletedAt: new Date(), createdAt: new Date("2026-12-17T12:00:00Z"), commissions: { create: { userId: worker.id, type: "FIXED", value: 900, amount: 900 } } } });
    await prisma.wash.create({ data: { ...base, chargedPrice: 1000, createdAt: new Date("2026-12-18T06:00:00Z"), commissions: { create: { userId: worker.id, type: "FIXED", value: 1000, amount: 1000 } } } });
    await prisma.commissionRule.create({ data: { userId: worker.id, scopeKey: `package:${service.id}`, packageId: service.id, type: "PERCENTAGE", value: 100 } });
    await prisma.servicePrice.create({ data: { packageId: service.id, vehicleTypeId: vehicle.id, amount: 180 } });
    const expenseBase = { expenseDate: new Date("2026-12-17T06:00:00Z"), createdById: clerk.id, concept: "Publicidad Facebook", notes: "PRIVATE_EXPENSE_NOTES" };
    await prisma.expense.createMany({ data: [
      { ...expenseBase, amount: "25.05", takenFromCash: true },
      { ...expenseBase, amount: "40.04", reimbursable: true, partnerId: partner.id },
      { ...expenseBase, concept: "Renta", amount: "10.01" },
      { ...expenseBase, amount: 900, expenseDate: new Date("2026-12-18T06:00:00Z") },
    ] });
    const range = { from: "2026-12-17", to: "2026-12-17" };
    const summary = await getFinanceReport(range);
    assert(summary.report === "summary");
    assert.equal(summary.income, "300.30");
    assert.equal(summary.commissions, "30.03");
    assert.equal(summary.expenses, "75.10");
    assert.equal(summary.netIncome, "195.17");
    assert.equal(summary.serviceCount, 2);
    assert.equal(summary.expenseCount, 3);
    assert.equal(summary.expensesFromCash, "25.05");
    assert.equal(summary.reimbursableExpensesOutsideCash, "40.04");

    const income = await getFinanceReport({ ...range, report: "income", limit: 1 });
    assert(income.report === "income");
    assert.equal(income.total, "300.30");
    assert.equal(income.items?.length, 1);
    assert.equal(income.hasMore, true);
    assert.equal(income.nextOffset, 1);
    assert.equal(income.items?.[0].income, "100.10");
    const secondIncome = await getFinanceReport({ ...range, report: "income", limit: 1, offset: 1 });
    assert(secondIncome.report === "income");
    assert.equal(secondIncome.hasMore, false);
    assert.equal(secondIncome.items?.[0].income, "200.20");
    const expenses = await getFinanceReport({ ...range, report: "expenses" });
    assert(expenses.report === "expenses");
    assert.equal(expenses.total, "75.10");
    assert.equal(expenses.items?.length, 3);
    const commissions = await getFinanceReport({ ...range, report: "commissions" });
    assert(commissions.report === "commissions");
    assert.equal(commissions.total, "30.03", "Current 100% rule must not change history.");
    assert.equal(commissions.items?.length, 2);
    assert.equal(commissions.items?.[0].name, "Encargado histórico");
    const empty = await getFinanceReport({ from: "2026-01-01", to: "2026-01-01" });
    assert(empty.report === "summary");
    assert.equal(empty.income, "0.00");
    assert.equal(empty.netIncome, "0.00");
    const catalogs = await getFinanceCatalogs();
    assert.equal(catalogs.expenseCategories, null);
    assert.equal(catalogs.services[0].active, false);
    assert.equal(catalogs.prices[0].amount, "180.00");
    assert.equal(catalogs.prices[0].package.id, service.id);
    assert.equal(catalogs.commissionRules[0].user.id, worker.id);
    assert.equal(catalogs.commissionRules[0].value, "100.00");
    assert.equal(catalogs.personnel.find((person) => person.id === partner.id)?.partnerSharePercentage, "100.00");
    assert(catalogs.relationships.some((relation) => relation.from === "Expense.createdById"));
    const catalogPage = await getFinanceCatalogs({ limit: 1 });
    assert.equal(catalogPage.personnel.length, 1);
    assert.equal(catalogPage.pagination.more.personnel, true);
    assert.equal(catalogPage.pagination.nextOffset, 1);
    assert.equal((await getFinanceCatalogs({ limit: 1, offset: 1 })).personnel[0].id, worker.id);

    const advertising = await getFinanceReport({ ...range, report: "expense_details", search: "publicidad", createdById: clerk.id, limit: 1 });
    assert(advertising.report === "expense_details");
    assert.equal(advertising.count, 2);
    assert.equal(advertising.total, "65.09");
    assert.equal(advertising.hasMore, true);
    assert.equal(advertising.items[0].expenseDay, "2026-12-17");
    assert.equal(advertising.items[0].createdBy.id, clerk.id);
    assert.equal(advertising.items[0].createdBy.name, "Capturista prueba");
    assert.equal(advertising.items[0].partner?.id, partner.id);
    assert.equal(advertising.items[0].notes, "PRIVATE_EXPENSE_NOTES");
    assert.equal(advertising.items[0].reimbursable, true);
    const cash = await getFinanceReport({ ...range, report: "expense_details", takenFromCash: true, reimbursable: false });
    assert(cash.report === "expense_details");
    assert.equal(cash.total, "25.05");
    assert.equal(cash.count, 1);
    const reimbursement = await getFinanceReport({ ...range, report: "expense_details", partnerId: partner.id });
    assert(reimbursement.report === "expense_details");
    assert.equal(reimbursement.total, "40.04");
    const expense = await getFinanceReport({ ...range, report: "expense_details", expenseId: advertising.items[0].id });
    assert(expense.report === "expense_details");
    assert.equal(expense.count, 1);

    const washes = await getFinanceReport({ ...range, report: "wash_details", userId: worker.id, paymentType: "CASH", category: "NORMAL", packageId: service.id, vehicleTypeId: vehicle.id });
    assert(washes.report === "wash_details");
    assert.equal(washes.count, 1);
    assert.equal(washes.items[0].id, firstWash.id);
    assert.equal(washes.items[0].serviceDay, "2026-12-17");
    assert.equal(washes.items[0].createdBy.id, partner.id);
    assert.equal(washes.items[0].participants[0].user.id, worker.id);
    assert.equal(washes.items[0].commissions[0].user.id, worker.id);
    assert.equal(washes.items[0].commissions[0].amount, "10.01");
    assert.equal(washes.items[0].chargedPrice, "100.10");
    assert.equal(washes.items[0].netBeforeExpenses, "90.09");
    const commissionDetails = await getFinanceReport({ ...range, report: "commission_details", userId: worker.id, washId: firstWash.id });
    assert(commissionDetails.report === "commission_details");
    assert.equal(commissionDetails.count, 1);
    assert.equal(commissionDetails.total, "10.01");
    assert.equal(commissionDetails.items[0].wash.package.id, service.id);
    assert.equal(commissionDetails.items[0].wash.createdBy.id, partner.id);
    assert.equal(commissionDetails.items[0].user.active, false);
    for (const detail of [advertising, washes, commissionDetails, catalogs]) {
      const serialized = JSON.stringify(detail);
      for (const secret of ["PRIVATE_HASH", "PRIVATE_EMAIL", "PRIVATE_EVIDENCE_TOKEN", "passwordHash", "tokenHash", "objectKey", key]) assert.equal(serialized.includes(secret), false);
    }

    const api = (query: string, authorized = true) => GET(new Request(`https://example.test/api/integrations/finance?${query}`, {
      headers: authorized ? { authorization: `Bearer ${key}` } : {},
    }));
    assert.equal((await api("", false)).status, 401);
    assert.equal((await api("from=2026-02-30&to=2026-03-01")).status, 400);
    assert.equal((await api("from=2026-12-17&to=2026-12-17&sql=anything")).status, 400);
    assert.equal((await api("report=catalogs&sql=anything")).status, 400);
    assert.equal((await api("report=catalogs&limit=1")).status, 200);
    assert.equal((await api("from=2026-12-17&to=2026-12-17&report=expense_details&takenFromCash=false")).status, 200);
    assert.equal((await api("from=2026-12-17&to=2026-12-17&report=expense_details&takenFromCash=no")).status, 400);
    assert.equal((await api("from=2026-12-17&to=2026-12-17&report=summary&search=publicidad")).status, 400);
    for (const report of ["summary", "income", "expenses", "commissions", "catalogs"]) {
      const result = await api(report === "catalogs" ? "report=catalogs" : `from=2026-12-17&to=2026-12-17&report=${report}&limit=1`);
      assert.equal(result.status, 200);
      assert.match(result.headers.get("cache-control")!, /no-store/);
      const text = await result.text();
      for (const privateValue of ["PRIVATE_PLATE", "PRIVATE_NOTES", "PRIVATE_EXPENSE_NOTES", "PRIVATE_EMAIL", "PRIVATE_HASH", key]) {
        assert.equal(text.includes(privateValue), false, `Report must omit ${privateValue}`);
      }
    }
    const mcp = await handleReportingMcp(new Request("https://example.test/api/mcp", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "consultar_finanzas", arguments: range } }),
    }));
    assert.equal(mcp.status, 200);
    const result = (await mcp.json()).result;
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.netIncome, "195.17");
    assert.equal(JSON.parse(result.content[0].text).netIncome, "195.17");
    const detailMcp = await handleReportingMcp(new Request("https://example.test/api/mcp", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "consultar_finanzas", arguments: { ...range, report: "expense_details", search: "publicidad" } } }),
    }));
    const detailResult = (await detailMcp.json()).result;
    assert.equal(detailResult.structuredContent.count, 2);
    assert.equal(detailResult.structuredContent.items[0].createdBy.id, clerk.id);
  } finally {
    await prisma.$disconnect();
    if (previousKey === undefined) delete process.env.REPORTING_API_KEY;
    else process.env.REPORTING_API_KEY = previousKey;
  }
});
