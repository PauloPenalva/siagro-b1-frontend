import {
	suggestAdjustmentType, proposeAllocations, allocationTotals, validateAdjustment, allocationPayload,
	overBalanceWarning, adjustmentTypeText, AdjustmentAllocationRow,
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
	const totals = allocationTotals([row("a", "0,1", "0,10"), row("b", "0,2", "0,20"), row("c", "1.000,5", "10,05"), row("d", "", "abc")]);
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
