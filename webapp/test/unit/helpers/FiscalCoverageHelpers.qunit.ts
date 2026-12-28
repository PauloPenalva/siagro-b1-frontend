import {
	normalizeCoverage, normalizeCoverageOptions, canBillLoad, acceptsShipments, balanceExplanation, unassessedText,
	assessmentText, linkStatusText, linkKindText, coverageBoard, mayHaveAdvanceNote, FiscalCoverageSummary,
	FiscalCoverageDelivery, NfeCancellationWarning, normalizeCancellationWarning, cancellationWarningLines,
	cancellationBlocked, startDateNotice, contractCoverageView, invoiceCoverageView, loadCoverageView, parseBrNumber,
	linkLimits, suggestLink, validateLink, linkLimitText, proportionalLinkAmount, coverageModelData, COVERAGE_OFF, linkableCoverageDeliveries, isAdvanceBilling,
	adjustmentAllocateSeed, canReverseCoverageLink,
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
	assert.strictEqual(linkKindText("Complement"), "Complemento");
	assert.strictEqual(linkKindText("FiscalReturn"), "Devolução fiscal");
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
	const expected = { Enabled: true, AdvanceBillingEnabled: true, StartDate: "2026-12-01", CanManage: false, AdjustmentsEnabled: true, CanManageAdjustments: true, PurchaseEnabled: false,
		FutureDeliveryMotherUsageCode: null as number, FutureDeliveryRemittanceUsageCode: null as number };
	assert.deepEqual(normalizeCoverageOptions(
		{ Enabled: true, AdvanceBillingEnabled: true, StartDate: "2026-12-01T00:00:00", CanManage: false, AdjustmentsEnabled: true, CanManageAdjustments: true }), expected);
	assert.deepEqual(normalizeCoverageOptions(
		{ enabled: true, advanceBillingEnabled: true, startDate: "2026-12-01", canManage: false, adjustmentsEnabled: true, canManageAdjustments: true }), expected);
	assert.deepEqual(normalizeCoverageOptions(null),
		{ Enabled: false, AdvanceBillingEnabled: false, StartDate: null, CanManage: false, AdjustmentsEnabled: false, CanManageAdjustments: false, PurchaseEnabled: false,
			FutureDeliveryMotherUsageCode: null, FutureDeliveryRemittanceUsageCode: null });
});

QUnit.module("FiscalCoverageHelpers - quadro");

QUnit.test("coverageBoard: exemplo do desenho", function (assert) {
	const rows = coverageBoard(summary({ DischargedQuantity: 37920 }), true);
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

QUnit.module("FiscalCoverageHelpers - aviso de cancelamento (§8)");

function warning(overrides: Partial<NfeCancellationWarning> = {}): NfeCancellationWarning {
	return {
		...normalizeCancellationWarning({
			AuthorizedAt: "2026-12-16T08:00:00", HoursSinceAuthorization: 30, DeadlineHours: 24, PastDeadline: true,
			LoadShipped: false, LoadDischarged: false, Text: "Confira com o fiscal antes de cancelar.", Dependents: [],
		}),
		...overrides,
	};
}

QUnit.test("cancellationWarningLines: autorizada há 30 horas, prazo de 24 passou, texto configurado", function (assert) {
	assert.deepEqual(cancellationWarningLines(warning()), [
		"NF autorizada há 30 horas. O prazo regular é de 24 horas e já passou.",
		"Confira com o fiscal antes de cancelar.",
	]);
});

QUnit.test("cancellationWarningLines: dentro do prazo não diz que passou", function (assert) {
	const lines = cancellationWarningLines(warning({ HoursSinceAuthorization: 1, PastDeadline: false }));
	assert.strictEqual(lines[0], "NF autorizada há 1 hora. O prazo regular é de 24 horas.");
});

QUnit.test("cancellationWarningLines: mercadoria saiu ou foi descarregada", function (assert) {
	assert.deepEqual(cancellationWarningLines(warning({ LoadShipped: true })).slice(1, 2), ["A mercadoria já saiu."]);
	assert.deepEqual(cancellationWarningLines(warning({ LoadShipped: true, LoadDischarged: true })).slice(1, 2),
		["A mercadoria já foi descarregada."], "descarregada substitui a saída");
});

QUnit.test("cancellationWarningLines: dependentes listados por último; cancellationBlocked", function (assert) {
	const w = warning({ Dependents: ["devolução 000123 (Confirmada)", "devolução 000124 (Pendente)"] });
	const lines = cancellationWarningLines(w);
	assert.strictEqual(lines[lines.length - 1],
		"Cancele antes os documentos dependentes: devolução 000123 (Confirmada), devolução 000124 (Pendente).");
	assert.strictEqual(cancellationBlocked(w), true);
	assert.strictEqual(cancellationBlocked(warning()), false);
	assert.strictEqual(cancellationBlocked(null), false, "sem aviso não bloqueia");
});

QUnit.test("cancellationWarningLines: sem autorização, só o texto; aviso vazio, nada", function (assert) {
	assert.deepEqual(cancellationWarningLines(warning({ AuthorizedAt: null, HoursSinceAuthorization: null, PastDeadline: false })),
		["Confira com o fiscal antes de cancelar."]);
	assert.deepEqual(cancellationWarningLines(normalizeCancellationWarning({})), [], "cobertura desligada: DTO vazio");
	assert.deepEqual(cancellationWarningLines(null), [], "falha na consulta: sem aviso");
});

QUnit.test("cancellationWarningLines: ajustes fiscais estornados (valores com sinal) e volta a ratear", function (assert) {
	const w = warning({});
	const withLinks = {
		...w,
		...normalizeCancellationWarning({
			text: "Confira.", reversedAdjustmentLinks: [
				{ document: "complemento 000123", quantity: 1000, amount: 200 },
				{ document: "devolução fiscal 000124", quantity: -500, amount: -100.5 },
			],
		}),
	};
	assert.deepEqual(withLinks.ReversedAdjustmentLinks, [
		{ Document: "complemento 000123", Quantity: 1000, Amount: 200 },
		{ Document: "devolução fiscal 000124", Quantity: -500, Amount: -100.5 },
	]);
	assert.deepEqual(cancellationWarningLines(withLinks), [
		"Confira.",
		"Estes rateios de ajustes fiscais serão estornados e os documentos voltam a \"a ratear\": "
		+ "complemento 000123 (1.000 kg, R$ 200,00); devolução fiscal 000124 (-500 kg, R$ -100,50).",
	]);
	assert.deepEqual(normalizeCancellationWarning({}).ReversedAdjustmentLinks, [], "sem lista: vazio");
	assert.strictEqual(cancellationBlocked(withLinks), false, "só informa, não bloqueia");
});

QUnit.test("normalizeCancellationWarning: camelCase e envelope de valor", function (assert) {
	const w = normalizeCancellationWarning({
		hoursSinceAuthorization: 30, deadlineHours: 24, pastDeadline: true, loadShipped: true, loadDischarged: false,
		text: "x", dependents: ["devolução 1 (Pendente)"],
	});
	assert.strictEqual(w.HoursSinceAuthorization, 30);
	assert.strictEqual(w.PastDeadline, true);
	assert.deepEqual(w.Dependents, ["devolução 1 (Pendente)"]);
	assert.strictEqual(normalizeCancellationWarning({ HoursSinceAuthorization: null }).HoursSinceAuthorization, null);
	assert.strictEqual(normalizeCancellationWarning({ value: { HoursSinceAuthorization: 5 } }).HoursSinceAuthorization, 5,
		"envelope { value } do formatador");
});

QUnit.module("FiscalCoverageHelpers - contrato e documento (§9, §5.4)");

QUnit.test("startDateNotice: data em dd/mm/aaaa; sem data, vazio", function (assert) {
	assert.strictEqual(startDateNotice("2026-12-01"), "Entregas anteriores a 01/12/2026 não entram.");
	assert.strictEqual(startDateNotice("2026-12-01T00:00:00"), "Entregas anteriores a 01/12/2026 não entram.");
	assert.strictEqual(startDateNotice(null), "");
});

QUnit.test("contractCoverageView: Real, Fiscal e Saldo; sem apuração; aviso de entregas anteriores", function (assert) {
	const view = contractCoverageView(summary({
		StartDate: "2026-12-01", HasOlderDeliveries: true, UnassessedCount: 1, UnassessedQuantity: 1000,
		UnassessedAmount: 2000, MissingPrice: true,
	}));
	assert.deepEqual(view.Board.map(r => r.Label), ["Real", "Fiscal", "Saldo"]);
	assert.strictEqual(view.Board[0].Note, "sem preço em R$");
	assert.strictEqual(view.UnassessedText, "Sem apuração: 1 NF, 1.000 kg, R$ 2.000,00");
	assert.strictEqual(view.OlderText, "Entregas anteriores a 01/12/2026 não entram.");
	assert.strictEqual(contractCoverageView(summary({ StartDate: "2026-12-01" })).OlderText, "",
		"sem entrega anterior, sem aviso");
});

QUnit.test("contractCoverageView e invoiceCoverageView vazios: nada de zeros", function (assert) {
	assert.deepEqual(contractCoverageView(null),
		{ Board: [], UnassessedText: "", OlderText: "", Deliveries: [], AccountingAdjustments: [] });
	assert.deepEqual(invoiceCoverageView(null),
		{ CurrentLinks: [], ReversedLinks: [], Lines: [], HasPendingLink: false, UnitWarning: "",
			IsAdjustment: false, AdjustmentKind: "", AdjustmentText: "", AllocatableLines: 0, HasAccountingAdjustment: false });
});

QUnit.test("invoiceCoverageView: vigentes separados dos estornados, saldo da linha, número da entrega", function (assert) {
	const s = normalizeCoverage({
		Enabled: true,
		Links: [
			{ Key: "a", DeliveryItemKey: "d1", Status: "Active", Quantity: 30000, Amount: 60000 },
			{ Key: "b", DeliveryItemKey: "d1", Status: "Reversed", Quantity: 10000, Amount: 20000,
				ReversedBy: "maria", ReversedAt: "2026-12-17T10:00:00", ReversalReason: "NF cancelada" },
			{ Key: "c", DeliveryItemKey: "d2", Status: "Pending", Quantity: 5000, Amount: 10000 },
		],
		Deliveries: [{ DeliveryItemKey: "d1", InvoiceNumber: "000100", LoadCode: "CG01" },
			{ DeliveryItemKey: "d2", InvoiceNumber: "000101" }],
		LineBalances: [
			{ SalesInvoiceItemKey: "i1", ItemCode: "SOJA", LineQuantity: 40000, LineAmount: 80000, LinkedQuantity: 35000, LinkedAmount: 70000 },
			{ SalesInvoiceItemKey: "i2", ItemCode: "MILHO", LineQuantity: 1000, LineAmount: 500, LinkedQuantity: 1000, LinkedAmount: 500 },
		],
	});
	const view = invoiceCoverageView(s);
	assert.deepEqual(view.CurrentLinks.map(l => l.Key), ["a", "c"]);
	assert.deepEqual(view.ReversedLinks.map(l => l.Key), ["b"]);
	assert.strictEqual(view.ReversedLinks[0].ReversalReason, "NF cancelada");
	assert.strictEqual(view.CurrentLinks[0].DeliveryNumber, "000100");
	assert.strictEqual(view.CurrentLinks[1].DeliveryNumber, "000101");
	assert.strictEqual(view.HasPendingLink, true);
	assert.strictEqual(view.Lines[0].RemainingQuantity, 5000);
	assert.strictEqual(view.Lines[0].RemainingAmount, 10000);
	assert.strictEqual(view.Lines[0].CanLink, true);
	assert.strictEqual(view.Lines[1].CanLink, false, "linha toda vinculada");
});

QUnit.module("FiscalCoverageHelpers - vincular saldo (§5.4)");

const line = { SalesInvoiceItemKey: "i1", ItemCode: "SOJA", ItemName: "Soja", LineQuantity: 40000, LineAmount: 80000,
	LinkedQuantity: 30000, LinkedAmount: 60000,
	RemainingQuantity: 0, RemainingAmount: 0, ValueOnly: false };

function delivery(balanceQuantity: number, balanceAmount: number): FiscalCoverageDelivery {
	return { ...normalizeCoverage({ Deliveries: [{ DeliveryItemKey: "d1", SalesContractKey: "c1" }] }).Deliveries[0],
		BalanceQuantity: balanceQuantity, BalanceAmount: balanceAmount };
}

QUnit.test("parseBrNumber: pt-BR com milhar e vírgula; vazio nulo; inválido NaN", function (assert) {
	assert.strictEqual(parseBrNumber("1.234,567"), 1234.567);
	assert.strictEqual(parseBrNumber("1500"), 1500);
	assert.strictEqual(parseBrNumber("1.500"), 1500, "ponto é milhar");
	assert.strictEqual(parseBrNumber(" 80.000,00 "), 80000);
	assert.strictEqual(parseBrNumber(""), null);
	assert.ok(Number.isNaN(parseBrNumber("4.25")), "ponto decimal não é pt-BR");
	assert.ok(Number.isNaN(parseBrNumber("abc")));
});

QUnit.test("linkLimits: o menor entre o saldo da linha e o que falta na entrega", function (assert) {
	assert.deepEqual(linkLimits(line, delivery(4000, 8000)),
		{ LineQuantity: 10000, LineAmount: 20000, LackQuantity: 4000, LackAmount: 8000, MaxQuantity: 4000, MaxAmount: 8000,
			Restores: false, RestoreQuantity: 0, RestoreAmount: 0 });
	assert.deepEqual(linkLimits(line, delivery(-100, -200)).MaxQuantity, 0, "entrega já coberta não pede mais");
	const unknown = linkLimits(line, delivery(null, null));
	assert.strictEqual(unknown.LackQuantity, null, "sem apuração: falta desconhecida");
	assert.strictEqual(unknown.MaxQuantity, 10000, "vale só o saldo da linha");
	assert.strictEqual(unknown.MaxAmount, 20000);
});

QUnit.test("suggestLink: o limite em kg e o R$ proporcional, também limitado", function (assert) {
	assert.deepEqual(suggestLink(linkLimits(line, delivery(4000, 8000))), { Quantity: 4000, Amount: 8000 });
	assert.deepEqual(suggestLink(linkLimits(line, delivery(null, null))), { Quantity: 10000, Amount: 20000 });
	assert.deepEqual(suggestLink(linkLimits(line, delivery(2500, null))), { Quantity: 2500, Amount: 5000 },
		"sem preço: R$ pela proporção da linha");
});

QUnit.test("validateLink: mensagens em pt-BR", function (assert) {
	const limits = linkLimits(line, delivery(4000, 8000));
	assert.strictEqual(validateLink("4.000", "8.000,00", limits), "");
	assert.strictEqual(validateLink("0", "10", limits), "Informe kg e valor maiores que zero.");
	assert.strictEqual(validateLink("", "10", limits), "Informe kg e valor maiores que zero.");
	assert.strictEqual(validateLink("4.25", "10", limits), "Número inválido: use o formato 1.234,56.");
	assert.strictEqual(validateLink("4.000,5", "10", limits),
		"O kg passa do que falta de NF na entrega (4.000 kg).");
	assert.strictEqual(validateLink("4.000", "8.000,01", limits),
		"O valor passa do que falta de NF na entrega (R$ 8.000,00).");
	const lineOnly = linkLimits(line, delivery(null, null));
	assert.strictEqual(validateLink("10.001", "10", lineOnly), "O kg passa do saldo da linha da NF (10.000 kg).");
	assert.strictEqual(validateLink("10", "20.000,01", lineOnly), "O valor passa do saldo da linha da NF (R$ 20.000,00).");
	assert.strictEqual(validateLink("1", "1", linkLimits(line, delivery(0, 0))),
		"Esta entrega não tem falta de NF a cobrir.");
});

/**
 * Conferência real de 21/12/2026 (correção 3, revisão I2): NF antecipada de 40.000 kg, carga expediu 38.000 (ticket
 * 37.920), vínculo estornado à mão. Recompor na mesma entrega: o teto é min(saldo da linha, max(falta, a recompor)).
 */
function restoring(balanceQuantity: number, balanceAmount: number, restorableQuantity: number,
	restorableAmount: number): FiscalCoverageDelivery {
	return { ...delivery(balanceQuantity, balanceAmount), RestoresReversedLink: restorableQuantity > 0,
		RestorableQuantity: restorableQuantity, RestorableAmount: restorableAmount };
}

const freeLine = { ...line, LinkedQuantity: 0, LinkedAmount: 0 };

QUnit.test("normalizeCoverage: lê a marca e o quanto há a recompor da entrega (ausente = nada)", function (assert) {
	const deliveries = normalizeCoverage({ Deliveries: [
		{ DeliveryItemKey: "d1", RestoresReversedLink: true, RestorableQuantity: "20000.000", RestorableAmount: 40000 },
		{ DeliveryItemKey: "d2" }] }).Deliveries;
	assert.deepEqual([deliveries[0].RestoresReversedLink, deliveries[0].RestorableQuantity, deliveries[0].RestorableAmount],
		[true, 20000, 40000]);
	assert.deepEqual([deliveries[1].RestoresReversedLink, deliveries[1].RestorableQuantity, deliveries[1].RestorableAmount],
		[false, 0, 0]);
});

QUnit.test("linkLimits: recompor o vínculo estornado leva o teto ao maior entre a falta e o que há a recompor", function (assert) {
	const limits = linkLimits(freeLine, restoring(37920, 75840, 40000, 80000));
	assert.strictEqual(limits.MaxQuantity, 40000, "não 37.920: a NF inteira volta a ser vinculada");
	assert.strictEqual(limits.MaxAmount, 80000);
	assert.strictEqual(limits.LackQuantity, 37920, "a falta continua informada");
	assert.strictEqual(limits.Restores, true);
	assert.deepEqual(suggestLink(limits), { Quantity: 40000, Amount: 80000 });
	assert.strictEqual(validateLink("40.000", "80.000,00", limits), "");
	assert.strictEqual(validateLink("40.000,5", "10", limits), "O kg passa do saldo da linha da NF (40.000 kg).");
	assert.strictEqual(linkLimitText(limits),
		"Máximo nesta entrega: 40.000 kg e R$ 80.000,00. Recompõe o vínculo estornado desta NF na entrega (40.000 kg a recompor).");
});

QUnit.test("linkLimits: o que há a recompor limita mesmo com saldo na linha (20.000 em cada contrato)", function (assert) {
	const limits = linkLimits(freeLine, restoring(0, 0, 20000, 40000));
	assert.strictEqual(limits.MaxQuantity, 20000);
	assert.strictEqual(limits.MaxAmount, 40000);
	assert.strictEqual(validateLink("20.000", "40.000,00", limits), "");
	assert.strictEqual(validateLink("20.000,5", "10", limits),
		"O kg passa do maior entre o que falta de NF na entrega e o vínculo estornado a recompor (20.000 kg).");
	assert.strictEqual(validateLink("10", "40.000,01", limits),
		"O valor passa do maior entre o que falta de NF na entrega e o vínculo estornado a recompor (R$ 40.000,00).");
});

QUnit.test("linkLimits: já recomposto (nada a recompor), volta a valer só a falta da entrega", function (assert) {
	const limits = linkLimits(freeLine, restoring(0, 0, 0, 0));
	assert.strictEqual(limits.Restores, false);
	assert.strictEqual(limits.MaxQuantity, 0);
	assert.strictEqual(validateLink("1", "1", limits), "Esta entrega não tem falta de NF a cobrir.");
});

QUnit.test("linkableCoverageDeliveries: a entrega já coberta continua oferecida enquanto há o que recompor", function (assert) {
	const offered = linkableCoverageDeliveries(freeLine, [delivery(0, 0), { ...restoring(0, 0, 2000, 4000), DeliveryItemKey: "d2" },
		{ ...restoring(0, 0, 0, 0), DeliveryItemKey: "d3" }]);
	assert.deepEqual(offered.map(d => d.DeliveryItemKey), ["d2"]);
	assert.strictEqual(validateLink("2.000", "4.000,00", linkLimits(freeLine, restoring(0, 0, 2000, 4000))), "");
});

QUnit.test("linkLimitText: o texto de sempre fora da recomposição", function (assert) {
	assert.strictEqual(linkLimitText(linkLimits(line, delivery(4000, 8000))), "Máximo nesta entrega: 4.000 kg e R$ 8.000,00.");
	assert.strictEqual(linkLimitText(linkLimits(line, delivery(null, null))),
		"Máximo nesta entrega: 10.000 kg e R$ 20.000,00. A falta da entrega não é conhecida (sem apuração ou sem preço): vale o saldo da linha.");
});

/**
 * Conferência real de 21/12/2026 (P2): saldo da linha de 30.000 kg / R$ 59.499,99; digitado 20.000 kg, o R$ ficou cheio.
 * O R$ segue o kg na proporção do saldo da linha; o saldo inteiro leva o R$ inteiro.
 */
const realLine = { ...line, LineQuantity: 30000, LineAmount: 59499.99, LinkedQuantity: 0, LinkedAmount: 0 };

QUnit.test("proportionalLinkAmount: R$ na proporção do saldo da linha; saldo inteiro leva o R$ inteiro", function (assert) {
	const limits = linkLimits(realLine, delivery(null, null));
	assert.strictEqual(proportionalLinkAmount(limits, "20.000"), 39666.66);
	assert.strictEqual(proportionalLinkAmount(limits, "30.000"), 59499.99, "sem perder centavo");
	assert.strictEqual(proportionalLinkAmount(limits, "10.000"), 19833.33);
	assert.strictEqual(proportionalLinkAmount(limits, ""), null, "kg vazio: não recalcula");
	assert.strictEqual(proportionalLinkAmount(limits, "abc"), null, "kg inválido: não recalcula");
});

QUnit.test("validateLink: R$ fora da proporção do kg avisa com o valor esperado", function (assert) {
	const limits = linkLimits(realLine, delivery(null, null));
	assert.strictEqual(validateLink("20.000", "59.499,99", limits),
		"O valor não corresponde a 20.000 kg desta linha. Esperado: R$ 39.666,66.");
	assert.strictEqual(validateLink("20.000", "39.666,66", limits), "");
	assert.strictEqual(validateLink("20.000", "39.666,67", limits), "", "1 centavo de arredondamento passa");
	assert.strictEqual(validateLink("20.000", "39.666,68", limits),
		"O valor não corresponde a 20.000 kg desta linha. Esperado: R$ 39.666,66.");
	assert.strictEqual(validateLink("30.000", "59.499,99", limits), "");
});

QUnit.test("suggestLink: o kg cabe no R$ da falta, e o R$ continua proporcional", function (assert) {
	// Falta de 4.000 kg mas só R$ 7.000 (preço do contrato menor que o da NF): 3.500 kg × R$ 2 = R$ 7.000.
	assert.deepEqual(suggestLink(linkLimits(line, delivery(4000, 7000))), { Quantity: 3500, Amount: 7000 });
});

QUnit.module("FiscalCoverageHelpers - modelo da seção");

QUnit.test("coverageModelData: ligada nasce ocupada e sem dados; desligada, parada", function (assert) {
	const on = coverageModelData(normalizeCoverageOptions({ Enabled: true, CanManage: true }), contractCoverageView);
	assert.strictEqual(on.Loading, true);
	assert.strictEqual(on.Loaded, false);
	assert.strictEqual(on.Error, "");
	assert.strictEqual(on.CanManage, true);
	assert.deepEqual(on.Board, [], "nada de zeros enquanto lê");
	const off = coverageModelData(COVERAGE_OFF, loadCoverageView);
	assert.strictEqual(off.Loading, false);
	assert.strictEqual(off.Enabled, false);
});

QUnit.test("loadCoverageView: quadro e sem apuração da carga; vazio sem resumo", function (assert) {
	const view = loadCoverageView(summary());
	assert.strictEqual(view.Board.length, 7);
	assert.strictEqual(view.UnassessedText, "");
	assert.deepEqual(loadCoverageView(null),
		{ Board: [], UnassessedText: "", OlderText: "", CurrentLinks: [], HasAccountingAdjustment: false });
});

/* Revisão final (F-I1, F-M4, F-M5, F-M2). */

QUnit.module("FiscalCoverageHelpers - revisão final");

QUnit.test("F-I1: só a carga explica o Saldo; o contrato não tem o excesso da carga", function (assert) {
	const contract = contractCoverageView(summary({ BalanceQuantity: -2100, InvoiceExcessQuantity: 0 }));
	assert.strictEqual(contract.Board[2].Label, "Saldo");
	assert.strictEqual(contract.Board[2].Quantity, -2100);
	assert.strictEqual(contract.Board[2].Note, "", "nada de \"Quebra: 2.100 kg\" no contrato");

	const load = loadCoverageView(summary());
	assert.strictEqual(load.Board[6].Note, "NF acima do expedido: 2.000 kg. Quebra: 100 kg.", "a carga explica");

	assert.strictEqual(coverageBoard(summary())[6].Note, "", "sem pedir, o quadro não explica");
	assert.strictEqual(coverageBoard(summary(), true)[6].Note, "NF acima do expedido: 2.000 kg. Quebra: 100 kg.");
});

QUnit.test("F-M4: a tabela de vínculos da carga mostra só os vigentes", function (assert) {
	const s = normalizeCoverage({
		Enabled: true,
		Links: [
			{ Key: "a", Status: "Active", Quantity: 30000 },
			{ Key: "b", Status: "Reversed", Quantity: 10000 },
			{ Key: "c", Status: "Pending", Quantity: 10000 },
		],
	});
	assert.deepEqual(loadCoverageView(s).CurrentLinks.map(l => l.Key), ["a", "c"]);
});

QUnit.test("F-M5: a carga avisa as entregas anteriores com o mesmo texto do contrato", function (assert) {
	const s = summary({ StartDate: "2026-12-01", HasOlderDeliveries: true });
	assert.strictEqual(loadCoverageView(s).OlderText, "Entregas anteriores a 01/12/2026 não entram.");
	assert.strictEqual(loadCoverageView(s).OlderText, contractCoverageView(s).OlderText);
	assert.strictEqual(loadCoverageView(summary({ StartDate: "2026-12-01" })).OlderText, "");
});

QUnit.test("F-M2: isAdvanceBilling, a mesma regra do Faturar antecipado", function (assert) {
	assert.strictEqual(isAdvanceBilling("Normal", "Planned", true), true);
	assert.strictEqual(isAdvanceBilling("Normal", "AdvanceInvoiced", true), true);
	assert.strictEqual(isAdvanceBilling("Normal", "Planned", false), false, "chave desligada");
	assert.strictEqual(isAdvanceBilling("Removal", "Planned", true), false, "Remoção");
	assert.strictEqual(isAdvanceBilling("Normal", "Open", true), false, "Carregada fatura pelo saldo");
});

QUnit.test("linkableCoverageDeliveries: entrega sem falta não é oferecida; falta desconhecida é", function (assert) {
	const rows = linkableCoverageDeliveries(line, [
		{ ...delivery(4000, 8000), DeliveryItemKey: "falta" },
		{ ...delivery(0, 0), DeliveryItemKey: "coberta" },
		{ ...delivery(-100, -200), DeliveryItemKey: "acima" },
		{ ...delivery(null, null), DeliveryItemKey: "sem-apuracao" },
	]);
	assert.deepEqual(rows.map(r => r.DeliveryItemKey), ["falta", "sem-apuracao"]);
	assert.strictEqual(rows[0].LackQuantity, 4000);
	assert.strictEqual(rows[0].LackAmount, 8000);
	assert.strictEqual(rows[1].LackQuantity, null, "desconhecida fica vazia");
});

QUnit.test("linha do documento de ajuste traz o que falta ratear e se é só de valor", function (assert) {
	const s = normalizeCoverage({ lineBalances: [{ salesInvoiceItemKey: "i", remainingQuantity: 12.5, remainingAmount: 30, valueOnly: true }] });
	assert.strictEqual(s.LineBalances[0].RemainingQuantity, 12.5);
	assert.strictEqual(s.LineBalances[0].RemainingAmount, 30);
	assert.strictEqual(s.LineBalances[0].ValueOnly, true);
	assert.strictEqual(normalizeCoverage({ lineBalances: [{}] }).LineBalances[0].ValueOnly, false);
});

QUnit.module("FiscalCoverageHelpers - documento de ajuste (GAC-1226, T15)");

/** Complemento de 1.000 kg / R$ 200: 400 kg e R$ 80 já rateados, o resto a ratear (valores do servidor). */
function adjustmentSummary(kind = "Complement", extra: Record<string, unknown> = {}): FiscalCoverageSummary {
	return normalizeCoverage({
		Enabled: true, IsAdjustment: true, AdjustmentKind: kind, AdjustmentQuantity: 400, AdjustmentAmount: 80,
		Links: [
			{ Key: "a", DeliveryItemKey: "d1", Kind: kind, IsAdjustment: true, Status: "Active", Quantity: 400, Amount: 80 },
			{ Key: "b", DeliveryItemKey: "d1", Kind: kind, IsAdjustment: true, Status: "Reversed", Quantity: 100, Amount: 20 },
		],
		Deliveries: [{ DeliveryItemKey: "d1", InvoiceNumber: "000100" }],
		LineBalances: [{
			SalesInvoiceItemKey: "i1", ItemCode: "SOJA", LineQuantity: 1000, LineAmount: 200, LinkedQuantity: 400,
			LinkedAmount: 80, RemainingQuantity: 600, RemainingAmount: 120, ValueOnly: false,
		}],
		...extra,
	});
}

QUnit.test("normalizeCoverage lê o tipo do ajuste e as flags do vínculo, em Pascal ou camel", function (assert) {
	const s = adjustmentSummary("FiscalReturn");
	assert.strictEqual(s.IsAdjustment, true);
	assert.strictEqual(s.AdjustmentKind, "FiscalReturn");
	assert.strictEqual(s.AdjustmentQuantity, 400);
	assert.strictEqual(s.AdjustmentAmount, 80);
	assert.strictEqual(s.Links[0].IsAdjustment, true);

	const camel = normalizeCoverage({ enabled: true, isAdjustment: true, adjustmentKind: "Complement", links: [{ isAdjustment: true }] });
	assert.strictEqual(camel.IsAdjustment, true);
	assert.strictEqual(camel.AdjustmentKind, "Complement");
	assert.strictEqual(camel.Links[0].IsAdjustment, true);

	const normal = normalizeCoverage({ Enabled: true });
	assert.strictEqual(normal.IsAdjustment, false, "documento normal");
	assert.strictEqual(normal.AdjustmentKind, "", "sem tipo");
});

QUnit.test("invoiceCoverageView de ajuste: 'a ratear' é o do servidor e a linha não vincula", function (assert) {
	const view = invoiceCoverageView(adjustmentSummary());
	assert.strictEqual(view.IsAdjustment, true);
	assert.strictEqual(view.AdjustmentKind, "Complement");
	assert.strictEqual(view.AdjustmentText, "Complemento");
	assert.strictEqual(view.Lines[0].RemainingQuantity, 600, "kg a ratear vem do servidor");
	assert.strictEqual(view.Lines[0].RemainingAmount, 120, "R$ a ratear vem do servidor");
	assert.strictEqual(view.Lines[0].CanLink, false, "ajuste não usa o 'Vincular saldo' da NF normal");
	assert.strictEqual(view.AllocatableLines, 1);
	assert.deepEqual(view.ReversedLinks.map(l => l.Key), ["b"]);
});

QUnit.test("invoiceCoverageView de ajuste: devolução fiscal rotulada; nada a ratear não conta como rateável", function (assert) {
	const done = adjustmentSummary("FiscalReturn", {
		LineBalances: [{ SalesInvoiceItemKey: "i1", LineQuantity: -1000, LineAmount: -200, LinkedQuantity: -1000,
			LinkedAmount: -200, RemainingQuantity: 0, RemainingAmount: 0, ValueOnly: false }],
	});
	const view = invoiceCoverageView(done);
	assert.strictEqual(view.AdjustmentText, "Devolução fiscal");
	assert.strictEqual(view.AllocatableLines, 0, "tudo rateado");
	assert.strictEqual(view.Lines[0].CanLink, false);
});

QUnit.test("invoiceCoverageView de documento normal: continua como no projeto 1", function (assert) {
	const view = invoiceCoverageView(normalizeCoverage({
		Enabled: true,
		LineBalances: [{ SalesInvoiceItemKey: "i1", LineQuantity: 40000, LineAmount: 80000, LinkedQuantity: 35000,
			LinkedAmount: 70000, RemainingQuantity: 123, RemainingAmount: 456 }],
	}));
	assert.strictEqual(view.IsAdjustment, false);
	assert.strictEqual(view.AdjustmentText, "");
	assert.strictEqual(view.Lines[0].RemainingQuantity, 5000, "conta do cliente, ignora o campo do servidor");
	assert.strictEqual(view.Lines[0].CanLink, true);
	assert.strictEqual(view.AllocatableLines, 0);
});

QUnit.test("adjustmentAllocateSeed: soma a ratear das linhas e carrega a marca de só valor", function (assert) {
	const s = adjustmentSummary("Complement", {
		LineBalances: [
			{ SalesInvoiceItemKey: "i1", RemainingQuantity: 600, RemainingAmount: 120, ValueOnly: false },
			{ SalesInvoiceItemKey: "i2", RemainingQuantity: 0.4, RemainingAmount: 0.3, ValueOnly: false },
		],
	});
	assert.deepEqual(adjustmentAllocateSeed(s), { remainingQuantity: 600.4, remainingAmount: 120.3, valueOnly: false });

	const valueOnly = adjustmentSummary("Complement", {
		LineBalances: [{ SalesInvoiceItemKey: "i1", RemainingQuantity: 0, RemainingAmount: 50, ValueOnly: true }],
	});
	assert.deepEqual(adjustmentAllocateSeed(valueOnly), { remainingQuantity: 0, remainingAmount: 50, valueOnly: true });

	assert.deepEqual(adjustmentAllocateSeed(null), { remainingQuantity: 0, remainingAmount: 0, valueOnly: false },
		"sem resumo: nada a ratear");
});

QUnit.test("canReverseCoverageLink: por vínculo, a permissão de ajustes só vale para o vínculo de ajuste", function (assert) {
	const onlyCoverage = { CanManage: true, CanManageAdjustments: false };
	const onlyAdjustments = { CanManage: false, CanManageAdjustments: true };
	assert.strictEqual(canReverseCoverageLink(true, onlyCoverage), false, "ajuste sem a permissão de ajustes");
	assert.strictEqual(canReverseCoverageLink(true, onlyAdjustments), true);
	assert.strictEqual(canReverseCoverageLink(false, onlyCoverage), true, "vínculo da NF normal: regra do projeto 1");
	assert.strictEqual(canReverseCoverageLink(false, onlyAdjustments), false, "permissão de ajustes não estorna vínculo normal");
	assert.strictEqual(canReverseCoverageLink(undefined, onlyCoverage), true, "sem a marca = vínculo normal");
});

QUnit.module("FiscalCoverageHelpers - parte B (devolução do cliente e ajuste contábil)");

QUnit.test("normalizeCoverage lê os campos novos em camelCase e zera na ausência", function (assert) {
	const s = normalizeCoverage({
		issuedByCustomer: true, accountingAdjustmentQuantity: -500, accountingAdjustmentAmount: "-450",
		links: [{ key: "l1", kind: "AccountingAdjustment", adjustmentReason: "quebra", accountingReference: "LC-1" }],
		deliveries: [{ deliveryItemKey: "d1", accountingAdjustmentQuantity: -500, accountingAdjustmentAmount: -450 }],
	});
	assert.strictEqual(s.IssuedByCustomer, true);
	assert.strictEqual(s.AccountingAdjustmentQuantity, -500);
	assert.strictEqual(s.AccountingAdjustmentAmount, -450);
	assert.strictEqual(s.Links[0].AdjustmentReason, "quebra");
	assert.strictEqual(s.Links[0].AccountingReference, "LC-1");
	assert.strictEqual(s.Deliveries[0].AccountingAdjustmentQuantity, -500);
	assert.strictEqual(s.Deliveries[0].AccountingAdjustmentAmount, -450);

	const empty = normalizeCoverage(null);
	assert.strictEqual(empty.IssuedByCustomer, false);
	assert.strictEqual(empty.AccountingAdjustmentQuantity, 0);
	assert.strictEqual(normalizeCoverage({ links: [{}] }).Links[0].AccountingReference, "");
});

QUnit.test("linkKindText: Ajuste contábil", function (assert) {
	assert.strictEqual(linkKindText("AccountingAdjustment"), "Ajuste contábil");
});

QUnit.test("coverageBoard: linha Ajustes contábeis entre Fiscal e Saldo, oculta sem ajuste; o Saldo é o do servidor", function (assert) {
	assert.deepEqual(coverageBoard(summary()).map(r => r.Label),
		["Faturado", "Expedido", "Descarregado", "Conferido", "Real", "Fiscal", "Saldo"], "sem ajuste: o quadro de antes");
	const rows = coverageBoard(summary({ AccountingAdjustmentQuantity: -500, AccountingAdjustmentAmount: -450 }));
	assert.deepEqual(rows.map(r => r.Label),
		["Faturado", "Expedido", "Descarregado", "Conferido", "Real", "Fiscal", "Ajustes contábeis", "Saldo"]);
	assert.strictEqual(rows[6].Quantity, -500);
	assert.strictEqual(rows[6].Amount, -450);
	assert.strictEqual(rows[7].Quantity, -2100, "o Saldo não é recalculado");
	assert.strictEqual(coverageBoard(summary({ AccountingAdjustmentQuantity: 0, AccountingAdjustmentAmount: 12.5 }))[6].Label,
		"Ajustes contábeis", "só o valor já mostra a linha");
});

QUnit.test("invoiceCoverageView: devolução fiscal da NF do cliente vira Devolução do cliente", function (assert) {
	const base = { IsAdjustment: true, AdjustmentKind: "FiscalReturn" };
	assert.strictEqual(invoiceCoverageView(summary({ ...base, IssuedByCustomer: true })).AdjustmentText, "Devolução do cliente");
	assert.strictEqual(invoiceCoverageView(summary({ ...base, IssuedByCustomer: false })).AdjustmentText, "Devolução fiscal");
});

QUnit.test("contractCoverageView: linha Ajustes contábeis entre Fiscal e Saldo, oculta sem ajuste", function (assert) {
	assert.deepEqual(contractCoverageView(summary()).Board.map(r => r.Label), ["Real", "Fiscal", "Saldo"], "sem ajuste: o quadro de antes");
	const board = contractCoverageView(summary({ AccountingAdjustmentQuantity: -500, AccountingAdjustmentAmount: -450 })).Board;
	assert.deepEqual(board.map(r => r.Label), ["Real", "Fiscal", "Ajustes contábeis", "Saldo"]);
	assert.strictEqual(board[2].Quantity, -500);
	assert.strictEqual(board[2].Amount, -450);
	assert.strictEqual(board[3].Quantity, -2100, "o Saldo é o do servidor");
	assert.deepEqual(contractCoverageView(summary({ AccountingAdjustmentQuantity: 0, AccountingAdjustmentAmount: 12.5 })).Board.map(r => r.Label),
		["Real", "Fiscal", "Ajustes contábeis", "Saldo"], "só o valor já mostra a linha");
});

QUnit.test("contractCoverageView.AccountingAdjustments: a lista do contrato só aparece com ajuste contábil vigente", function (assert) {
	const hasActive = (rows: Record<string, unknown>[]) =>
		contractCoverageView(normalizeCoverage({ Links: rows })).AccountingAdjustments.length > 0;
	assert.strictEqual(hasActive([]), false, "sem vínculo");
	assert.strictEqual(contractCoverageView(null).AccountingAdjustments.length > 0, false, "sem resumo");
	assert.strictEqual(hasActive([
		{ Kind: "Invoice", Status: "Active" }, { Kind: "Return", Status: "Pending" }, { Kind: "Complement", Status: "Active" },
	]), false, "só vínculos de NF e da parte A");
	assert.strictEqual(hasActive([
		{ Kind: "Invoice", Status: "Active" }, { Kind: "AccountingAdjustment", Status: "Active" },
	]), true, "ajuste contábil ativo");
	assert.strictEqual(hasActive([{ Kind: "AccountingAdjustment", Status: "Reversed" }]), false,
		"só um estornado");
});

/* Revisão final da parte B (F-1, F-4, F-5, F-6). */

QUnit.module("FiscalCoverageHelpers - revisão final da parte B");

QUnit.test("F-1: invoiceCoverageView marca HasAccountingAdjustment só com ajuste contábil vigente", function (assert) {
	const view = (rows: Record<string, unknown>[]) => invoiceCoverageView(normalizeCoverage({ Enabled: true, Links: rows }));
	assert.strictEqual(view([]).HasAccountingAdjustment, false, "sem vínculo");
	assert.strictEqual(view([{ Kind: "Invoice", Status: "Active" }, { Kind: "Return", Status: "Pending" }]).HasAccountingAdjustment,
		false, "só NF normal: a tabela da parte A");
	assert.strictEqual(view([{ Kind: "Invoice", Status: "Active" }, { Kind: "AccountingAdjustment", Status: "Active" }])
		.HasAccountingAdjustment, true, "ajuste contábil vigente");
	assert.strictEqual(view([{ Kind: "AccountingAdjustment", Status: "Reversed" }]).HasAccountingAdjustment, false,
		"estornado fica na tabela dos estornados, que não tem a coluna");
	assert.strictEqual(invoiceCoverageView(null).HasAccountingAdjustment, false, "sem resumo");
});

QUnit.test("F-4: a carga explica o Saldo de antes do ajuste contábil", function (assert) {
	// NF 40.000, expedido 38.000, conferido 37.900: −2.100 antes do ajuste.
	const closed = coverageBoard(summary({ BalanceQuantity: 0, BalanceAmount: 0,
		AccountingAdjustmentQuantity: -2100, AccountingAdjustmentAmount: -4200 }), true);
	assert.strictEqual(closed[7].Label, "Saldo");
	assert.strictEqual(closed[7].Quantity, 0, "o Saldo é o do servidor");
	assert.strictEqual(closed[7].Note, "NF acima do expedido: 2.000 kg. Quebra: 100 kg.", "ajuste fechou tudo");

	const partial = coverageBoard(summary({ BalanceQuantity: -100, BalanceAmount: -200,
		AccountingAdjustmentQuantity: -2000, AccountingAdjustmentAmount: -4000 }), true);
	assert.strictEqual(partial[7].Note, "NF acima do expedido: 2.000 kg. Quebra: 100 kg.",
		"a quebra de 100 não some atrás do excesso de 2.000");

	assert.strictEqual(coverageBoard(summary({ BalanceQuantity: null, AccountingAdjustmentQuantity: -2000 }), true)[7].Note,
		"NF acima do expedido: 2.000 kg.", "Saldo desconhecido: só o excesso");
});

QUnit.test("F-5: contractCoverageView lista os ajustes contábeis vigentes com o número da entrega", function (assert) {
	const s = normalizeCoverage({
		Enabled: true,
		Links: [
			{ Key: "a", Kind: "Invoice", Status: "Active", DeliveryItemKey: "d1" },
			{ Key: "b", Kind: "AccountingAdjustment", Status: "Active", DeliveryItemKey: "d1", AdjustmentReason: "quebra" },
			{ Key: "c", Kind: "AccountingAdjustment", Status: "Reversed", DeliveryItemKey: "d2" },
			{ Key: "d", Kind: "AccountingAdjustment", Status: "Active", DeliveryItemKey: "d3" },
			{ Key: "e", Kind: "AccountingAdjustment", Status: "Active", DeliveryItemKey: "dx" },
		],
		Deliveries: [
			{ DeliveryItemKey: "d1", SalesInvoiceKey: "n1", InvoiceNumber: "000100", TaxDocumentNumber: "5161" },
			{ DeliveryItemKey: "d2", SalesInvoiceKey: "n2", InvoiceNumber: "000101" },
			{ DeliveryItemKey: "d3", SalesInvoiceKey: "n3", InvoiceNumber: "000102" },
		],
	});
	const list = contractCoverageView(s).AccountingAdjustments;
	assert.deepEqual(list.map(l => l.Key), ["b", "d", "e"], "só ajuste contábil, sem os estornados");
	assert.deepEqual(list.map(l => l.DeliveryNumber), ["5161", "000102", ""], "número fiscal antes do documento; fora do resumo, vazio");
	assert.deepEqual(list.map(l => l.SalesInvoiceKey), ["n1", "n3", ""],
		"documento da entrega, o que o onOpenCoverageInvoice do contrato abre");
	assert.strictEqual(list[0].AdjustmentReason, "quebra");
	assert.deepEqual(contractCoverageView(normalizeCoverage({ Enabled: true })).AccountingAdjustments, [], "sem ajuste: lista vazia");
});

QUnit.test("F-6: loadCoverageView marca HasAccountingAdjustment só com ajuste contábil vigente", function (assert) {
	const view = (rows: Record<string, unknown>[]) => loadCoverageView(normalizeCoverage({ Enabled: true, Links: rows }));
	assert.strictEqual(view([{ Kind: "Invoice", Status: "Active" }]).HasAccountingAdjustment, false, "só NF normal");
	assert.strictEqual(view([{ Kind: "AccountingAdjustment", Status: "Active" }]).HasAccountingAdjustment, true);
	assert.strictEqual(view([{ Kind: "AccountingAdjustment", Status: "Reversed" }]).HasAccountingAdjustment, false,
		"estornado não aparece na lista da carga");
	assert.strictEqual(loadCoverageView(null).HasAccountingAdjustment, false);
});
