import {
	suggestAdjustmentType, proposeAllocations, allocationTotals, validateAdjustment, allocationPayload,
	overBalanceWarning, adjustmentTypeText, AdjustmentAllocationRow, adjustmentCreateBody, adjustmentAllocateBody,
	adjustmentListPayload, localDateText, isFiscalOnlyInvoice, citableLoadInvoices, hasLiveSapInvoice, canAdjustLoad,
	LoadInvoiceRow, fiscalOnlyReturnMessage, citedInvoiceFrom, citedOriginKeyFrom, citedOriginKeyUrl, citedInvoiceUrl, sameKey,
	proposalCap, returnDocumentAmount,
} from "siagrob1/helpers/FiscalAdjustmentHelpers";
import { FiscalCoverageDelivery } from "siagrob1/helpers/FiscalCoverageHelpers";
import formatter from "siagrob1/model/formatter";

QUnit.module("FiscalAdjustmentHelpers");

function delivery(key: string, balanceQuantity: number, balanceAmount: number, extra: Partial<FiscalCoverageDelivery> = {}): FiscalCoverageDelivery {
	return {
		DeliveryItemKey: key, SalesInvoiceKey: "nf", SalesContractKey: "c-" + key, ShipmentLoadKey: "l", InvoiceNumber: "10",
		TaxDocumentNumber: "100", LoadCode: "CG1", ContractCode: "VC-1", Assessment: "Final", FiscalQuantity: 0, FiscalAmount: 0,
		RealQuantity: 0, RealAmount: 0, BalanceQuantity: balanceQuantity, BalanceAmount: balanceAmount,
		RestoresReversedLink: false, RestorableQuantity: 0, RestorableAmount: 0, ...extra,
	};
}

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

QUnit.test("proposeAllocations: só as entregas com saldo do sinal do tipo, em módulo", function (assert) {
	const list = [delivery("a", 1500, 3000), delivery("b", -200, -400), delivery("c", 0, 0), delivery("d", null, null)];
	const complement = proposeAllocations(list, "Complement");
	assert.deepEqual(complement.map(r => r.DeliveryItemKey), ["a"]);
	assert.strictEqual(complement[0].Quantity, "1.500");
	assert.strictEqual(complement[0].Amount, "3.000,00");
	assert.strictEqual(complement[0].BalanceQuantity, 1500);
	assert.strictEqual(complement[0].SalesContractKey, "c-a");
	const ret = proposeAllocations(list, "FiscalReturn");
	assert.deepEqual(ret.map(r => r.DeliveryItemKey), ["b"]);
	assert.strictEqual(ret[0].Quantity, "200");
	assert.strictEqual(ret[0].Amount, "400,00");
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

QUnit.test("arredondamento meio para cima: 1,005 vira 1,01 (centavo) e 1,0005 vira 1,001 (kg)", function (assert) {
	assert.strictEqual(allocationTotals([row("a", "1,0005", "1,005")]).amount, 1.01);
	assert.strictEqual(allocationTotals([row("a", "1,0005", "1,005")]).quantity, 1.001);
	assert.strictEqual(allocationTotals([row("a", "0", "2,675")]).amount, 2.68);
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

/* ---- D-A: a proposta de rateio nunca passa do documento a emitir ---- */

QUnit.test("returnDocumentAmount: quantidade × preço da linha, centavo meio para cima", function (assert) {
	assert.strictEqual(returnDocumentAmount(2100, 2), 4200);
	assert.strictEqual(returnDocumentAmount(1, 1.005), 1.01);
	assert.strictEqual(returnDocumentAmount(10, 0.123456), 1.23);
	assert.strictEqual(returnDocumentAmount(0, 2), 0);
	assert.strictEqual(returnDocumentAmount(5, undefined), 0, "sem preço o documento não vale nada conhecido");
});

QUnit.test("proposalCap: devolução fiscal = min(saldo da carga, quantidade × preço da NF citada)", function (assert) {
	const base = { type: "FiscalReturn" as const, valueOnly: false, unitIsKg: true, balanceQuantity: 2100, balanceAmount: 7990 };
	assert.deepEqual(proposalCap({ ...base, quantity: 2100, unitPrice: 2 }), { quantity: 2100, amount: 4200 }, "repro: R$ 7.990 de saldo, documento R$ 4.200");
	assert.deepEqual(proposalCap({ ...base, quantity: 1000, unitPrice: 2 }), { quantity: 1000, amount: 2000 }, "quantidade menor recalcula o teto");
	assert.deepEqual(proposalCap({ ...base, quantity: 2100, unitPrice: 5 }), { quantity: 2100, amount: 7990 }, "documento maior que o saldo: vale o saldo");
	assert.deepEqual(proposalCap({ ...base, quantity: 2100, unitPrice: undefined }), { quantity: 2100, amount: 0 }, "preço desconhecido: não propõe R$");
	assert.deepEqual(proposalCap({ ...base, quantity: NaN, unitPrice: 2 }), { quantity: 0, amount: 0 }, "quantidade ilegível: documento vazio");
	assert.deepEqual(proposalCap({ ...base, unitIsKg: false, quantity: 100, unitPrice: 2 }), { quantity: 0, amount: 200 },
		"outra unidade: o kg do documento é do servidor, então não se propõe kg");
});

QUnit.test("proposalCap: complemento = min(saldo, valor digitado); só valor não tem kg", function (assert) {
	const base = { type: "Complement" as const, valueOnly: false, unitIsKg: true, balanceQuantity: 500, balanceAmount: 1000 };
	assert.deepEqual(proposalCap({ ...base, quantity: 300, amount: 400 }), { quantity: 300, amount: 400 }, "valor abaixo do saldo");
	assert.deepEqual(proposalCap({ ...base, quantity: 900, amount: 5000 }), { quantity: 500, amount: 1000 }, "documento acima do saldo");
	assert.deepEqual(proposalCap({ ...base, valueOnly: true, quantity: 300, amount: 400 }), { quantity: 0, amount: 400 }, "só valor: kg 0");
	assert.deepEqual(proposalCap({ ...base, quantity: 300, amount: NaN }), { quantity: 300, amount: 0 });
	assert.deepEqual(proposalCap({ ...base, balanceQuantity: undefined, balanceAmount: undefined, quantity: 300, amount: 400 }),
		{ quantity: 300, amount: 400 }, "sem saldo informado, vale o documento");
});

QUnit.test("proposeAllocations com teto: o repro (saldo 7.990 / 2.100 kg, preço 2,00 → R$ 4.200 e 2.100 kg)", function (assert) {
	const list = [delivery("a", -2100, -7990)];
	const rows = proposeAllocations(list, "FiscalReturn", { quantity: 2100, amount: 4200 });
	assert.strictEqual(rows[0].Quantity, "2.100");
	assert.strictEqual(rows[0].Amount, "4.200,00");
	assert.strictEqual(rows[0].BalanceAmount, 7990, "o saldo da entrega continua o real");
	assert.strictEqual(proposeAllocations(list, "FiscalReturn")[0].Amount, "7.990,00", "sem teto, como antes");
});

QUnit.test("proposeAllocations com teto: várias entregas, na ordem, sem perder nem inventar centavo", function (assert) {
	const list = [delivery("a", -700.5, -3000.01), delivery("b", -700.25, -3000.01), delivery("c", -699.25, -1990.01)];
	const rows = proposeAllocations(list, "FiscalReturn", { quantity: 1500, amount: 4200.01 });
	assert.deepEqual(rows.map(r => r.Amount), ["3.000,01", "1.200,00", ""], "a primeira leva o que cabe, a segunda o resto, a terceira nada");
	assert.deepEqual(rows.map(r => r.Quantity), ["700,5", "700,25", "99,25"]);
	const totals = allocationTotals(rows);
	assert.strictEqual(totals.amount, 4200.01);
	assert.strictEqual(totals.quantity, 1500);
	const under = proposeAllocations(list, "FiscalReturn", { quantity: 99999, amount: 99999 });
	assert.strictEqual(allocationTotals(under).amount, 7990.03, "teto folgado: o saldo de cada entrega");
	const zero = proposeAllocations(list, "FiscalReturn", { quantity: 0, amount: 0 });
	assert.deepEqual(zero.map(r => [r.Quantity, r.Amount]), [["", ""], ["", ""], ["", ""]], "teto 0 não propõe nada");
});

QUnit.test("proposeAllocations com teto: complemento só valor (kg 0) e valor abaixo do saldo", function (assert) {
	const list = [delivery("a", 100, 500), delivery("b", 50, 250)];
	const rows = proposeAllocations(list, "Complement", { quantity: 0, amount: 600 });
	assert.deepEqual(rows.map(r => [r.Quantity, r.Amount]), [["", "500,00"], ["", "100,00"]]);
});

QUnit.test("validateAdjustment: rateio acima do que falta ratear diz o que o número é", function (assert) {
	const input = { type: "Complement" as const, quantity: 1, amount: 1, documentQuantity: 10, documentAmount: 100, ceiling: "remaining" as const };
	assert.strictEqual(validateAdjustment({ ...input, rows: [row("a", "10,002", "")] }), "O rateio em kg passa do que falta ratear (10).");
	assert.strictEqual(validateAdjustment({ ...input, rows: [row("a", "", "100,01")] }), "O rateio em R$ passa do que falta ratear (100,00).");
	assert.strictEqual(validateAdjustment({ ...input, ceiling: undefined, rows: [row("a", "", "100,01")] }),
		"O rateio em R$ passa do total do documento (100,00).");
});
