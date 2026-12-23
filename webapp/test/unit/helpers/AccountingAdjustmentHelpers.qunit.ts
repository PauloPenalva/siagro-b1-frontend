import {
	AccountingAdjustmentState, canAdjustAccounting, accountingAdjustmentSeed, validateAccountingAdjustment,
	accountingAdjustmentBody, accountingAdjustmentWarnings,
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

/* Revisão final da parte B (F-2): o servidor não confere sinal nem tamanho; o diálogo avisa e pede confirmação. */

QUnit.module("AccountingAdjustmentHelpers - avisos de saldo (F-2)");

const BALANCE = { BalanceQuantity: -500, BalanceAmount: -450 };

QUnit.test("accountingAdjustmentWarnings: igual ao saldo, vazio e zero não avisam", function (assert) {
	assert.deepEqual(accountingAdjustmentWarnings(state(), BALANCE), [], "o saldo, com o sinal");
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "-499,999", Amount: "-449,99" }), BALANCE), [], "dentro do saldo");
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "", Amount: "0" }), BALANCE), [], "vazio e zero");
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "-500,0004", Amount: "-450,004" }), BALANCE), [],
		"abaixo da tolerância (0,001 kg e 0,005 R$)");
});

QUnit.test("accountingAdjustmentWarnings: 1 g acima do saldo avisa só o kg", function (assert) {
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "-500,001" }), BALANCE),
		["kg: -500,001 kg passa do saldo de -500 kg."]);
	assert.deepEqual(accountingAdjustmentWarnings(state({ Amount: "-450,01" }), BALANCE),
		["R$: R$ -450,01 passa do saldo de R$ -450,00."], "1 centavo acima");
});

QUnit.test("accountingAdjustmentWarnings: sinal trocado só no R$", function (assert) {
	assert.deepEqual(accountingAdjustmentWarnings(state({ Amount: "450,00" }), BALANCE),
		["R$: R$ 450,00 tem o sinal oposto ao do saldo (R$ -450,00)."]);
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "500", Amount: "450" }), BALANCE).length, 2, "os dois");
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "10", Amount: "" }), { BalanceQuantity: 0, BalanceAmount: -450 }),
		["kg: 10 kg passa do saldo de 0 kg."], "saldo zero em kg: qualquer kg passa");
});

QUnit.test("accountingAdjustmentWarnings: saldo desconhecido não avisa", function (assert) {
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "99.999", Amount: "1" }), { BalanceQuantity: null, BalanceAmount: null }), []);
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "99.999", Amount: "1" }), null), []);
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "99.999", Amount: "-450" }), { BalanceQuantity: null, BalanceAmount: -450 }),
		[], "só o R$ conhecido e dentro");
	assert.deepEqual(accountingAdjustmentWarnings(state({ Quantity: "x" }), BALANCE), [], "ilegível: a validação recusa antes");
});
