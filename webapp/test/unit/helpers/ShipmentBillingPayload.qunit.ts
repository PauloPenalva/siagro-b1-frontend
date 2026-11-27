import { billingCardCode, showCustomerOrder, showFiscalComplement } from "siagrob1/helpers/ShipmentBillingPayload";

QUnit.module("ShipmentBillingPayload - cliente da nota e complemento fiscal");

QUnit.test("cliente da nota só vale em SAPB1 com a filial emitindo NF-e", function (assert) {
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: true, InvoiceCardCode: "C0002" }, "C0001"), "C0002");
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: true, InvoiceCardCode: "" }, "C0001"), "C0001", "vazio = cliente do contrato");
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: true, InvoiceCardCode: "  " }, "C0001"), "C0001", "só espaços = vazio");
	assert.strictEqual(billingCardCode({ SapMode: false, NfeFlow: true, InvoiceCardCode: "C0002" }, "C0001"), "C0001", "STANDALONE ignora");
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: false, InvoiceCardCode: "C0002" }, "C0001"), "C0001", "filial desligada ignora");
});

QUnit.test("complemento fiscal exige filial com NF-e e contrato escolhido", function (assert) {
	assert.strictEqual(showFiscalComplement({ SapMode: true, NfeFlow: true }, "k1"), true);
	assert.strictEqual(showFiscalComplement({ SapMode: true, NfeFlow: false }, "k1"), false);
	assert.strictEqual(showFiscalComplement({ SapMode: true, NfeFlow: true }, ""), false, "sem liberação escolhida");
	assert.strictEqual(showFiscalComplement({ SapMode: false, NfeFlow: true }, "k1"), true, "STANDALONE igual a hoje");
});

QUnit.test("pedido/item do cliente nunca aparece em SAPB1", function (assert) {
	assert.strictEqual(showCustomerOrder({ SapMode: true, NfeFlow: true }), false);
	assert.strictEqual(showCustomerOrder({ SapMode: false, NfeFlow: true }), true);
});
