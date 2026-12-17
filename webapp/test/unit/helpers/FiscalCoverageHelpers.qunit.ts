import {
	normalizeCoverage, normalizeCoverageOptions, canBillLoad, acceptsShipments, balanceExplanation, unassessedText,
	assessmentText, linkStatusText, linkKindText, coverageBoard, mayHaveAdvanceNote, FiscalCoverageSummary,
} from "siagrob1/helpers/FiscalCoverageHelpers";

/** Resumo do exemplo do desenho (§9): NF de 40.000, 38.000 expedidos, 37.900 conferidos. */
function summary(overrides: Partial<FiscalCoverageSummary> = {}): FiscalCoverageSummary {
	return {
		...normalizeCoverage({
			Enabled: true, Assessment: "Final", InvoicedQuantity: 40000, InvoicedAmount: 80000, AuthorizedCount: 1,
			ShippedQuantity: 38000, CheckedQuantity: 37900, RealQuantity: 37900, RealAmount: 75800,
			FiscalQuantity: 40000, FiscalAmount: 80000, BalanceQuantity: -2100, BalanceAmount: -4200,
			InvoiceExcessQuantity: 2000,
		}),
		...overrides,
	};
}

QUnit.module("FiscalCoverageHelpers - canBillLoad");

QUnit.test("Planejada só fatura com a emissão antecipada ligada", function (assert) {
	const load = { LoadType: "Normal", Status: "Planned", AvailableQuantity: 0 };
	assert.strictEqual(canBillLoad(load, true), true, "com a chave");
	assert.strictEqual(canBillLoad(load, false), false, "sem a chave: igual a hoje");
});

QUnit.test("Faturada antecipada aceita outra NF com a chave ligada", function (assert) {
	const load = { LoadType: "Normal", Status: "AdvanceInvoiced", AvailableQuantity: 0 };
	assert.strictEqual(canBillLoad(load, true), true);
	assert.strictEqual(canBillLoad(load, false), false, "chave desligada: o servidor espera o romaneio");
});

QUnit.test("Carregada e Faturada Parcial faturam pelo saldo, como hoje", function (assert) {
	assert.strictEqual(canBillLoad({ LoadType: "Normal", Status: "Open", AvailableQuantity: 1000 }, false), true);
	assert.strictEqual(canBillLoad({ LoadType: "Normal", Status: "Open", AvailableQuantity: 0 }, true), false, "sem saldo");
	assert.strictEqual(canBillLoad({ LoadType: "Normal", Status: "PartiallyInvoiced", AvailableQuantity: 5 }, true), true);
	assert.strictEqual(canBillLoad({ LoadType: "Normal", Status: "Invoiced", AvailableQuantity: 0 }, true), false);
});

QUnit.test("Remoção nunca fatura", function (assert) {
	assert.strictEqual(canBillLoad({ LoadType: "Removal", Status: "Planned", AvailableQuantity: 0 }, true), false);
	assert.strictEqual(canBillLoad({ LoadType: "Removal", Status: "Open", AvailableQuantity: 100 }, true), false);
});

QUnit.module("FiscalCoverageHelpers - acceptsShipments");

QUnit.test("situações de hoje, a Faturada antecipada e a faturada com sobra", function (assert) {
	assert.strictEqual(acceptsShipments("Planned", 0), true);
	assert.strictEqual(acceptsShipments("Open", 0), true);
	assert.strictEqual(acceptsShipments("InTransshipment", 0), true);
	assert.strictEqual(acceptsShipments("AdvanceInvoiced", 0), true);
	assert.strictEqual(acceptsShipments("Invoiced", 2000), true, "Faturada com NF acima do expedido");
	assert.strictEqual(acceptsShipments("Discharged", 2000), true, "Descarregada com NF acima do expedido");
	assert.strictEqual(acceptsShipments("Invoiced", 0), false);
	assert.strictEqual(acceptsShipments("Invoiced", 0.0005), false, "abaixo da tolerância de 0,001");
	assert.strictEqual(acceptsShipments("PartiallyInvoiced", 2000), false);
	assert.strictEqual(acceptsShipments("Cancelled", 0), false);
});

QUnit.module("FiscalCoverageHelpers - textos");

QUnit.test("balanceExplanation: exemplo do desenho", function (assert) {
	assert.strictEqual(balanceExplanation(summary()), "NF acima do expedido: 2.000 kg. Quebra: 100 kg.");
});

QUnit.test("balanceExplanation: só quebra, só excesso e saldo zero", function (assert) {
	assert.strictEqual(balanceExplanation(summary({ InvoiceExcessQuantity: 0, BalanceQuantity: -100 })), "Quebra: 100 kg.");
	assert.strictEqual(balanceExplanation(summary({ InvoiceExcessQuantity: 2000, BalanceQuantity: -2000 })),
		"NF acima do expedido: 2.000 kg.");
	assert.strictEqual(balanceExplanation(summary({ InvoiceExcessQuantity: 0, BalanceQuantity: 0 })), "");
});

QUnit.test("balanceExplanation: sem apuração mostra só o excesso", function (assert) {
	assert.strictEqual(balanceExplanation(summary({ InvoiceExcessQuantity: 2000, BalanceQuantity: null })),
		"NF acima do expedido: 2.000 kg.");
	assert.strictEqual(balanceExplanation(summary({ InvoiceExcessQuantity: 0, BalanceQuantity: null })), "");
});

QUnit.test("balanceExplanation: quebra com casas decimais em pt-BR", function (assert) {
	assert.strictEqual(balanceExplanation(summary({ InvoiceExcessQuantity: 0, BalanceQuantity: -1234.5 })),
		"Quebra: 1.234,5 kg.");
});

QUnit.test("unassessedText: 0, 1 e 7 notas", function (assert) {
	assert.strictEqual(unassessedText(summary({ UnassessedCount: 0, UnassessedQuantity: 0, UnassessedAmount: 0 })), "");
	assert.strictEqual(unassessedText(summary({ UnassessedCount: 1, UnassessedQuantity: 1000, UnassessedAmount: 2000 })),
		"Sem apuração: 1 NF, 1.000 kg, R$ 2.000,00");
	assert.strictEqual(unassessedText(summary({ UnassessedCount: 7, UnassessedQuantity: 7000, UnassessedAmount: 14000 })),
		"Sem apuração: 7 NFs, 7.000 kg, R$ 14.000,00");
});

QUnit.test("assessmentText: nome do enum e número", function (assert) {
	assert.strictEqual(assessmentText("None"), "Sem apuração");
	assert.strictEqual(assessmentText("Provisional"), "Provisória");
	assert.strictEqual(assessmentText("Final"), "Definitiva");
	assert.strictEqual(assessmentText(undefined), "Sem apuração");
});

QUnit.test("linkStatusText e linkKindText", function (assert) {
	assert.strictEqual(linkStatusText("Pending"), "Pendente");
	assert.strictEqual(linkStatusText("Active"), "Ativo");
	assert.strictEqual(linkStatusText("Reversed"), "Estornado");
	assert.strictEqual(linkKindText("Invoice"), "Normal");
	assert.strictEqual(linkKindText("Return"), "Devolução");
});

QUnit.module("FiscalCoverageHelpers - normalização");

QUnit.test("PascalCase e camelCase dão o mesmo resumo", function (assert) {
	const pascal = {
		Enabled: true, StartDate: "2026-12-01T00:00:00", HasOlderDeliveries: false, Assessment: "Provisional",
		InvoicedQuantity: 40000, InvoicedAmount: 80000, AuthorizedCount: 1, PendingCount: 0, ShippedQuantity: 38000,
		DischargedQuantity: 37920, CheckedQuantity: null as number, RealQuantity: 37920, RealAmount: 75840, FiscalQuantity: 40000,
		FiscalAmount: 80000, BalanceQuantity: -2080, BalanceAmount: -4160, MissingPrice: false, UnitWarning: null as string,
		WithinTolerance: false, InvoiceExcessQuantity: 2000, UnassessedCount: 0, UnassessedQuantity: 0, UnassessedAmount: 0,
		Links: [{ Key: "k1", SalesInvoiceKey: "s1", InvoiceNumber: "000123", TaxDocumentNumber: "198300", ContractCode: "CV000045",
			Kind: "Invoice", Status: "Active", NfeStatus: "Authorized", Quantity: 40000, Amount: 80000 }],
	};
	const camel = {
		enabled: true, startDate: "2026-12-01T00:00:00", hasOlderDeliveries: false, assessment: 1,
		invoicedQuantity: 40000, invoicedAmount: 80000, authorizedCount: 1, pendingCount: 0, shippedQuantity: 38000,
		dischargedQuantity: 37920, checkedQuantity: null as number, realQuantity: 37920, realAmount: 75840, fiscalQuantity: 40000,
		fiscalAmount: 80000, balanceQuantity: -2080, balanceAmount: -4160, missingPrice: false, unitWarning: null as string,
		withinTolerance: false, invoiceExcessQuantity: 2000, unassessedCount: 0, unassessedQuantity: 0, unassessedAmount: 0,
		links: [{ key: "k1", salesInvoiceKey: "s1", invoiceNumber: "000123", taxDocumentNumber: "198300", contractCode: "CV000045",
			kind: "Invoice", status: "Active", nfeStatus: "Authorized", quantity: 40000, amount: 80000 }],
	};
	const a = normalizeCoverage(pascal);
	const b = normalizeCoverage(camel);
	assert.deepEqual(a, b);
	assert.strictEqual(a.Assessment, "Provisional", "enum como número vira o nome");
	assert.strictEqual(a.CheckedQuantity, null, "nulo continua nulo (sem conferência)");
	assert.strictEqual(a.DischargedQuantity, 37920);
	assert.strictEqual(a.Links.length, 1);
	assert.strictEqual(a.Links[0].TaxDocumentNumber, "198300");
	assert.strictEqual(a.Links[0].Quantity, 40000);
	assert.strictEqual(a.UnitWarning, "");
});

QUnit.test("decimal em texto vira número; resposta vazia vira cobertura desligada", function (assert) {
	const s = normalizeCoverage({ Enabled: true, InvoicedQuantity: "40000.000", BalanceQuantity: "-2100.000" });
	assert.strictEqual(s.InvoicedQuantity, 40000);
	assert.strictEqual(s.BalanceQuantity, -2100);
	const empty = normalizeCoverage(undefined);
	assert.strictEqual(empty.Enabled, false);
	assert.deepEqual(empty.Links, []);
	assert.strictEqual(empty.Assessment, "None");
});

QUnit.test("opções nos dois formatos; vazio = tudo desligado", function (assert) {
	const expected = { Enabled: true, AdvanceBillingEnabled: true, StartDate: "2026-12-01", CanManage: false };
	assert.deepEqual(normalizeCoverageOptions(
		{ Enabled: true, AdvanceBillingEnabled: true, StartDate: "2026-12-01T00:00:00", CanManage: false }), expected);
	assert.deepEqual(normalizeCoverageOptions(
		{ enabled: true, advanceBillingEnabled: true, startDate: "2026-12-01", canManage: false }), expected);
	assert.deepEqual(normalizeCoverageOptions(null),
		{ Enabled: false, AdvanceBillingEnabled: false, StartDate: null, CanManage: false });
});

QUnit.module("FiscalCoverageHelpers - quadro");

QUnit.test("coverageBoard: exemplo do desenho", function (assert) {
	const rows = coverageBoard(summary({ DischargedQuantity: 37920 }));
	assert.deepEqual(rows.map(r => r.Label), ["Faturado", "Expedido", "Descarregado", "Conferido", "Real", "Fiscal", "Saldo"]);
	assert.strictEqual(rows[0].Note, "1 NF autorizada, 0 pendentes");
	assert.strictEqual(rows[2].Quantity, 37920);
	assert.strictEqual(rows[4].Amount, 75800);
	assert.strictEqual(rows[6].Quantity, -2100);
	assert.strictEqual(rows[6].State, "Error", "fora da tolerância");
	assert.strictEqual(rows[6].Note, "NF acima do expedido: 2.000 kg. Quebra: 100 kg.");
});

QUnit.test("coverageBoard: sem apuração, saldo vazio e sem erro; sem preço avisa", function (assert) {
	const rows = coverageBoard(summary({
		BalanceQuantity: null, BalanceAmount: null, RealQuantity: null, RealAmount: null, CheckedQuantity: null as number,
		MissingPrice: true, AuthorizedCount: 2, PendingCount: 1,
	}));
	assert.strictEqual(rows[0].Note, "2 NFs autorizadas, 1 pendente");
	assert.strictEqual(rows[3].Quantity, null);
	assert.strictEqual(rows[4].Note, "sem preço em R$");
	assert.strictEqual(rows[6].Quantity, null);
	assert.strictEqual(rows[6].State, "None");
});

QUnit.module("FiscalCoverageHelpers - NF antecipada possível (pré-checagem do desvincular)");

QUnit.test("mayHaveAdvanceNote: só com a cobertura ligada e um sinal da NF antecipada", function (assert) {
	assert.strictEqual(mayHaveAdvanceNote(true, "AdvanceInvoiced", 0, false), true, "Faturada antecipada");
	assert.strictEqual(mayHaveAdvanceNote(true, "Invoiced", 2000, false), true, "NF acima do expedido");
	assert.strictEqual(mayHaveAdvanceNote(true, "Invoiced", 0, true), true, "nota antecipada viva na lista");
	assert.strictEqual(mayHaveAdvanceNote(true, "Invoiced", 0, false), false, "sem sinal: trava de hoje");
	assert.strictEqual(mayHaveAdvanceNote(true, "Invoiced", 0.0005, false), false, "abaixo da tolerância");
	assert.strictEqual(mayHaveAdvanceNote(false, "Invoiced", 2000, true), false, "cobertura desligada");
});
