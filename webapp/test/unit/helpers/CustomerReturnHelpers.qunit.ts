import {
	SignedAllocationRow, CustomerReturnFormState, signedAllocationTotals, customerReturnRemaining,
	validateCustomerReturnAllocation, signedAllocationPayload, invertingDeliveries, validateCustomerReturnForm,
	customerReturnCreateBody,
} from "siagrob1/helpers/CustomerReturnHelpers";

QUnit.module("CustomerReturnHelpers");

function row(key: string, quantity: string, amount: string, extra: Partial<SignedAllocationRow> = {}): SignedAllocationRow {
	return {
		DeliveryItemKey: key, SalesContractKey: "c-" + key, Label: key, SignedBalanceQuantity: null, SignedBalanceAmount: null,
		Quantity: quantity, Amount: amount, ...extra,
	};
}

const LINE = { quantity: 10000, amount: 20000 };
const NONE = { quantity: 0, amount: 0 };

QUnit.test("signedAllocationTotals soma com sinal e arredonda meio para o par (0,0005 kg e 0,005 R$)", function (assert) {
	const totals = signedAllocationTotals([row("a", "-1.000,5", "-10,05"), row("b", "300", "20"), row("c", "", "")]);
	assert.strictEqual(totals.quantity, -700.5);
	assert.strictEqual(totals.amount, 9.95);
	assert.deepEqual(signedAllocationTotals([row("a", "-0,0005", "-0,005")]), { quantity: 0, amount: 0 }, "meio vai ao par (zero)");
	assert.deepEqual(signedAllocationTotals([row("a", "-0,0015", "-0,015")]), { quantity: -0.002, amount: -0.02 }, "meio vai ao par");
	assert.deepEqual(signedAllocationTotals([]), { quantity: 0, amount: 0 });
});

QUnit.test("customerReturnRemaining: linhas opostas, e o saldo vinculado positivo", function (assert) {
	assert.deepEqual(customerReturnRemaining(LINE, NONE, [row("a", "-3.000", "-6.000")]), { quantity: 7000, amount: 14000 });
	assert.deepEqual(customerReturnRemaining({ quantity: 10000, amount: 20000 }, { quantity: -15000, amount: -30000 },
		[row("a", "5.000", "10.000")]), { quantity: 0, amount: 0 }, "−15.000 e +5.000 em 10.000 → 0");
	assert.deepEqual(customerReturnRemaining(LINE, { quantity: 5000, amount: 10000 }, []), { quantity: 15000, amount: 30000 },
		"vinculado +5.000 numa linha de 10.000: faltam 15.000 para chegar a −10.000");
	assert.deepEqual(customerReturnRemaining(LINE, { quantity: -12000, amount: -1 }, []), { quantity: 0, amount: 19999 }, "nunca negativo");
});

QUnit.test("validateCustomerReturnAllocation: limites e um passo fora", function (assert) {
	const ok = (q: string, a: string) => validateCustomerReturnAllocation(LINE, NONE, [row("a", q, a)]);
	assert.strictEqual(ok("-10.000", "-20.000"), "", "no limite inferior");
	assert.strictEqual(ok("0", "0"), "", "no limite superior");
	assert.strictEqual(ok("-4.000", "-8.000"), "", "dentro");
	const message = "O rateio passa da NF do cliente: a soma precisa ficar entre −10.000 kg e zero e entre −R$ 20.000,00 e zero.";
	assert.strictEqual(ok("-10.000,001", "-20.000"), message, "um grama a mais");
	assert.strictEqual(ok("-10.000", "-20.000,01"), message, "um centavo a mais");
	assert.strictEqual(ok("0,001", "0"), message, "kg positivo");
	assert.strictEqual(ok("0", "0,01"), message, "R$ positivo");
	assert.strictEqual(validateCustomerReturnAllocation(LINE, { quantity: -6000, amount: -12000 },
		[row("a", "-4.000,001", "-8.000")]), message, "conta o já vinculado");
	assert.strictEqual(validateCustomerReturnAllocation(LINE, { quantity: -6000, amount: -12000 },
		[row("a", "-4.000", "-8.000")]), "");
	assert.strictEqual(ok("abc", "0"), "Quantidade inválida no rateio (a).");
	assert.strictEqual(ok("0", "1.2"), "Valor inválido no rateio (a).");
});

QUnit.test("signedAllocationPayload: paralelo, mesma ordem, sinais preservados, descarta 0/0", function (assert) {
	const payload = signedAllocationPayload([
		row("a", "-1.000,5", "-10,05"), row("z", "0", "0"), row("b", "", "-3,5"), row("c", "2,0004", ""),
	]);
	assert.deepEqual(payload, {
		DeliveryItemKeys: ["a", "b", "c"], SalesContractKeys: ["c-a", "c-b", "c-c"],
		Quantities: [-1000.5, 0, 2], Amounts: [-10.05, -3.5, 0],
	});
	assert.throws(() => signedAllocationPayload([row("a", "x", "")]), /Quantidade inválida no rateio \(a\)\./);
});

QUnit.test("invertingDeliveries avisa uma frase por entrega cujo saldo troca de sinal", function (assert) {
	const rows = [
		row("D1", "-300", "-600", { SignedBalanceQuantity: -200, SignedBalanceAmount: -400 }),
		row("D2", "-100", "-200", { SignedBalanceQuantity: -500, SignedBalanceAmount: -1000 }),
		row("D3", "-300", "0", { SignedBalanceQuantity: null, SignedBalanceAmount: null }),
		row("D4", "-200", "-400", { SignedBalanceQuantity: -200, SignedBalanceAmount: -400 }),
	];
	assert.strictEqual(invertingDeliveries(rows), "O saldo da entrega D1 vai inverter.", "D4 zera e não inverte");
	assert.strictEqual(invertingDeliveries([rows[0], row("D5", "50", "100", { SignedBalanceQuantity: 20, SignedBalanceAmount: 40 })]),
		"O saldo da entrega D1 vai inverter. O saldo da entrega D5 vai inverter.");
	assert.strictEqual(invertingDeliveries([rows[1], rows[2]]), "");
});

function form(overrides: Partial<CustomerReturnFormState> = {}): CustomerReturnFormState {
	return {
		CardCode: "C001", BranchCode: "1", AccessKey: "1".repeat(44), Number: "123", Series: "1", IssueDate: "2026-12-20",
		OriginInvoiceKey: "", OriginItemKey: "", ItemCode: "SOJA", UsageCode: "15", Quantity: "10.000", Amount: "20.000,00",
		TaxPayerComments: "", Rows: [row("a", "-4.000", "-8.000")], ...overrides,
	};
}

QUnit.test("validateCustomerReturnForm: mensagens fixas, na ordem", function (assert) {
	assert.strictEqual(validateCustomerReturnForm(form()), "");
	assert.strictEqual(validateCustomerReturnForm(form({ AccessKey: "1".repeat(43) })), "A chave de acesso deve ter 44 dígitos.");
	assert.strictEqual(validateCustomerReturnForm(form({ AccessKey: "1".repeat(43) + "a" })), "A chave de acesso deve ter 44 dígitos.");
	assert.strictEqual(validateCustomerReturnForm(form({ Number: " " })), "Informe número, série e data da nota do cliente.");
	assert.strictEqual(validateCustomerReturnForm(form({ Series: "" })), "Informe número, série e data da nota do cliente.");
	assert.strictEqual(validateCustomerReturnForm(form({ IssueDate: "" })), "Informe número, série e data da nota do cliente.");
	assert.strictEqual(validateCustomerReturnForm(form({ ItemCode: "" })), "Informe o produto e a utilização.");
	assert.strictEqual(validateCustomerReturnForm(form({ UsageCode: "" })), "Informe o produto e a utilização.");
	assert.strictEqual(validateCustomerReturnForm(form({ UsageCode: "1x" })), "Informe o produto e a utilização.");
	assert.strictEqual(validateCustomerReturnForm(form({ Quantity: "" })), "Informe a quantidade e o valor da nota do cliente.");
	assert.strictEqual(validateCustomerReturnForm(form({ Amount: "0" })), "Informe a quantidade e o valor da nota do cliente.");
	assert.strictEqual(validateCustomerReturnForm(form({ Quantity: "1.2" })), "Informe a quantidade e o valor da nota do cliente.");
	assert.strictEqual(validateCustomerReturnForm(form({ Rows: [row("a", "-10.000,001", "0")] })),
		"O rateio passa da NF do cliente: a soma precisa ficar entre −10.000 kg e zero e entre −R$ 20.000,00 e zero.");
});

QUnit.test("customerReturnCreateBody: nomes do servidor, números, opcionais omitidos", function (assert) {
	assert.deepEqual(customerReturnCreateBody(form({ TaxPayerComments: "  obs  " })), {
		CardCode: "C001", BranchCode: "1", AccessKey: "1".repeat(44), Number: "123", Series: "1", IssueDate: "2026-12-20",
		ItemCode: "SOJA", UsageCode: 15, Quantity: 10000, Amount: 20000, TaxPayerComments: "obs",
		DeliveryItemKeys: ["a"], SalesContractKeys: ["c-a"], Quantities: [-4000], Amounts: [-8000],
	});
	const full = customerReturnCreateBody(form({ OriginInvoiceKey: "o1", OriginItemKey: "i1", Rows: [] }));
	assert.strictEqual(full.OriginInvoiceKey, "o1");
	assert.strictEqual(full.OriginItemKey, "i1");
	assert.notOk("DeliveryItemKeys" in full, "sem rateio, sem as coleções");
	assert.notOk("TaxPayerComments" in full);
	const bare = customerReturnCreateBody(form());
	assert.notOk("OriginInvoiceKey" in bare, "Guid opcional some, não vai vazio");
	assert.notOk("OriginItemKey" in bare);
	assert.strictEqual(customerReturnCreateBody(form({ AccessKey: " 1".repeat(44) })).AccessKey, "1".repeat(44), "só dígitos");
});
