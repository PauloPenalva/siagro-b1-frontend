import { escapeODataString, selectKeyToInt, selectKeyToText, toSapOptions, withCurrentOption } from "siagrob1/helpers/SapOptions";

QUnit.module("SapOptions - opções do SAP em Selects (GAC-1226)");

QUnit.test("selectKeyToInt converte a chave do Select em Int32 e não perde 0 nem negativos", function (assert) {
	assert.strictEqual(selectKeyToInt("-1"), -1, "-1 = À Vista");
	assert.strictEqual(selectKeyToInt("0"), 0);
	assert.strictEqual(selectKeyToInt("12"), 12);
	assert.strictEqual(selectKeyToInt(""), null);
	assert.strictEqual(selectKeyToInt(null), null);
	assert.strictEqual(selectKeyToInt(undefined), null);
});

QUnit.test("selectKeyToText devolve null para vazio", function (assert) {
	assert.strictEqual(selectKeyToText("01"), "01");
	assert.strictEqual(selectKeyToText(""), null);
	assert.strictEqual(selectKeyToText(null), null);
});

QUnit.test("toSapOptions usa String(Code) como chave, inclusive para 0 e negativos", function (assert) {
	const options = toSapOptions([{ Code: -1, Name: "À Vista" }, { Code: 0, Name: "Zero" }, { Code: 3, Name: "30 dias" }]);
	assert.deepEqual(options.map(o => o.Key), ["-1", "0", "3"]);
	assert.strictEqual(options[0].Code, -1);
});

QUnit.test("withCurrentOption acrescenta o código gravado que o SAP não lista", function (assert) {
	const options = toSapOptions([{ Code: -1, Name: "À Vista" }]);
	assert.strictEqual(withCurrentOption(options, -1), options, "já na lista: intacta");
	const extended = withCurrentOption(options, 0);
	assert.strictEqual(extended.length, 2, "0 é um valor, não vazio");
	assert.strictEqual(extended[1].Key, "0");
	assert.strictEqual(extended[1].Name, "0 (não encontrada no SAP)");
	assert.strictEqual(withCurrentOption(options, null), options, "sem valor atual: nada a acrescentar");
	assert.strictEqual(withCurrentOption(options, undefined), options);
});

QUnit.test("escapeODataString dobra a aspa simples", function (assert) {
	assert.strictEqual(escapeODataString("A'B"), "A''B");
	assert.strictEqual(escapeODataString("001"), "001");
});
