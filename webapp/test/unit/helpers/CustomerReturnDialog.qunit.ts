import {
	CustomerReturnRow, accessKeyDigits, customerReturnAllocateSeed, customerReturnRows, invertingLines,
	customerReturnLineKg, customerReturnRemainingText, customerReturnValidationLine,
} from "siagrob1/helpers/CustomerReturnDialog";
import { FiscalCoverageDelivery, normalizeCoverage } from "siagrob1/helpers/FiscalCoverageHelpers";

QUnit.module("CustomerReturnDialog");

const DOC = { key: "doc-1", documentText: "NF 123", cardCode: "C001", cardName: "Cliente" };

function delivery(key: string, extra: Partial<FiscalCoverageDelivery> = {}): FiscalCoverageDelivery {
	return {
		...normalizeCoverage({ Deliveries: [{}] }).Deliveries[0],
		DeliveryItemKey: key, SalesContractKey: "c-" + key, InvoiceNumber: "D" + key, TaxDocumentNumber: "", ContractCode: "CT-" + key,
		LoadCode: "L" + key, BalanceQuantity: -100, BalanceAmount: -50,
		...extra,
	};
}

QUnit.test("customerReturnAllocateSeed: linha em módulo e vinculado com sinal, somados nas linhas do resumo", function (assert) {
	const summary = normalizeCoverage({
		IsAdjustment: true, AdjustmentKind: "FiscalReturn", IssuedByCustomer: true,
		LineBalances: [
			{ lineQuantity: -10000, lineAmount: -20000, linkedQuantity: -3000, linkedAmount: -6000.1, remainingQuantity: 7000, remainingAmount: 13999.9 },
			{ LineQuantity: -500.5, LineAmount: -1000.05, LinkedQuantity: 200, LinkedAmount: 100, RemainingQuantity: 700.5, RemainingAmount: 1100.05 },
		],
	});
	const seed = customerReturnAllocateSeed(summary, DOC);
	assert.deepEqual(seed.line, { quantity: 10500.5, amount: 21000.05 }, "linha em módulo (o resumo manda a devolução negativa)");
	assert.deepEqual(seed.linked, { quantity: -2800, amount: -5900.1 }, "vinculado com o sinal do servidor");
	assert.strictEqual(seed.key, "doc-1");
	assert.strictEqual(seed.documentText, "NF 123");
	assert.strictEqual(seed.cardCode, "C001");
	assert.strictEqual(seed.cardName, "Cliente");
});

QUnit.test("customerReturnAllocateSeed: sem resumo ou sem linhas, nada a ratear", function (assert) {
	assert.deepEqual(customerReturnAllocateSeed(null, DOC).line, { quantity: 0, amount: 0 });
	assert.deepEqual(customerReturnAllocateSeed(normalizeCoverage({}), DOC).linked, { quantity: 0, amount: 0 });
});

QUnit.test("customerReturnRows: uma linha por entrega e contrato, saldo com sinal, digitadas ficam", function (assert) {
	const first = customerReturnRows([], [delivery("a"), delivery("b", { TaxDocumentNumber: "999", BalanceQuantity: null, BalanceAmount: 30 })]);
	assert.strictEqual(first.length, 2);
	assert.strictEqual(first[0].Label, "NF Da / CT-a", "sem número fiscal, o do documento");
	assert.strictEqual(first[1].Label, "NF 999 / CT-b");
	assert.strictEqual(first[0].SignedBalanceQuantity, -100);
	assert.strictEqual(first[0].SignedBalanceAmount, -50);
	assert.strictEqual(first[1].SignedBalanceQuantity, null, "saldo desconhecido continua desconhecido");
	assert.strictEqual(first[1].SignedBalanceAmount, 30, "saldo positivo também aparece");
	assert.strictEqual(first[0].ContractCode, "CT-a");
	assert.strictEqual(first[0].LoadCode, "La");
	assert.strictEqual(first[0].Quantity, "");

	const typed: CustomerReturnRow[] = [{ ...first[1], Quantity: "-10", Amount: "" }, first[0]];
	const next = customerReturnRows(typed, [delivery("a"), delivery("b"), delivery("c")]);
	assert.deepEqual(next.map(r => r.DeliveryItemKey), ["b", "a", "c"], "a digitada fica primeiro; a vazia dá lugar ao resultado novo");
	assert.strictEqual(next[0].Quantity, "-10");
	assert.strictEqual(customerReturnRows(typed, []).length, 1, "busca vazia mantém só as digitadas");
});

QUnit.test("customerReturnRows: mesma entrega em outro contrato é outra linha", function (assert) {
	const rows = customerReturnRows([], [delivery("a"), delivery("a", { SalesContractKey: "c-x", ContractCode: "CT-x" }), delivery("a")]);
	assert.deepEqual(rows.map(r => r.SalesContractKey), ["c-a", "c-x"]);
});

QUnit.test("accessKeyDigits: chave colada com espaços e pontos vira só dígitos", function (assert) {
	assert.strictEqual(accessKeyDigits("3526 1212.3456-78 9012"), "35261212345678 9012".replace(/\s/g, ""));
	assert.strictEqual(accessKeyDigits(null), "");
});

QUnit.test("invertingLines: uma frase por linha, só das entregas que invertem", function (assert) {
	const rows = customerReturnRows([], [delivery("a"), delivery("b"), delivery("c")])
		.map((r, i) => ({ ...r, Quantity: ["-150", "-50", ""][i], Amount: "" }));
	assert.strictEqual(invertingLines(rows), "O saldo da entrega NF Da / CT-a vai inverter.");
	const both = rows.map(r => ({ ...r, Quantity: "-150" }));
	assert.strictEqual(invertingLines(both).split("\n").length, 3);
	assert.strictEqual(invertingLines([]), "");
});

/* Revisão final da parte B (F-7): a linha da NF do cliente em kg, que limita o rateio antes de registrar. */

QUnit.module("CustomerReturnDialog - linha da NF em kg (F-7)");

function signedRow(quantity: string, amount = ""): CustomerReturnRow {
	return {
		DeliveryItemKey: "d1", SalesContractKey: "c1", Label: "NF D1 / CT-1", SignedBalanceQuantity: 0, SignedBalanceAmount: 0,
		Quantity: quantity, Amount: amount, DocumentText: "D1", ContractCode: "CT-1", LoadCode: "",
	};
}

QUnit.test("customerReturnLineKg: sem NF citada a quantidade já é kg", function (assert) {
	assert.deepEqual(customerReturnLineKg("2.000", "4.416,67", false, null), { quantity: 2000, amount: 4416.67 });
	assert.deepEqual(customerReturnLineKg("", "", false, null), { quantity: 0, amount: 0 }, "vazio = 0");
	assert.deepEqual(customerReturnLineKg("-5", "x", false, null), { quantity: 0, amount: 0 }, "negativo ou ilegível = 0");
});

QUnit.test("customerReturnLineKg: NF citada em KG (fator 1) e em SC com fator, meio para o par em 3 casas", function (assert) {
	assert.deepEqual(customerReturnLineKg("1.234,5", "100", true, 1), { quantity: 1234.5, amount: 100 }, "KG");
	assert.deepEqual(customerReturnLineKg("10", "100", true, 60), { quantity: 600, amount: 100 }, "SC de 60 kg");
	assert.strictEqual(customerReturnLineKg("2,0005", "", true, 60).quantity, 120,
		"a quantidade arredonda antes (2,0005 → 2,000, meio para o par)");
	assert.strictEqual(customerReturnLineKg("0,005", "", true, 0.5).quantity, 0.002,
		"o kg arredonda meio para o par (0,0025 → 0,002)");
});

QUnit.test("customerReturnLineKg: SC sem fator = kg desconhecido, sem limite de kg e rodapé avisa", function (assert) {
	const line = customerReturnLineKg("10", "500", true, null);
	assert.strictEqual(line.quantity, null, "kg desconhecido, não zero");
	assert.strictEqual(line.amount, 500);
	assert.strictEqual(customerReturnLineKg("10", "500", true, undefined).quantity, null);

	assert.deepEqual(customerReturnValidationLine(line, [signedRow("-700", "-300"), signedRow("200")]),
		{ quantity: 500, amount: 500 }, "kg desconhecido: o próprio rateio vira o limite (o servidor confere)");
	assert.deepEqual(customerReturnValidationLine({ quantity: 600, amount: 100 }, [signedRow("-700")]),
		{ quantity: 600, amount: 100 }, "kg conhecido: a linha");

	assert.strictEqual(customerReturnRemainingText({ quantity: 0, amount: 500 }, false),
		"A ratear: kg desconhecido (sem fator de kg da unidade) · R$ 500,00");
	assert.strictEqual(customerReturnRemainingText({ quantity: 1234.5, amount: 10 }, true), "A ratear: 1.234,5 kg · R$ 10,00");
});
