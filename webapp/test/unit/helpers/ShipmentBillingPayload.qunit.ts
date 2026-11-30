import {
	billingCardCode, fiscalComplementApplies, isCustomerOrderVisible, isFiscalComplementError, isFiscalComplementIncomplete,
	isFiscalComplementVisible, showCustomerOrder, showFiscalComplement,
} from "siagrob1/helpers/ShipmentBillingPayload";

QUnit.module("ShipmentBillingPayload - cliente da nota e complemento fiscal");

QUnit.test("cliente da nota só vale em SAPB1 com a filial emitindo NF-e", function (assert) {
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: true, InvoiceCardCode: "C0002" }, "C0001"), "C0002");
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: true, InvoiceCardCode: "" }, "C0001"), "C0001", "vazio = cliente do contrato");
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: true, InvoiceCardCode: "  " }, "C0001"), "C0001", "só espaços = vazio");
	assert.strictEqual(billingCardCode({ SapMode: false, NfeFlow: true, InvoiceCardCode: "C0002" }, "C0001"), "C0001", "STANDALONE ignora");
	assert.strictEqual(billingCardCode({ SapMode: true, NfeFlow: false, InvoiceCardCode: "C0002" }, "C0001"), "C0001", "filial desligada ignora");
});

QUnit.test("complemento fiscal exige filial com NF-e e contrato escolhido", function (assert) {
	assert.strictEqual(showFiscalComplement({ SapMode: true, NfeFlow: true }, "Nfe", "k1"), true);
	assert.strictEqual(showFiscalComplement({ SapMode: true, NfeFlow: false }, "Nfe", "k1"), false);
	assert.strictEqual(showFiscalComplement({ SapMode: true, NfeFlow: true }, "Nfe", ""), false, "sem liberação escolhida");
	assert.strictEqual(showFiscalComplement({ SapMode: false, NfeFlow: true }, "Nfe", "k1"), true, "STANDALONE igual a hoje");
});

QUnit.test("complemento fiscal em SAPB1 só para documento do tipo NF-e; STANDALONE não depende do tipo", function (assert) {
	assert.strictEqual(showFiscalComplement({ SapMode: true, NfeFlow: true }, "Other", "k1"), false, "Outros / Sem NF");
	assert.strictEqual(showFiscalComplement({ SapMode: false, NfeFlow: true }, "Other", "k1"), true);
	assert.strictEqual(fiscalComplementApplies({ SapMode: undefined, NfeFlow: true }, "Other"), true, "modo desconhecido = regra de sempre");
});

QUnit.test("pedido/item do cliente nunca aparece em SAPB1", function (assert) {
	assert.strictEqual(showCustomerOrder({ SapMode: true, NfeFlow: true }), false);
	assert.strictEqual(showCustomerOrder({ SapMode: false, NfeFlow: true }), true);
});

QUnit.test("formatters do diálogo repetem as regras com as partes soltas", function (assert) {
	assert.strictEqual(isFiscalComplementVisible(true, true, "Nfe", "k1"), true);
	assert.strictEqual(isFiscalComplementVisible(true, true, "Other", "k1"), false);
	assert.strictEqual(isFiscalComplementVisible(false, false, "Nfe", "k1"), false);
	assert.strictEqual(isCustomerOrderVisible(true, false, "Nfe", "k1"), true);
	assert.strictEqual(isCustomerOrderVisible(true, true, "Nfe", "k1"), false, "SAPB1 nunca");
	assert.strictEqual(isCustomerOrderVisible(true, false, "Nfe", ""), false, "sem contrato");
	assert.strictEqual(isFiscalComplementIncomplete(true, false, "Nfe", "k1", false, false, false), true);
	assert.strictEqual(isFiscalComplementIncomplete(true, false, "Nfe", "k1", true, false, false), false, "carregando");
	assert.strictEqual(isFiscalComplementIncomplete(true, false, "Nfe", "k1", false, true, false), false, "falhou: outro aviso");
	assert.strictEqual(isFiscalComplementIncomplete(true, false, "Nfe", "k1", false, false, true), false, "completo");
	assert.strictEqual(isFiscalComplementError(true, false, "Nfe", true), true);
	assert.strictEqual(isFiscalComplementError(true, true, "Other", true), false);
	assert.strictEqual(isFiscalComplementError(true, false, "Nfe", false), false);
});
