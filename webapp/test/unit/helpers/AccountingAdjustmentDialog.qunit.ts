import {
	accountingAdjustmentPairs, accountingAdjustmentSearchBody, accountingAdjustmentStateFor, canAdjustAccountingRow,
	emptyAccountingAdjustmentSearch,
} from "siagrob1/helpers/AccountingAdjustmentDialog";
import { FiscalCoverageDelivery, normalizeCoverage } from "siagrob1/helpers/FiscalCoverageHelpers";

QUnit.module("AccountingAdjustmentDialog");

function delivery(overrides: Record<string, unknown> = {}): FiscalCoverageDelivery {
	return normalizeCoverage({
		deliveries: [{
			deliveryItemKey: "d1", salesContractKey: "c1", invoiceNumber: "D100", taxDocumentNumber: "4567", contractCode: "CT-1",
			loadCode: "L9", assessment: "Final", balanceQuantity: -500, balanceAmount: -450,
			...overrides,
		}],
	}).Deliveries[0];
}

QUnit.test("accountingAdjustmentStateFor: o par escolhido, kg e R$ do saldo com sinal, motivo e referência ficam", function (assert) {
	const state = accountingAdjustmentStateFor(delivery(), { Reason: "quebra definitiva", AccountingReference: "LC-77" });
	assert.strictEqual(state.DeliveryItemKey, "d1");
	assert.strictEqual(state.SalesContractKey, "c1");
	assert.strictEqual(state.Quantity, "-500", "o saldo do par, com o sinal");
	assert.strictEqual(state.Amount, "-450,00");
	assert.strictEqual(state.Reason, "quebra definitiva", "trocar de par não apaga o que já foi digitado");
	assert.strictEqual(state.AccountingReference, "LC-77");
	assert.strictEqual(state.PairText, "NF 4567 / CT-1", "número fiscal e contrato");
	assert.strictEqual(state.BalanceText, "Saldo: -500 kg · R$ -450,00");
});

QUnit.test("accountingAdjustmentStateFor: saldo positivo, só de valor, sem par e sem nada digitado", function (assert) {
	const positive = accountingAdjustmentStateFor(delivery({ balanceQuantity: 1234.5, balanceAmount: 2000, taxDocumentNumber: "" }), null);
	assert.strictEqual(positive.Quantity, "1.234,5");
	assert.strictEqual(positive.Amount, "2.000,00");
	assert.strictEqual(positive.Reason, "");
	assert.strictEqual(positive.AccountingReference, "");
	assert.strictEqual(positive.PairText, "NF D100 / CT-1", "sem número fiscal, o do documento");

	const valueOnly = accountingAdjustmentStateFor(delivery({ balanceQuantity: 0, balanceAmount: -12.5 }), null);
	assert.strictEqual(valueOnly.Quantity, "", "kg zero não propõe nada");
	assert.strictEqual(valueOnly.Amount, "-12,50");

	const unknown = accountingAdjustmentStateFor(delivery({ balanceQuantity: null, balanceAmount: null }), null);
	assert.strictEqual(unknown.BalanceText, "Saldo: desconhecido", "saldo nulo não vira zero");

	const none = accountingAdjustmentStateFor(null, { Reason: "x", AccountingReference: "y" });
	assert.strictEqual(none.DeliveryItemKey, "");
	assert.strictEqual(none.SalesContractKey, "");
	assert.strictEqual(none.Quantity, "");
	assert.strictEqual(none.PairText, "");
	assert.strictEqual(none.Reason, "x");
});

QUnit.test("accountingAdjustmentPairs: uma linha por entrega e contrato, só o que se pode ajustar", function (assert) {
	const pairs = accountingAdjustmentPairs([
		delivery(),
		delivery(),
		delivery({ salesContractKey: "c2", contractCode: "CT-2", balanceQuantity: 300, balanceAmount: 270 }),
		delivery({ deliveryItemKey: "d3", assessment: "Provisional" }),
		delivery({ deliveryItemKey: "d4", balanceQuantity: 0, balanceAmount: 0 }),
	]);
	assert.deepEqual(pairs.map(p => `${p.DeliveryItemKey}|${p.SalesContractKey}`), ["d1|c1", "d1|c2"],
		"repetida, provisória e sem saldo ficam de fora");
	assert.strictEqual(pairs[0].DocumentText, "NF 4567");
	assert.strictEqual(pairs[0].ContractCode, "CT-1");
	assert.strictEqual(pairs[0].LoadCode, "L9");
	assert.strictEqual(pairs[0].BalanceQuantity, -500);
	assert.strictEqual(pairs[1].BalanceAmount, 270);
	assert.deepEqual(accountingAdjustmentPairs(null), []);
});

QUnit.test("canAdjustAccountingRow: a regra de canAdjustAccounting pelas partes do binding", function (assert) {
	assert.strictEqual(canAdjustAccountingRow("Final", -500, -450, true, true), true);
	assert.strictEqual(canAdjustAccountingRow("Provisional", -500, -450, true, true), false, "provisória");
	assert.strictEqual(canAdjustAccountingRow("Final", 0, 0, true, true), false, "sem saldo");
	assert.strictEqual(canAdjustAccountingRow("Final", null, null, true, true), false, "saldo desconhecido");
	assert.strictEqual(canAdjustAccountingRow("Final", -500, -450, false, true), false, "ajustes desligados");
	assert.strictEqual(canAdjustAccountingRow("Final", -500, -450, true, false), false, "sem permissão");
});

QUnit.test("accountingAdjustmentSearchBody: cliente, só definitivas com saldo e os filtros preenchidos", function (assert) {
	assert.deepEqual(accountingAdjustmentSearchBody("C001", emptyAccountingAdjustmentSearch()),
		{ CardCode: "C001", OnlyFinalWithBalance: true });
	assert.deepEqual(accountingAdjustmentSearchBody("C001", {
		...emptyAccountingAdjustmentSearch(), ItemCode: "SOJA", SalesContractKey: "k1", SalesContractCode: "CT-1",
		CustomerContractNumber: " 77 ", TaxDocumentNumber: "", InvoiceNumber: "D1", LoadCode: "  ",
	}), {
		CardCode: "C001", OnlyFinalWithBalance: true, ItemCode: "SOJA", SalesContractKey: "k1", CustomerContractNumber: "77",
		InvoiceNumber: "D1",
	}, "o código do contrato é só da tela; texto aparado; vazio não vai");
});

QUnit.test("F-2: accountingAdjustmentStateFor guarda o saldo numérico do par (null = desconhecido)", function (assert) {
	const state = accountingAdjustmentStateFor(delivery(), null);
	assert.strictEqual(state.BalanceQuantity, -500);
	assert.strictEqual(state.BalanceAmount, -450);
	const unknown = accountingAdjustmentStateFor(delivery({ balanceQuantity: null, balanceAmount: 12.5 }), null);
	assert.strictEqual(unknown.BalanceQuantity, null, "desconhecido não vira zero");
	assert.strictEqual(unknown.BalanceAmount, 12.5);
	const none = accountingAdjustmentStateFor(null, null);
	assert.strictEqual(none.BalanceQuantity, null, "sem par");
	assert.strictEqual(none.BalanceAmount, null);
});
