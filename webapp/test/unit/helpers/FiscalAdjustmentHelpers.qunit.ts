import {
	suggestAdjustmentType, allocationTotals, validateAdjustment, allocationPayload,
	overBalanceWarning, adjustmentTypeText, AdjustmentAllocationRow, adjustmentCreateBody, adjustmentAllocateBody,
	adjustmentListPayload, localDateText, isFiscalOnlyInvoice, citableLoadInvoices, hasLiveSapInvoice, canAdjustLoad,
	LoadInvoiceRow, fiscalOnlyReturnMessage, citedInvoiceFrom, citedOriginKeyFrom, citedOriginKeyUrl, citedInvoiceUrl, sameKey,
	proposalPlan, returnDocumentAmount, kgFactor, documentKg, documentTotals, ProposalPlanInput,
	salesInvoiceTypeFilterOptions, salesInvoiceReportTypeOptions, lineKgFactor,
} from "siagrob1/helpers/FiscalAdjustmentHelpers";
import formatter from "siagrob1/model/formatter";

QUnit.module("FiscalAdjustmentHelpers");

function row(key: string, quantity: string, amount: string, extra: Partial<AdjustmentAllocationRow> = {}): AdjustmentAllocationRow {
	return { DeliveryItemKey: key, SalesContractKey: "c-" + key, Label: key, BalanceQuantity: null, BalanceAmount: null, Quantity: quantity, Amount: amount, ...extra };
}

QUnit.test("suggestAdjustmentType: falta = complemento, sobra = devolução fiscal, zero = nada", function (assert) {
	assert.strictEqual(suggestAdjustmentType(100, 200), "Complement");
	assert.strictEqual(suggestAdjustmentType(-100, -200), "FiscalReturn");
	assert.strictEqual(suggestAdjustmentType(0, 0), null);
	assert.strictEqual(suggestAdjustmentType(null, null), null);
	assert.strictEqual(suggestAdjustmentType(0, 50.5), "Complement", "só o valor também decide");
	assert.strictEqual(suggestAdjustmentType(-0.0004, 0), null, "dentro da tolerância de 0,001 kg");
});

QUnit.test("allocationTotals soma em kg (3 casas) e R$ (centavo) sem ruído de ponto flutuante", function (assert) {
	const totals = allocationTotals([row("a", "0,1", "0,10"), row("b", "0,2", "0,20"), row("c", "1.000,5", "10,05"), row("d", "", "")]);
	assert.strictEqual(totals.quantity, 1000.8);
	assert.strictEqual(totals.amount, 10.35);
	assert.deepEqual(allocationTotals([]), { quantity: 0, amount: 0 });
});

QUnit.test("allocationPayload: coleções paralelas na mesma ordem, números e sem linha zerada", function (assert) {
	const payload = allocationPayload([row("a", "10", "20,50"), row("z", "0", "0"), row("b", "1.234,567", "99,999")]);
	assert.deepEqual(payload, {
		DeliveryItemKeys: ["a", "b"], SalesContractKeys: ["c-a", "c-b"], Quantities: [10, 1234.567], Amounts: [20.5, 100],
	});
	assert.strictEqual(typeof payload.Quantities[0], "number");
});

QUnit.test("validateAdjustment: valor obrigatório no complemento, quantidade na devolução", function (assert) {
	assert.strictEqual(validateAdjustment({ type: "Complement", quantity: 0, amount: 0, rows: [] }), "Informe o valor do complemento.");
	assert.strictEqual(validateAdjustment({ type: "Complement", quantity: 0, amount: 10, rows: [] }), null);
	assert.strictEqual(validateAdjustment({ type: "FiscalReturn", quantity: 0, amount: 0, rows: [] }), "Informe a quantidade da devolução fiscal.");
	assert.strictEqual(validateAdjustment({ type: "FiscalReturn", quantity: 5, amount: 0, rows: [] }), null);
});

QUnit.test("validateAdjustment: documento só de valor não ratea kg; rateio não passa do documento", function (assert) {
	assert.strictEqual(validateAdjustment({ type: "Complement", quantity: 0, amount: 100, valueOnly: true, rows: [row("a", "5", "10")] }),
		"Documento só de valor não ratea em kg.");
	assert.strictEqual(validateAdjustment({ type: "Complement", quantity: 0, amount: 100, valueOnly: true, rows: [row("a", "", "100")] }), null);
	assert.strictEqual(validateAdjustment({ type: "FiscalReturn", quantity: 10, amount: 0, documentQuantity: 10, documentAmount: 100,
		rows: [row("a", "6", "50"), row("b", "4,002", "50")] }), "O rateio em kg passa do total do documento (10).");
	assert.strictEqual(validateAdjustment({ type: "FiscalReturn", quantity: 10, amount: 0, documentQuantity: 10, documentAmount: 100,
		rows: [row("a", "6", "50"), row("b", "4,001", "50,01")] }), "O rateio em R$ passa do total do documento (100,00).");
	assert.strictEqual(validateAdjustment({ type: "FiscalReturn", quantity: 10, amount: 0, documentQuantity: 10, documentAmount: 100,
		rows: [row("a", "6", "50"), row("b", "4,001", "50")] }), null, "0,001 kg de tolerância");
});

QUnit.test("validateAdjustment: número ilegível no rateio é recusado", function (assert) {
	assert.strictEqual(validateAdjustment({ type: "Complement", quantity: 0, amount: 10, rows: [row("a", "4.25", "1")] }),
		"Quantidade inválida no rateio (a).");
});

QUnit.test("overBalanceWarning: avisa quando o rateio passa do saldo da entrega", function (assert) {
	assert.strictEqual(overBalanceWarning([row("a", "100", "10", { BalanceQuantity: 100, BalanceAmount: 10 })]), null);
	assert.strictEqual(overBalanceWarning([row("a", "100,5", "10", { Label: "NF 10 / VC-1", BalanceQuantity: 100, BalanceAmount: 10 })]),
		"O saldo da entrega NF 10 / VC-1 vai inverter.");
	assert.strictEqual(overBalanceWarning([row("a", "1", "11", { Label: "X", BalanceQuantity: 100, BalanceAmount: 10 })]),
		"O saldo da entrega X vai inverter.");
	assert.strictEqual(overBalanceWarning([row("a", "1", "1", { BalanceQuantity: null, BalanceAmount: null })]), null, "saldo desconhecido não avisa");
	assert.strictEqual(
		overBalanceWarning([row("a", "9", "9", { Label: "A", BalanceQuantity: 5, BalanceAmount: 5 }), row("b", "9", "9", { Label: "B", BalanceQuantity: 5, BalanceAmount: 5 })]),
		"O saldo das entregas A, B vai inverter.");
});

QUnit.test("rótulos: Complemento e Devolução fiscal", function (assert) {
	assert.strictEqual(adjustmentTypeText("Complement"), "Complemento");
	assert.strictEqual(adjustmentTypeText("FiscalReturn"), "Devolução fiscal");
	assert.strictEqual(formatter.formatSalesInvoiceType("Complement"), "Complemento");
	assert.strictEqual(formatter.formatSalesInvoiceType("FiscalReturn"), "Devolução fiscal");
});

QUnit.test("arredondamento do digitado meio para o par, como o servidor: 1,005 vira 1,00 e 1,0005 vira 1,000", function (assert) {
	assert.strictEqual(allocationTotals([row("a", "1,0005", "1,005")]).amount, 1);
	assert.strictEqual(allocationTotals([row("a", "1,0005", "1,005")]).quantity, 1);
	assert.strictEqual(allocationTotals([row("a", "1,0015", "1,015")]).quantity, 1.002, "1,0015 → 1,002 (2 é par)");
	assert.strictEqual(allocationTotals([row("a", "1,0015", "1,015")]).amount, 1.02, "1,015 → 1,02 (2 é par)");
	assert.strictEqual(allocationTotals([row("a", "0", "2,675")]).amount, 2.68);
});

QUnit.test("allocationPayload: kg com no máximo 3 casas e R$ com 2, meio para o par (o servidor recusa mais)", function (assert) {
	const payload = allocationPayload([row("a", "1,0005", "0,125"), row("b", "1,0015", "0,135"), row("c", "2,12345", "3,14159")]);
	assert.deepEqual(payload.Quantities, [1, 1.002, 2.123]);
	assert.deepEqual(payload.Amounts, [0.12, 0.14, 3.14]);
});

QUnit.test("documentKg/documentTotals: a quantidade digitada é arredondada a 3 casas antes do fator (34,9996 SC × 60 = 2.100 kg)", function (assert) {
	assert.strictEqual(documentKg(34.9996, 60), 2100);
	assert.strictEqual(documentTotals({ type: "FiscalReturn", valueOnly: false, quantity: 34.9996, kgFactor: 60, unitPrice: 10 }).quantity, 2100);
	assert.strictEqual(documentTotals({ type: "FiscalReturn", valueOnly: false, quantity: 34.9996, kgFactor: 60, unitPrice: 10 }).amount, 350,
		"R$ da devolução = quantidade já arredondada × preço");
	assert.strictEqual(documentTotals({ type: "Complement", valueOnly: true, amount: 1000.005 }).amount, 1000, "R$ meio para o par");
});

QUnit.test("lineKgFactor: sem linha citada o fator é desconhecido, não 1", function (assert) {
	assert.strictEqual(lineKgFactor(undefined, undefined), undefined);
	assert.strictEqual(lineKgFactor(null, undefined), undefined);
	assert.strictEqual(lineKgFactor({ UnitOfMeasureCode: "KG" }, undefined), 1);
	assert.strictEqual(lineKgFactor({ UnitOfMeasureCode: "" }, undefined), 1, "linha sem unidade = kg, como o servidor");
	assert.strictEqual(lineKgFactor({ UnitOfMeasureCode: "SC" }, { CommercialUnitOfMeasureCode: "SC", CommercialFactor: 60 }), 60);
});

QUnit.test("número ilegível nunca é descartado em silêncio: totais e corpo lançam", function (assert) {
	const bad = [row("a", "4.25", "1")];
	assert.throws(() => allocationTotals(bad), /Quantidade inválida no rateio \(a\)\./);
	assert.throws(() => allocationPayload([row("b", "1", "x,y")]), /Valor inválido no rateio \(b\)\./);
});

QUnit.test("adjustmentCreateBody: só o informado; rateio vazio não manda as coleções", function (assert) {
	assert.deepEqual(adjustmentCreateBody({ type: "Complement", originInvoiceKey: "nf", amount: 150.5, usageCode: 7, taxPayerComments: "  " }),
		{ Type: "Complement", OriginInvoiceKey: "nf", UsageCode: 7, Amount: 150.5 });
	const body = adjustmentCreateBody({ type: "FiscalReturn", originInvoiceKey: "nf", originItemKey: "it", quantity: 10, shipmentLoadKey: "ld",
		rows: [row("a", "10", "20")] });
	assert.deepEqual(body, { Type: "FiscalReturn", OriginInvoiceKey: "nf", OriginItemKey: "it", Quantity: 10, ShipmentLoadKey: "ld",
		DeliveryItemKeys: ["a"], SalesContractKeys: ["c-a"], Quantities: [10], Amounts: [20] });
});

QUnit.test("adjustmentAllocateBody exige ao menos uma entrega com valor", function (assert) {
	assert.deepEqual(adjustmentAllocateBody("k", [row("a", "1", "2")]),
		{ Key: "k", DeliveryItemKeys: ["a"], SalesContractKeys: ["c-a"], Quantities: [1], Amounts: [2] });
	assert.throws(() => adjustmentAllocateBody("k", [row("a", "", "")]), /ao menos uma entrega/);
	assert.throws(() => adjustmentAllocateBody("k", []), /ao menos uma entrega/);
});

QUnit.test("adjustmentListPayload: só o preenchido; datas locais como yyyy-MM-dd sem toISOString", function (assert) {
	assert.deepEqual(adjustmentListPayload({}), {});
	// 23h30 local do dia 5: toISOString em fuso negativo viraria dia 6.
	const late = new Date(2026, 11, 5, 23, 30);
	assert.deepEqual(adjustmentListPayload({ cardCode: " C1 ", status: "Confirmed", onlyUnallocated: true, dateFrom: late, dateTo: "2026-12-22T00:00:00",
		customerContractNumber: "", salesContractKey: "g" }),
		{ CardCode: "C1", SalesContractKey: "g", Status: "Confirmed", OnlyUnallocated: true, DateFrom: "2026-12-05", DateTo: "2026-12-22" });
	assert.strictEqual(localDateText(new Date(2026, 0, 2, 0, 5)), "2026-01-02");
	assert.strictEqual(adjustmentListPayload({ onlyUnallocated: false }).OnlyUnallocated, undefined);
});

QUnit.test("localDateText: vazio para texto em branco e Date inválida; nunca NaN", function (assert) {
	assert.strictEqual(localDateText("   "), "");
	assert.strictEqual(localDateText(""), "");
	assert.strictEqual(localDateText(new Date("lixo")), "");
	assert.strictEqual(localDateText(" 2026-12-22T00:00:00"), "2026-12-22");
	assert.deepEqual(adjustmentListPayload({ dateFrom: new Date("lixo"), dateTo: "  " }), {}, "data inválida não vai no corpo");
});

function loadInvoice(extra: Partial<LoadInvoiceRow> = {}): LoadInvoiceRow {
	return {
		Key: "nf1", InvoiceNumber: "10", TaxDocumentNumber: "100", InvoiceType: "Normal", InvoiceStatus: "Confirmed",
		SapDocEntry: 55, SapDraftEntry: 54, CardCode: "C1", CardName: "Cliente 1", ...extra,
	};
}

QUnit.module("FiscalAdjustmentHelpers - carga (T14)");

QUnit.test("isFiscalOnlyInvoice: só Complement e FiscalReturn; o resto é documento físico", function (assert) {
	assert.strictEqual(isFiscalOnlyInvoice("Complement"), true);
	assert.strictEqual(isFiscalOnlyInvoice("FiscalReturn"), true);
	for (const type of ["Normal", "Return", "IcmsComplement", "", undefined, null]) {
		assert.strictEqual(isFiscalOnlyInvoice(type), false, String(type));
	}
	assert.strictEqual(formatter.isPhysicalInvoice("Normal"), true, "formatter p/ views");
	assert.strictEqual(formatter.isPhysicalInvoice("Complement"), false);
});

QUnit.test("citableLoadInvoices: confirmada, Normal, com nota no SAP; devolução fiscal só a emitida pelo Siagro", function (assert) {
	const rows = [
		loadInvoice({ Key: "ok" }),
		loadInvoice({ Key: "so-vinculada", SapDraftEntry: null }),
		loadInvoice({ Key: "cancelada", InvoiceStatus: "Cancelled" }),
		loadInvoice({ Key: "pendente", InvoiceStatus: "Pending" }),
		loadInvoice({ Key: "sem-sap", SapDocEntry: null, SapDraftEntry: null }),
		loadInvoice({ Key: "complemento", InvoiceType: "Complement" }),
		loadInvoice({ Key: "devolucao-fiscal", InvoiceType: "FiscalReturn" }),
		loadInvoice({ Key: "devolucao", InvoiceType: "Return" }),
	];
	assert.deepEqual(citableLoadInvoices(rows, "Complement").map(r => r.Key), ["ok", "so-vinculada"]);
	assert.deepEqual(citableLoadInvoices(rows, "FiscalReturn").map(r => r.Key), ["ok"]);
	assert.deepEqual(citableLoadInvoices(null, "Complement"), []);
});

QUnit.test("hasLiveSapInvoice: documento fiscal pendurado na carga não conta como NF da carga", function (assert) {
	assert.strictEqual(hasLiveSapInvoice([loadInvoice({ InvoiceType: "Complement" }), loadInvoice({ InvoiceType: "FiscalReturn" })]), false);
	assert.strictEqual(hasLiveSapInvoice([loadInvoice({ InvoiceType: "Complement" }), loadInvoice()]), true);
	assert.strictEqual(hasLiveSapInvoice([loadInvoice({ InvoiceStatus: "Cancelled" })]), false);
	assert.strictEqual(hasLiveSapInvoice([]), false);
});

QUnit.test("canAdjustLoad: chave, carga Normal, quadro lido, saldo e NF citável", function (assert) {
	const ok = { loadType: "Normal", enabled: true, loaded: true, balanceKg: 100, balanceAmount: 200, invoices: [loadInvoice()] };
	assert.strictEqual(canAdjustLoad(ok), true, "falta");
	assert.strictEqual(canAdjustLoad({ ...ok, balanceKg: -100, balanceAmount: -200 }), true, "sobra");
	assert.strictEqual(canAdjustLoad({ ...ok, enabled: false }), false, "chave desligada");
	assert.strictEqual(canAdjustLoad({ ...ok, loaded: false }), false, "quadro não lido");
	assert.strictEqual(canAdjustLoad({ ...ok, loadType: "Removal" }), false);
	assert.strictEqual(canAdjustLoad({ ...ok, balanceKg: 0, balanceAmount: 0 }), false, "saldo zero");
	assert.strictEqual(canAdjustLoad({ ...ok, balanceKg: null, balanceAmount: null }), false, "saldo desconhecido");
	assert.strictEqual(canAdjustLoad({ ...ok, invoices: [] }), false, "sem NF");
	assert.strictEqual(canAdjustLoad({ ...ok, invoices: [loadInvoice({ InvoiceType: "Complement" })] }), false,
		"só ajuste na carga não é NF da carga");
	assert.strictEqual(canAdjustLoad({ ...ok, balanceKg: -100, balanceAmount: -200, invoices: [loadInvoice({ SapDraftEntry: null })] }),
		true, "visível; a escolha da NF explica quando a devolução fiscal não tem NF citável");
});

QUnit.test("fiscalOnlyReturnMessage: complemento e devolução fiscal não se retornam", function (assert) {
	assert.strictEqual(fiscalOnlyReturnMessage("Complement"), "O complemento fiscal não pode ser retornado.");
	assert.strictEqual(fiscalOnlyReturnMessage("FiscalReturn"), "A devolução fiscal não pode ser retornada.");
	assert.strictEqual(fiscalOnlyReturnMessage("Normal"), "");
});

QUnit.module("FiscalAdjustmentHelpers - NF citada no detalhe (T15)");

QUnit.test("duas leituras de escalares, sem $expand (o GET por chave não carrega a navegação)", function (assert) {
	assert.strictEqual(citedOriginKeyUrl("/odata/SalesInvoices", "abc"), "/odata/SalesInvoices(abc)?$select=Key,SalesInvoiceOriginKey");
	assert.strictEqual(citedInvoiceUrl("/odata/SalesInvoices", "def"),
		"/odata/SalesInvoices(def)?$select=Key,InvoiceNumber,TaxDocumentNumber");
	assert.notOk(citedOriginKeyUrl("/x", "a").includes("$expand"));
});

QUnit.test("citedOriginKeyFrom: a chave da NF citada, ou nada", function (assert) {
	assert.strictEqual(citedOriginKeyFrom({ Key: "a", SalesInvoiceOriginKey: "o1" }), "o1");
	assert.strictEqual(citedOriginKeyFrom({ Key: "a", SalesInvoiceOriginKey: null }), null);
	assert.strictEqual(citedOriginKeyFrom({ Key: "a" }), null);
	assert.strictEqual(citedOriginKeyFrom(null), null);
});

QUnit.test("citedInvoiceFrom: número fiscal quando há; senão o do documento; sem chave, nada", function (assert) {
	assert.deepEqual(citedInvoiceFrom({ Key: "k1", InvoiceNumber: "000100", TaxDocumentNumber: "5521" }), { Key: "k1", Text: "NF 5521" });
	assert.deepEqual(citedInvoiceFrom({ Key: "k1", InvoiceNumber: "000100", TaxDocumentNumber: "" }), { Key: "k1", Text: "NF 000100" });
	assert.deepEqual(citedInvoiceFrom({ Key: "k1" }), { Key: "k1", Text: "NF citada" });
	assert.strictEqual(citedInvoiceFrom({ InvoiceNumber: "1" }), null);
	assert.strictEqual(citedInvoiceFrom(null), null);
});

QUnit.test("sameKey: Guid sem diferenciar maiúscula (a rota e o OData podem divergir)", function (assert) {
	assert.strictEqual(sameKey("AB-12", "ab-12"), true);
	assert.strictEqual(sameKey("ab-12", "ab-13"), false);
	assert.strictEqual(sameKey(undefined, "ab"), false);
	assert.strictEqual(sameKey(undefined, undefined), false);
});

/* ---- D-A: a proposta de rateio nunca passa do documento ---- */

QUnit.test("returnDocumentAmount: quantidade × preço, meio para o par como o servidor (ToEven)", function (assert) {
	assert.strictEqual(returnDocumentAmount(2100, 2), 4200);
	assert.strictEqual(returnDocumentAmount(2.5, 2.01), 5.02, "5,025 → 5,02 (2 é par)");
	assert.strictEqual(returnDocumentAmount(1, 1.015), 1.02, "1,015 → 1,02 (1 é ímpar, sobe para o par)");
	assert.strictEqual(returnDocumentAmount(1, 1.005), 1, "1,005 → 1,00 (0 é par)");
	assert.strictEqual(returnDocumentAmount(1, 1.025), 1.02, "1,025 → 1,02");
	assert.strictEqual(returnDocumentAmount(10, 0.123456), 1.23, "fora do meio: arredondamento comum");
	assert.strictEqual(returnDocumentAmount(10, 0.126), 1.26);
	assert.strictEqual(returnDocumentAmount(0, 2), 0);
	assert.strictEqual(returnDocumentAmount(5, undefined), 0);
});

QUnit.test("kgFactor/documentKg: KG ou vazio = 1; UM comercial = fator; senão desconhecido", function (assert) {
	const complement = { CommercialUnitOfMeasureCode: "SC", CommercialFactor: 60 };
	assert.strictEqual(kgFactor("KG", undefined), 1);
	assert.strictEqual(kgFactor("", undefined), 1, "unidade vazia = kg, como o servidor");
	assert.strictEqual(kgFactor(" kg ", null), 1);
	assert.strictEqual(kgFactor("sc", complement), 60);
	assert.strictEqual(kgFactor("SC", undefined), undefined, "sem complemento: sem fator");
	assert.strictEqual(kgFactor("TON", complement), undefined, "unidade que não é a comercial");
	assert.strictEqual(kgFactor("SC", { CommercialUnitOfMeasureCode: "SC", CommercialFactor: 0 }), undefined);
	assert.strictEqual(documentKg(35, 60), 2100, "35 SC × 60");
	assert.strictEqual(documentKg(35, undefined), undefined);
	assert.strictEqual(documentKg(0.0004, 1), 0);
});

function plan(extra: Partial<ProposalPlanInput> = {}): ReturnType<typeof proposalPlan> {
	return proposalPlan({
		mode: "create", proposing: true, type: "FiscalReturn", valueOnly: false, quantity: 2100, amount: undefined, unitPrice: 2, kgFactor: 1,
		balanceQuantity: 2100, balanceAmount: 7990, remainingQuantity: 0, remainingAmount: 0, ...extra,
	});
}

QUnit.test("documentTotals: o que o documento vale (undefined = desconhecido)", function (assert) {
	assert.deepEqual(documentTotals({ type: "FiscalReturn", valueOnly: false, quantity: 35, unitPrice: 2, kgFactor: 60 }), { quantity: 2100, amount: 70 });
	assert.deepEqual(documentTotals({ type: "FiscalReturn", valueOnly: false, quantity: 35, unitPrice: undefined, kgFactor: undefined }),
		{ quantity: undefined, amount: undefined });
	assert.deepEqual(documentTotals({ type: "FiscalReturn", valueOnly: false, quantity: undefined, unitPrice: 2, kgFactor: 1 }),
		{ quantity: undefined, amount: undefined }, "nada digitado: desconhecido");
	assert.deepEqual(documentTotals({ type: "Complement", valueOnly: true, quantity: 10, amount: 400, kgFactor: 1 }), { quantity: 0, amount: 400 },
		"só valor: kg conhecido e zero");
	assert.deepEqual(documentTotals({ type: "Complement", valueOnly: false, quantity: 10, amount: 400, kgFactor: 1 }), { quantity: 10, amount: 400 });
});

QUnit.test("proposalPlan (emitir): devolução fiscal = min(saldo da carga, quantidade × preço) — o repro", function (assert) {
	assert.deepEqual(plan().cap, { quantity: 2100, amount: 4200 }, "saldo R$ 7.990, documento R$ 4.200");
	assert.deepEqual(plan({ quantity: 1000 }).cap, { quantity: 1000, amount: 2000 }, "quantidade menor recalcula");
	assert.deepEqual(plan({ unitPrice: 5 }).cap, { quantity: 2100, amount: 7990 }, "documento maior que o saldo: vale o saldo");
	assert.deepEqual(plan({ quantity: 35, kgFactor: 60, balanceQuantity: 5000 }).cap, { quantity: 2100, amount: 70 }, "35 SC × 60 = 2.100 kg");
});

QUnit.test("proposalPlan (emitir): dimensão desconhecida não limita (nunca teto 0)", function (assert) {
	assert.deepEqual(plan({ quantity: undefined }).cap, { quantity: 2100, amount: 7990 }, "nada digitado: só o saldo da carga");
	assert.deepEqual(plan({ unitPrice: undefined }).cap, { quantity: 2100, amount: 7990 }, "preço desconhecido");
	assert.strictEqual(plan({ kgFactor: undefined, quantity: 35, balanceQuantity: 5000 }).cap.quantity, 5000, "fator desconhecido: saldo");
	assert.deepEqual(plan({ quantity: undefined, unitPrice: undefined, kgFactor: undefined, balanceQuantity: undefined, balanceAmount: undefined }).cap,
		{ quantity: undefined, amount: undefined }, "tela avulsa sem nada digitado: sem teto");
});

QUnit.test("proposalPlan (emitir): complemento = min(saldo, valor digitado); só valor tem kg 0", function (assert) {
	const base = { type: "Complement" as const, unitPrice: undefined as number, balanceQuantity: 500, balanceAmount: 1000 };
	assert.deepEqual(plan({ ...base, quantity: 300, amount: 400 }).cap, { quantity: 300, amount: 400 }, "valor abaixo do saldo");
	assert.deepEqual(plan({ ...base, quantity: 900, amount: 5000 }).cap, { quantity: 500, amount: 1000 });
	assert.deepEqual(plan({ ...base, valueOnly: true, quantity: undefined, amount: 400 }).cap, { quantity: 0, amount: 400 }, "só valor: kg 0 (conhecido)");
	assert.deepEqual(plan({ ...base, quantity: 300, amount: undefined }).cap, { quantity: 300, amount: 1000 }, "valor não digitado: saldo");
});

QUnit.test("proposalPlan: ratear depois limita pelo que falta ratear do documento", function (assert) {
	const allocate = { mode: "allocate" as const, proposing: false, remainingQuantity: 700, remainingAmount: 1500, quantity: undefined as number, unitPrice: undefined as number };
	const p = plan(allocate);
	assert.deepEqual(p.cap, { quantity: 700, amount: 1500 });
	assert.strictEqual(p.recompute, false, "ratear depois nunca refaz sozinho");
	assert.deepEqual(plan({ ...allocate, valueOnly: true, type: "Complement" }).cap, { quantity: 0, amount: 1500 }, "só valor: kg 0");
});

QUnit.test("proposalPlan: refaz sozinho só ao emitir e enquanto a proposta é a do sistema", function (assert) {
	assert.strictEqual(plan().recompute, true);
	assert.strictEqual(plan({ proposing: false }).recompute, false, "linha editada: não refaz");
	assert.strictEqual(plan({ mode: "allocate" }).recompute, false);
});

QUnit.test("validateAdjustment: rateio acima do que falta ratear diz o que o número é", function (assert) {
	const input = { type: "Complement" as const, quantity: 1, amount: 1, documentQuantity: 10, documentAmount: 100, ceiling: "remaining" as const };
	assert.strictEqual(validateAdjustment({ ...input, rows: [row("a", "10,002", "")] }), "O rateio em kg passa do que falta ratear (10).");
	assert.strictEqual(validateAdjustment({ ...input, rows: [row("a", "", "100,01")] }), "O rateio em R$ passa do que falta ratear (100,00)." );
	assert.strictEqual(validateAdjustment({ ...input, ceiling: undefined, rows: [row("a", "", "100,01")] }),
		"O rateio em R$ passa do total do documento (100,00).");
});

QUnit.module("FiscalAdjustmentHelpers - tipos só em SAPB1");

QUnit.test("salesInvoiceTypeFilterOptions: STANDALONE sem os tipos novos; SAPB1 com Complemento e Devolução fiscal", function (assert) {
	const keys = (sapMode: boolean) => salesInvoiceTypeFilterOptions(sapMode).map(o => o.Key);
	assert.deepEqual(keys(false), ["", "Normal", "Return", "IcmsComplement"], "STANDALONE: como antes");
	assert.deepEqual(keys(undefined), ["", "Normal", "Return", "IcmsComplement"], "modo ainda não lido: sem os novos");
	assert.deepEqual(keys(true), ["", "Normal", "Return", "IcmsComplement", "Complement", "FiscalReturn"]);
	assert.deepEqual(salesInvoiceTypeFilterOptions(true).map(o => o.Text),
		["Todos", "Normal", "Retorno", "Complemento de ICMS", "Complemento", "Devolução fiscal"]);
});

QUnit.test("salesInvoiceReportTypeOptions: chaves numéricas do enum; 3 e 4 só em SAPB1", function (assert) {
	assert.deepEqual(salesInvoiceReportTypeOptions(false), [
		{ Key: "", Text: "Todos" }, { Key: "0", Text: "Normal" }, { Key: "1", Text: "Devolução" },
		{ Key: "2", Text: "Complemento de ICMS" },
	]);
	assert.deepEqual(salesInvoiceReportTypeOptions(true).slice(4), [
		{ Key: "3", Text: "Complemento" }, { Key: "4", Text: "Devolução fiscal" },
	]);
	assert.strictEqual(salesInvoiceReportTypeOptions(null).length, 4, "modo desconhecido: sem os novos");
});

QUnit.test("adjustmentTypeText: Devolução do cliente quando emitida pelo cliente", function (assert) {
	assert.strictEqual(adjustmentTypeText("FiscalReturn", true), "Devolução do cliente");
	assert.strictEqual(adjustmentTypeText("FiscalReturn", false), "Devolução fiscal");
	assert.strictEqual(adjustmentTypeText("Complement", true), "Complemento", "só a devolução fiscal muda");
});
