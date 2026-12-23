import {
	AccountingAdjustmentState, canAdjustAccounting, accountingAdjustmentSeed, validateAccountingAdjustment,
	accountingAdjustmentBody,
} from "siagrob1/helpers/AccountingAdjustmentHelpers";
import {
	FiscalCoverageDelivery, FiscalCoverageOptions, normalizeCoverageOptions, normalizeCoverage,
} from "siagrob1/helpers/FiscalCoverageHelpers";

QUnit.module("AccountingAdjustmentHelpers");

function delivery(overrides: Record<string, unknown> = {}): FiscalCoverageDelivery {
	return normalizeCoverage({
		deliveries: [{
			deliveryItemKey: "d1", salesContractKey: "c1", assessment: "Final", balanceQuantity: -500, balanceAmount: -450,
			...overrides,
		}],
	}).Deliveries[0];
}

const ENABLED: FiscalCoverageOptions = normalizeCoverageOptions({ enabled: true, adjustmentsEnabled: true, canManageAdjustments: true });

QUnit.test("canAdjustAccounting: só definitiva, com saldo, ligado e com permissão", function (assert) {
	assert.strictEqual(canAdjustAccounting(delivery(), ENABLED), true);
	assert.strictEqual(canAdjustAccounting(delivery({ assessment: "Provisional" }), ENABLED), false, "provisória");
	assert.strictEqual(canAdjustAccounting(delivery({ assessment: "None" }), ENABLED), false, "sem apuração");
	assert.strictEqual(canAdjustAccounting(delivery({ balanceQuantity: 0, balanceAmount: 0 }), ENABLED), false, "saldo zero");
	assert.strictEqual(canAdjustAccounting(delivery({ balanceQuantity: null, balanceAmount: null }), ENABLED), false, "saldo desconhecido");
	assert.strictEqual(canAdjustAccounting(delivery({ balanceQuantity: 0, balanceAmount: 0.01 }), ENABLED), true, "só o valor");
	assert.strictEqual(canAdjustAccounting(delivery(), { ...ENABLED, CanManageAdjustments: false }), false, "sem permissão");
	assert.strictEqual(canAdjustAccounting(delivery(), { ...ENABLED, AdjustmentsEnabled: false }), false, "desligado");
	assert.strictEqual(canAdjustAccounting(null, ENABLED), false);
});

QUnit.test("accountingAdjustmentSeed é o saldo do par com o sinal, em texto pt-BR", function (assert) {
	assert.deepEqual(accountingAdjustmentSeed(delivery()), { Quantity: "-500", Amount: "-450,00" });
	assert.deepEqual(accountingAdjustmentSeed(delivery({ balanceQuantity: 1234.5, balanceAmount: 2000 })),
		{ Quantity: "1.234,5", Amount: "2.000,00" });
	assert.deepEqual(accountingAdjustmentSeed(delivery({ balanceQuantity: 0, balanceAmount: null })), { Quantity: "", Amount: "" },
		"zero e desconhecido não propõem nada");
});

function state(overrides: Partial<AccountingAdjustmentState> = {}): AccountingAdjustmentState {
	return {
		DeliveryItemKey: "d1", SalesContractKey: "c1", Quantity: "-500", Amount: "-450,00", Reason: " quebra definitiva ",
		AccountingReference: " LC-77 ", ...overrides,
	};
}

QUnit.test("validateAccountingAdjustment: mensagens fixas", function (assert) {
	assert.strictEqual(validateAccountingAdjustment(state()), "");
	assert.strictEqual(validateAccountingAdjustment(state({ Reason: "  " })), "Informe o motivo do ajuste contábil.");
	assert.strictEqual(validateAccountingAdjustment(state({ AccountingReference: "" })), "Informe a referência do lançamento contábil.");
	assert.strictEqual(validateAccountingAdjustment(state({ Quantity: "", Amount: "" })), "Informe kg ou valor do ajuste contábil.");
	assert.strictEqual(validateAccountingAdjustment(state({ Quantity: "0", Amount: "0,00" })), "Informe kg ou valor do ajuste contábil.");
	assert.strictEqual(validateAccountingAdjustment(state({ Quantity: "", Amount: "-450,00" })), "", "só valor basta");
	assert.strictEqual(validateAccountingAdjustment(state({ Quantity: "5.5" })), "Quantidade inválida.");
	assert.strictEqual(validateAccountingAdjustment(state({ Amount: "x" })), "Valor inválido.");
});

QUnit.test("accountingAdjustmentBody: nomes do servidor, números com o sinal do saldo, textos aparados", function (assert) {
	assert.deepEqual(accountingAdjustmentBody(state()), {
		DeliveryItemKey: "d1", SalesContractKey: "c1", Quantity: -500, Amount: -450, Reason: "quebra definitiva",
		AccountingReference: "LC-77",
	});
	const only = accountingAdjustmentBody(state({ Quantity: "", Amount: "10,005" }));
	assert.strictEqual(only.Quantity, 0);
	assert.strictEqual(only.Amount, 10, "meio para o par em 2 casas");
});
