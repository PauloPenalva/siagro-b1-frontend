import {
	CustomerReturnRow, accessKeyDigits, customerReturnAllocateSeed, customerReturnRows, invertingLines,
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
