import {
	AdjustmentEditorRow, AdjustmentFormState, adjustmentCreateRequest, adjustmentAllocateRequest, allocationSummary,
	allocateValueOnly, canAllocateAdjustment, editorRows, fillFromBalance, kgEditable, normalizeAdjustmentRow,
	adjustmentContractValueHelp, adjustmentListBlockMessage, allocateLaterTexts, originInvoiceFilter, paymentConditionChoices,
	seededQuantity,
} from "siagrob1/helpers/FiscalAdjustmentFormHelpers";
import { FiscalCoverageDelivery, FiscalCoverageOptions } from "siagrob1/helpers/FiscalCoverageHelpers";

QUnit.module("FiscalAdjustmentFormHelpers");

function delivery(key: string, balanceQuantity: number, balanceAmount: number, extra: Partial<FiscalCoverageDelivery> = {}): FiscalCoverageDelivery {
	return {
		DeliveryItemKey: key, SalesInvoiceKey: "nf", SalesContractKey: "c-" + key, ShipmentLoadKey: "l", InvoiceNumber: "10",
		TaxDocumentNumber: "100", LoadCode: "CG1", ContractCode: "VC-1", Assessment: "Final", FiscalQuantity: 0, FiscalAmount: 0,
		RealQuantity: 0, RealAmount: 0, BalanceQuantity: balanceQuantity, BalanceAmount: balanceAmount,
		RestoresReversedLink: false, RestorableQuantity: 0, RestorableAmount: 0,
		AccountingAdjustmentQuantity: 0, AccountingAdjustmentAmount: 0, ...extra,
	};
}

function state(extra: Partial<AdjustmentFormState> = {}): AdjustmentFormState {
	return {
		Type: "Complement", OriginInvoiceKey: "nf-1", OriginItemKey: "it-1", LineCount: 1, UnitOfMeasureCode: "KG", KgFactor: 1,
		UsageCode: "12", ValueOnly: true, QuantityText: "", AmountText: "1.000,00", PaymentConditionCode: "",
		TaxPayerComments: "", ShipmentLoadKey: "", Rows: [], ...extra,
	};
}

function editorRow(key: string, quantity: string, amount: string, extra: Partial<AdjustmentEditorRow> = {}): AdjustmentEditorRow {
	return {
		DeliveryItemKey: key, SalesContractKey: "c-" + key, Label: key, BalanceQuantity: null, BalanceAmount: null,
		Quantity: quantity, Amount: amount, DocumentText: "100", ContractCode: "VC-1", LoadCode: "CG1",
		SignedBalanceQuantity: null, SignedBalanceAmount: null, ...extra,
	};
}

QUnit.test("adjustmentCreateRequest: complemento só de valor manda valor, utilização e nenhuma quantidade", function (assert) {
	const result = adjustmentCreateRequest(state());
	assert.strictEqual(result.message, null);
	assert.deepEqual(result.body, { Type: "Complement", OriginInvoiceKey: "nf-1", OriginItemKey: "it-1", UsageCode: 12, Amount: 1000 });
});

QUnit.test("adjustmentCreateRequest: complemento com quantidade, condição, texto, carga e rateio em números", function (assert) {
	const result = adjustmentCreateRequest(state({
		ValueOnly: false, QuantityText: "2.000,5", PaymentConditionCode: "3", TaxPayerComments: "  texto ",
		ShipmentLoadKey: "load-1", Rows: [editorRow("a", "1.500", "750,00"), editorRow("b", "", "")],
	}));
	assert.strictEqual(result.message, null);
	assert.deepEqual(result.body, {
		Type: "Complement", OriginInvoiceKey: "nf-1", OriginItemKey: "it-1", UsageCode: 12, Quantity: 2000.5, Amount: 1000,
		PaymentConditionCode: 3, TaxPayerComments: "texto", ShipmentLoadKey: "load-1",
		DeliveryItemKeys: ["a"], SalesContractKeys: ["c-a"], Quantities: [1500], Amounts: [750],
	});
});

QUnit.test("adjustmentCreateRequest: devolução fiscal manda só a quantidade (o valor é do servidor)", function (assert) {
	const result = adjustmentCreateRequest(state({
		Type: "FiscalReturn", UsageCode: "", ValueOnly: false, QuantityText: "300", AmountText: "999,00", PaymentConditionCode: "7",
	}));
	assert.strictEqual(result.message, null);
	assert.deepEqual(result.body, { Type: "FiscalReturn", OriginInvoiceKey: "nf-1", OriginItemKey: "it-1", Quantity: 300 },
		"sem Amount, utilização nem condição de pagamento");
});

QUnit.test("adjustmentCreateRequest: recusas do cabeçalho em pt-BR, sem corpo", function (assert) {
	const refuse = (s: Partial<AdjustmentFormState>) => {
		const r = adjustmentCreateRequest(state(s));
		assert.strictEqual(r.body, null);
		return r.message;
	};
	assert.strictEqual(refuse({ OriginInvoiceKey: "" }), "Escolha a NF citada.");
	assert.strictEqual(refuse({ LineCount: 2, OriginItemKey: "" }), "Escolha a linha da NF citada.");
	assert.strictEqual(refuse({ UsageCode: "" }), "Informe a utilização do complemento.");
	assert.strictEqual(refuse({ AmountText: "" }), "Informe o valor do complemento.");
	assert.strictEqual(refuse({ AmountText: "1.0" }), "Valor do complemento inválido.");
	assert.strictEqual(refuse({ ValueOnly: false, QuantityText: "" }), "Informe a quantidade do complemento ou marque \"Só valor\".");
	assert.strictEqual(refuse({ ValueOnly: false, QuantityText: "x" }), "Quantidade inválida.");
	assert.strictEqual(refuse({ Type: "FiscalReturn", QuantityText: "" }), "Informe a quantidade da devolução fiscal.");
	assert.strictEqual(refuse({ PaymentConditionCode: "abc" }), "Condição de pagamento inválida.");
});

QUnit.test("adjustmentCreateRequest: condição de pagamento do SAP aceita inteiro com sinal (-1 = À Vista, 0, 12)", function (assert) {
	for (const [key, code] of [["-1", -1], ["0", 0], ["12", 12]] as const) {
		const result = adjustmentCreateRequest(state({ PaymentConditionCode: key }));
		assert.strictEqual(result.message, null, `"${key}" aceito`);
		assert.strictEqual(result.body.PaymentConditionCode, code, `"${key}" vai como o número ${code}`);
	}
});

QUnit.test("adjustmentCreateRequest: condição ilegível é recusada; vazia (a da NF citada) não vai no corpo", function (assert) {
	for (const key of ["abc", "1,5", "--1", "1-", "- 1", "+"]) {
		const result = adjustmentCreateRequest(state({ PaymentConditionCode: key }));
		assert.strictEqual(result.message, "Condição de pagamento inválida.", `"${key}" recusado`);
	}
	const empty = adjustmentCreateRequest(state({ PaymentConditionCode: "" }));
	assert.strictEqual(empty.message, null);
	assert.notOk("PaymentConditionCode" in empty.body, "sem condição escolhida: o servidor usa a da NF citada");
});

QUnit.test("paymentConditionChoices: item vazio \"A da NF citada\" primeiro; lista do SAP depois; falha = só o vazio", function (assert) {
	assert.deepEqual(paymentConditionChoices([
		{ Key: "-1", Code: "-1", Name: "À Vista" }, { Key: "12", Code: "12", Name: "30 dias" },
	]), [
		{ Key: "", Name: "A da NF citada" }, { Key: "-1", Name: "À Vista" }, { Key: "12", Name: "30 dias" },
	]);
	assert.deepEqual(paymentConditionChoices(null), [{ Key: "", Name: "A da NF citada" }], "leitura falhou");
	assert.deepEqual(paymentConditionChoices([]), [{ Key: "", Name: "A da NF citada" }], "SAP sem condição");
});

QUnit.test("adjustmentCreateRequest: confere o rateio antes de enviar e nunca deixa escapar exceção", function (assert) {
	assert.strictEqual(adjustmentCreateRequest(state({ Rows: [editorRow("a", "1,2,3", "")] })).message,
		"Quantidade inválida no rateio (a).");
	assert.strictEqual(adjustmentCreateRequest(state({ Rows: [editorRow("a", "10", "")] })).message,
		"Documento só de valor não ratea em kg.");
	assert.strictEqual(adjustmentCreateRequest(state({ Rows: [editorRow("a", "", "1.000,01")] })).message,
		"O rateio em R$ passa do total do documento (1.000,00).");
	assert.strictEqual(adjustmentCreateRequest(state({ ValueOnly: false, QuantityText: "100", Rows: [editorRow("a", "100,5", "")] })).message,
		"O rateio em kg passa do total do documento (100).", "linha em kg: a quantidade é o teto em kg");
	assert.strictEqual(adjustmentCreateRequest(state({
		ValueOnly: false, QuantityText: "100", UnitOfMeasureCode: "SC", KgFactor: undefined, Rows: [editorRow("a", "6.000", "")],
	})).message, null, "outra unidade: o kg do documento é do servidor");
});

QUnit.test("adjustmentAllocateRequest: teto = o que falta ratear; corpo com chave e coleções", function (assert) {
	const ok = adjustmentAllocateRequest("doc-1", "Complement", 100, 50, [editorRow("a", "100", "50,00")]);
	assert.strictEqual(ok.message, null);
	assert.deepEqual(ok.body, { Key: "doc-1", DeliveryItemKeys: ["a"], SalesContractKeys: ["c-a"], Quantities: [100], Amounts: [50] });
	assert.strictEqual(adjustmentAllocateRequest("doc-1", "Complement", 100, 50, [editorRow("a", "100,002", "")]).message,
		"O rateio em kg passa do que falta ratear (100).");
	assert.strictEqual(adjustmentAllocateRequest("doc-1", "FiscalReturn", 0, 50, [editorRow("a", "", "")]).message,
		"Informe ao menos uma entrega para ratear.");
	assert.strictEqual(adjustmentAllocateRequest("doc-1", "FiscalReturn", 10, 50, [editorRow("a", "x", "")]).message,
		"Quantidade inválida no rateio (a).");
});

QUnit.test("editorRows: todas as entregas, saldo com sinal para ver e em módulo só quando é do sinal do tipo", function (assert) {
	const rows = editorRows([], [delivery("a", 1500, 3000), delivery("b", -200, -400, { TaxDocumentNumber: "", InvoiceNumber: "77" })], "Complement");
	assert.deepEqual(rows.map(r => r.DeliveryItemKey), ["a", "b"]);
	assert.strictEqual(rows[0].SignedBalanceQuantity, 1500);
	assert.strictEqual(rows[0].BalanceQuantity, 1500);
	assert.strictEqual(rows[0].Label, "NF 100 / VC-1");
	assert.strictEqual(rows[1].SignedBalanceQuantity, -200);
	assert.strictEqual(rows[1].BalanceQuantity, null, "sobra num complemento: sem teto de aviso");
	assert.strictEqual(rows[1].DocumentText, "77", "sem número fiscal, o do documento");
	assert.strictEqual(rows[0].Quantity, "");
	assert.strictEqual(rows[0].Amount, "");

	const returns = editorRows([], [delivery("b", -200, -400)], "FiscalReturn");
	assert.strictEqual(returns[0].BalanceQuantity, 200);
	assert.strictEqual(returns[0].BalanceAmount, 400);
});

QUnit.test("editorRows: nova busca mantém as linhas já digitadas e não duplica entrega × contrato", function (assert) {
	const typed = editorRow("a", "10", "", { SalesContractKey: "c-a" });
	const blank = editorRow("z", "", "");
	const rows = editorRows([typed, blank], [delivery("a", 1500, 3000), delivery("b", 5, 5)], "Complement");
	assert.deepEqual(rows.map(r => r.DeliveryItemKey), ["a", "b"], "z (vazia) sai; a fica uma vez, com o digitado");
	assert.strictEqual(rows[0].Quantity, "10");
});

QUnit.test("fillFromBalance: preenche só as linhas vazias com saldo do tipo; só valor não preenche kg", function (assert) {
	const rows = [
		editorRow("a", "", "", { BalanceQuantity: 1500, BalanceAmount: 3000.5 }),
		editorRow("b", "7", "", { BalanceQuantity: 100, BalanceAmount: 100 }),
		editorRow("c", "", "", { BalanceQuantity: null, BalanceAmount: null }),
	];
	const filled = fillFromBalance(rows, false);
	assert.strictEqual(filled[0].Quantity, "1.500");
	assert.strictEqual(filled[0].Amount, "3.000,50");
	assert.strictEqual(filled[1].Quantity, "7", "digitado não muda");
	assert.strictEqual(filled[1].Amount, "");
	assert.strictEqual(filled[2].Quantity, "");
	assert.strictEqual(rows[0].Quantity, "", "não muta a entrada");
	assert.strictEqual(fillFromBalance(rows, true)[0].Quantity, "", "só valor");
	assert.strictEqual(fillFromBalance(rows, true)[0].Amount, "3.000,50");
});

QUnit.test("allocationSummary: total rateado × documento, sem lançar com número ilegível", function (assert) {
	const rows = [editorRow("a", "1.000", "500,00"), editorRow("b", "500,5", "250,25")];
	assert.strictEqual(allocationSummary(rows, 2000, 1000), "Rateado: 1.500,5 kg · R$ 750,25 de 2.000 kg · R$ 1.000,00");
	assert.strictEqual(allocationSummary(rows, null, 1000), "Rateado: 1.500,5 kg · R$ 750,25 de R$ 1.000,00");
	assert.strictEqual(allocationSummary(rows, null, null), "Rateado: 1.500,5 kg · R$ 750,25");
	assert.strictEqual(allocationSummary([editorRow("a", "x", "")], 10, 10), "Quantidade inválida no rateio (a).");
});

QUnit.test("normalizeAdjustmentRow: camelCase da ação, números e saldo a ratear", function (assert) {
	const r = normalizeAdjustmentRow({
		key: "k", invoiceNumber: "S1", type: "FiscalReturn", invoiceStatus: "Confirmed", nfeStatus: "Authorized",
		taxDocumentNumber: "123", invoiceDate: "2026-12-20T00:00:00", cardCode: "C1", cardName: "Cliente",
		originInvoiceNumber: "S0", originTaxDocumentNumber: "99", loadCode: "CG1", quantity: "1500.5", amount: 10,
		remainingQuantity: 0.0004, remainingAmount: "0.01",
	});
	assert.strictEqual(r.Key, "k");
	assert.strictEqual(r.TypeText, "Devolução fiscal");
	assert.strictEqual(r.Quantity, 1500.5);
	assert.strictEqual(r.RemainingAmount, 0.01);
	assert.strictEqual(r.HasRemaining, true, "R$ 0,01 ainda a ratear");
	assert.strictEqual(r.OriginText, "99");
	assert.strictEqual(normalizeAdjustmentRow({ remainingQuantity: 0.0004, remainingAmount: 0.004 }).HasRemaining, false);
	assert.strictEqual(normalizeAdjustmentRow({ Key: "K", RemainingQuantity: 5 }).Key, "K", "PascalCase também");
});

QUnit.test("canAllocateAdjustment: só com permissão, saldo e documento não cancelado", function (assert) {
	const row = normalizeAdjustmentRow({ invoiceStatus: "Confirmed", remainingQuantity: 10, remainingAmount: 0 });
	assert.strictEqual(canAllocateAdjustment(row, true), true);
	assert.strictEqual(canAllocateAdjustment(row, false), false);
	assert.strictEqual(canAllocateAdjustment({ ...row, InvoiceStatus: "Cancelled" }, true), false);
	assert.strictEqual(canAllocateAdjustment({ ...row, HasRemaining: false }, true), false);
});

QUnit.test("allocateValueOnly: flag do servidor quando há; senão complemento sem kg a ratear", function (assert) {
	assert.strictEqual(allocateValueOnly("Complement", undefined, 1500), false, "complemento com kg a ratear: kg liberado");
	assert.strictEqual(allocateValueOnly("Complement", undefined, 0), true, "sem kg a ratear: só valor");
	assert.strictEqual(allocateValueOnly("Complement", true, 1500), true, "flag do servidor manda");
	assert.strictEqual(allocateValueOnly("Complement", false, 0), false);
	assert.strictEqual(allocateValueOnly("FiscalReturn", undefined, 0), false, "devolução fiscal nunca é só valor");
	assert.strictEqual(allocateValueOnly("FiscalReturn", true, 0), false);
});

QUnit.test("ratear depois: complemento com kg preenche kg; só valor e devolução seguem a regra", function (assert) {
	const rows = [editorRow("a", "", "", { BalanceQuantity: 1500, BalanceAmount: 3000 })];
	assert.strictEqual(fillFromBalance(rows, allocateValueOnly("Complement", undefined, 1500))[0].Quantity, "1.500");
	assert.strictEqual(fillFromBalance(rows, allocateValueOnly("Complement", undefined, 0))[0].Quantity, "");
	assert.strictEqual(fillFromBalance(rows, allocateValueOnly("FiscalReturn", undefined, 0))[0].Quantity, "1.500");
	assert.strictEqual(kgEditable("Complement", false), true);
	assert.strictEqual(kgEditable("Complement", true), false);
	assert.strictEqual(kgEditable("FiscalReturn", true), true);
});

QUnit.test("originInvoiceFilter: confirmada, com nota no SAP, do cliente; devolução exige emitida pelo Siagro", function (assert) {
	assert.strictEqual(originInvoiceFilter("Complement", "C'1", ""),
		"InvoiceType eq 'Normal' and InvoiceStatus eq 'Confirmed' and SapDocEntry ne null and CardCode eq 'C''1'");
	assert.strictEqual(originInvoiceFilter("FiscalReturn", "C1", "ShipmentLoadKey eq 123"),
		"InvoiceType eq 'Normal' and InvoiceStatus eq 'Confirmed' and SapDocEntry ne null and CardCode eq 'C1'"
		+ " and SapDraftEntry ne null and TaxDocumentIssuedByThirdParty eq false and (ShipmentLoadKey eq 123)");
});


QUnit.test("seededQuantity: o kg do seed só fica em linha KG; outra unidade limpa e explica", function (assert) {
	assert.deepEqual(seededQuantity(12000, "12.000", "KG", "12.000"), { quantityText: "12.000", note: "" }, "linha KG mantém");
	assert.deepEqual(seededQuantity(12000, "12.000", "kg", ""), { quantityText: "12.000", note: "" }, "volta a KG: devolve o seed");
	assert.deepEqual(seededQuantity(12000, "12.000", "SC", "12.000"),
		{ quantityText: "", note: "Saldo da carga: 12.000,000 kg. Informe a quantidade em SC da NF." }, "SC limpa e avisa");
	assert.deepEqual(seededQuantity(12000, "12.000", "SC", "200"), { quantityText: "200", note: "" }, "digitado pelo usuário fica");
	assert.deepEqual(seededQuantity(12000, "12.000", "KG", "150"), { quantityText: "150", note: "" });
	assert.deepEqual(seededQuantity(null, "", "SC", "30"), { quantityText: "30", note: "" }, "sem seed nada muda");
	assert.deepEqual(seededQuantity(12000, "12.000", "", "12.000"), { quantityText: "12.000", note: "" }, "linha ainda desconhecida");
});

QUnit.test("normalizeAdjustmentRow: ValueOnly da lista vence a dedução; ausente = undefined", function (assert) {
	const flagged = normalizeAdjustmentRow({ type: "Complement", valueOnly: true, remainingQuantity: 0 });
	assert.strictEqual(flagged.ValueOnly, true);
	assert.strictEqual(allocateValueOnly("Complement", flagged.ValueOnly, flagged.RemainingQuantity), true);
	const notFlagged = normalizeAdjustmentRow({ type: "Complement", ValueOnly: false, remainingQuantity: 0 });
	assert.strictEqual(notFlagged.ValueOnly, false, "PascalCase também");
	assert.strictEqual(allocateValueOnly("Complement", notFlagged.ValueOnly, notFlagged.RemainingQuantity), false, "flag vence o palpite");
	const absent = normalizeAdjustmentRow({ type: "Complement", remainingQuantity: 0 });
	assert.strictEqual(absent.ValueOnly, undefined, "backend antigo: sem flag");
	assert.strictEqual(allocateValueOnly("Complement", absent.ValueOnly, absent.RemainingQuantity), true, "deduz como antes");
});

/* ---- D-A: proposta limitada pelo documento (o caminho real do diálogo: editorRows + fillFromBalance) ---- */

function proposed(deliveries: FiscalCoverageDelivery[], type: "Complement" | "FiscalReturn", valueOnly: boolean, cap?: { quantity?: number; amount?: number }) {
	return fillFromBalance(editorRows([], deliveries, type), valueOnly, cap);
}

QUnit.test("fillFromBalance com teto: o repro (saldo 7.990 / 2.100 kg, preço 2,00 → 2.100 kg e R$ 4.200)", function (assert) {
	const rows = proposed([delivery("a", -2100, -7990)], "FiscalReturn", false, { quantity: 2100, amount: 4200 });
	assert.strictEqual(rows[0].Quantity, "2.100");
	assert.strictEqual(rows[0].Amount, "4.200,00");
	assert.strictEqual(rows[0].BalanceAmount, 7990, "o saldo da entrega continua o real");
	assert.strictEqual(proposed([delivery("a", -2100, -7990)], "FiscalReturn", false)[0].Amount, "7.990,00", "sem teto, o saldo");
	assert.strictEqual(proposed([delivery("a", -2100, -7990)], "FiscalReturn", false, { quantity: undefined, amount: undefined })[0].Amount, "7.990,00",
		"dimensão desconhecida não limita");
});

QUnit.test("fillFromBalance com teto: várias entregas, na ordem, sem perder nem inventar centavo", function (assert) {
	const list = [delivery("a", -700.5, -3000.01), delivery("b", -700.25, -3000.01), delivery("c", -699.25, -1990.01)];
	const rows = proposed(list, "FiscalReturn", false, { quantity: 1500, amount: 4200.01 });
	assert.deepEqual(rows.map(r => r.Amount), ["3.000,01", "1.200,00", ""]);
	assert.deepEqual(rows.map(r => r.Quantity), ["700,5", "700,25", "99,25"]);
	const sum = (xs: string[]) => xs.reduce((t, x) => t + (Number(x.replace(/\./g, "").replace(",", ".")) || 0), 0);
	assert.strictEqual(Math.round(sum(rows.map(r => r.Amount)) * 100), 420001);
	assert.strictEqual(Math.round(sum(rows.map(r => r.Quantity)) * 1000), 1500000);
	assert.deepEqual(proposed(list, "FiscalReturn", false, { quantity: 0, amount: 0 }).map(r => [r.Quantity, r.Amount]),
		[["", ""], ["", ""], ["", ""]], "teto 0 conhecido não propõe nada");
});

QUnit.test("fillFromBalance com teto: complemento abaixo do saldo e só valor (kg 0)", function (assert) {
	const list = [delivery("a", 100, 500), delivery("b", 50, 250)];
	assert.deepEqual(proposed(list, "Complement", true, { quantity: 0, amount: 600 }).map(r => [r.Quantity, r.Amount]),
		[["", "500,00"], ["", "100,00"]]);
	assert.deepEqual(proposed(list, "Complement", false, { quantity: 120, amount: 400 }).map(r => [r.Quantity, r.Amount]),
		[["100", "400,00"], ["20", ""]]);
});

QUnit.test("fillFromBalance com teto: ratear depois (o que falta ratear) e linhas já digitadas contam", function (assert) {
	const list = [delivery("a", 100, 500), delivery("b", 50, 250)];
	assert.deepEqual(proposed(list, "Complement", false, { quantity: 120, amount: 700 }).map(r => [r.Quantity, r.Amount]),
		[["100", "500,00"], ["20", "200,00"]]);
	const mixed = [editorRow("a", "500", "1.000,00"),
		editorRow("b", "", "", { BalanceQuantity: 1000, BalanceAmount: 3000.01 }), editorRow("c", "", "", { BalanceQuantity: 1100, BalanceAmount: 4989.99 })];
	assert.deepEqual(fillFromBalance(mixed, false, { quantity: 2100, amount: 4200 }).map(r => [r.Quantity, r.Amount]),
		[["500", "1.000,00"], ["1.000", "3.000,01"], ["600", "199,99"]]);
});

QUnit.test("adjustmentCreateRequest: devolução fiscal confere o rateio em R$ contra quantidade × preço antes de enviar", function (assert) {
	const base = state({ Type: "FiscalReturn", ValueOnly: false, QuantityText: "2.100", UnitPrice: 2, UsageCode: "" });
	assert.strictEqual(adjustmentCreateRequest({ ...base, Rows: [editorRow("a", "2.100", "7.990,00")] }).message,
		"O rateio em R$ passa do total do documento (4.200,00).");
	assert.strictEqual(adjustmentCreateRequest({ ...base, Rows: [editorRow("a", "2.100", "4.200,00")] }).message, null);
	assert.strictEqual(adjustmentCreateRequest({ ...base, UnitPrice: undefined, Rows: [editorRow("a", "2.100", "7.990,00")] }).message, null,
		"preço desconhecido: quem confere é o servidor");
});

QUnit.test("adjustmentCreateRequest: kg do documento = quantidade × fator da linha (SC), também antes de Emitir", function (assert) {
	const base = state({ Type: "FiscalReturn", ValueOnly: false, QuantityText: "35", UnitOfMeasureCode: "SC", KgFactor: 60, UsageCode: "" });
	assert.strictEqual(adjustmentCreateRequest({ ...base, Rows: [editorRow("a", "2.100,002", "")] }).message,
		"O rateio em kg passa do total do documento (2.100).");
	assert.strictEqual(adjustmentCreateRequest({ ...base, Rows: [editorRow("a", "2.100", "")] }).message, null);
	assert.strictEqual(adjustmentCreateRequest({ ...base, KgFactor: undefined, Rows: [editorRow("a", "99.999", "")] }).message, null,
		"fator desconhecido: o servidor julga");
});

function decimals(n: number): number {
	const text = String(n);
	return text.includes(".") ? text.split(".")[1].length : 0;
}

QUnit.test("adjustmentCreateRequest: 34,9996 SC × 60 vira 35 SC = 2.100 kg; o rateio de 2.100 kg cabe", function (assert) {
	const result = adjustmentCreateRequest(state({
		Type: "FiscalReturn", UsageCode: "", ValueOnly: false, QuantityText: "34,9996", UnitOfMeasureCode: "SC", KgFactor: 60,
		UnitPrice: 10, Rows: [editorRow("a", "2.100", "350,00")],
	}));
	assert.strictEqual(result.message, null, "sem o arredondamento o teto seria 2.099,976 kg e o rateio seria recusado");
	assert.strictEqual(result.body.Quantity, 35);
	assert.deepEqual(result.body.Quantities, [2100]);
});

QUnit.test("adjustmentCreateRequest: quantidade e valor do documento vão com no máximo 3 e 2 casas, meio para o par", function (assert) {
	const body = adjustmentCreateRequest(state({
		ValueOnly: false, QuantityText: "10,0005", AmountText: "1.000,005",
		Rows: [editorRow("a", "1,0015", "0,135"), editorRow("b", "2,12345", "3,14159")],
	})).body;
	assert.strictEqual(body.Quantity, 10, "10,0005 → 10,000");
	assert.strictEqual(body.Amount, 1000, "1.000,005 → 1.000,00");
	assert.deepEqual(body.Quantities, [1.002, 2.123]);
	assert.deepEqual(body.Amounts, [0.14, 3.14]);
	const all = [body.Quantity as number, ...(body.Quantities as number[])];
	assert.ok(all.every(n => decimals(n) <= 3), "kg com até 3 casas");
	assert.ok([body.Amount as number, ...(body.Amounts as number[])].every(n => decimals(n) <= 2), "R$ com até 2 casas");
	assert.strictEqual(adjustmentCreateRequest(state({ AmountText: "1.000,015" })).body.Amount, 1000.02, "1.000,015 → 1.000,02");
});

QUnit.test("adjustmentAllocateRequest: corpo com no máximo 3 e 2 casas", function (assert) {
	const body = adjustmentAllocateRequest("k", "FiscalReturn", 10, 100, [editorRow("a", "1,0005", "0,125")]).body;
	assert.deepEqual(body, { Key: "k", DeliveryItemKeys: ["a"], SalesContractKeys: ["c-a"], Quantities: [1], Amounts: [0.12] });
});

QUnit.test("allocateLaterTexts: só a tela avulsa diz \"nesta tela\"; da carga sem permissão não aponta tela fechada", function (assert) {
	const standalone = allocateLaterTexts(false, true);
	assert.strictEqual(standalone.note, "Opcional: sem rateio o documento é emitido e fica com saldo a ratear nesta tela.");
	assert.strictEqual(standalone.confirm, " Sem rateio: rateie depois nesta tela.");

	const loadManager = allocateLaterTexts(true, true);
	assert.strictEqual(loadManager.note, "Opcional: sem rateio o documento é emitido e fica com saldo a ratear.");
	assert.strictEqual(loadManager.confirm, " Sem rateio: rateie depois em \"Ajustes fiscais de venda\".");

	const loadUser = allocateLaterTexts(true, false);
	assert.strictEqual(loadUser.note, "Opcional: sem rateio o documento é emitido e fica com saldo a ratear.");
	assert.strictEqual(loadUser.confirm, " Sem rateio: peça a quem tem acesso a \"Ajustes fiscais de venda\" para ratear.");
	assert.notOk(/nesta tela/.test(loadUser.note + loadUser.confirm));
});

QUnit.test("adjustmentListBlockMessage: falha, cobertura desligada/STANDALONE e falta de permissão são frases diferentes", function (assert) {
	const options = (o: Partial<FiscalCoverageOptions>): FiscalCoverageOptions => ({
		Enabled: true, AdvanceBillingEnabled: false, StartDate: null as string, CanManage: false, AdjustmentsEnabled: true,
		CanManageAdjustments: true, PurchaseEnabled: false,
		FutureDeliveryMotherUsageCode: null, FutureDeliveryRemittanceUsageCode: null, ...o,
	});
	assert.strictEqual(adjustmentListBlockMessage(options({}), true),
		"Não foi possível ler as opções dos ajustes fiscais. Atualize a página para tentar de novo.");
	assert.strictEqual(adjustmentListBlockMessage(options({ Enabled: false, CanManageAdjustments: false }), false),
		"Os ajustes fiscais não estão ligados nesta empresa.", "também para ADMIN: o servidor manda tudo desligado");
	assert.strictEqual(adjustmentListBlockMessage(options({ CanManageAdjustments: false }), false),
		"Você não tem permissão para ajustes fiscais.");
	assert.strictEqual(adjustmentListBlockMessage(options({ AdjustmentsEnabled: false }), false), null,
		"chave \"Ajustes fiscais\" desligada só barra criar: a lista e o ratear seguem");
	assert.strictEqual(adjustmentListBlockMessage(options({}), false), null);
});

QUnit.test("adjustmentContractValueHelp: aprovado OU encerrado (o ajuste vem depois da entrega)", function (assert) {
	assert.strictEqual(adjustmentContractValueHelp("C1").staticFilter, "Status eq 'Approved' or Status eq 'Finished'");
	assert.strictEqual(adjustmentContractValueHelp("").staticFilter, "Status eq 'Approved' or Status eq 'Finished'");
});

QUnit.test("adjustmentContractValueHelp: com cliente filtra por ele; sem cliente manda um filtro que casa tudo", function (assert) {
	const withCustomer = adjustmentContractValueHelp("C1").filters;
	assert.strictEqual(withCustomer.length, 1);
	assert.deepEqual([withCustomer[0].getPath(), withCustomer[0].getOperator(), withCustomer[0].getValue1()], ["CardCode", "EQ", "C1"]);

	// Lista vazia não substitui o filtro da abertura anterior no diálogo reaproveitado: o cliente antigo ficaria.
	for (const cleared of ["", null, undefined, "  "]) {
		const filters = adjustmentContractValueHelp(cleared).filters;
		assert.strictEqual(filters.length, 1, `cliente ${JSON.stringify(cleared)}: ainda manda um filtro`);
		assert.deepEqual([filters[0].getPath(), filters[0].getOperator(), filters[0].getValue1()], ["CardCode", "NE", ""],
			"casa todo contrato");
	}
});

QUnit.test("normalizeAdjustmentRow: IssuedByCustomer troca o texto do tipo", function (assert) {
	const mine = normalizeAdjustmentRow({ key: "k", type: "FiscalReturn", issuedByCustomer: true });
	assert.strictEqual(mine.IssuedByCustomer, true);
	assert.strictEqual(mine.TypeText, "Devolução do cliente");
	const plain = normalizeAdjustmentRow({ key: "k", type: "FiscalReturn" });
	assert.strictEqual(plain.IssuedByCustomer, false);
	assert.strictEqual(plain.TypeText, "Devolução fiscal");
});
