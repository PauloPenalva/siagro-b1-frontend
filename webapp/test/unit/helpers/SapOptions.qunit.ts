import {
	BranchSapOptions, escapeODataString, sapNfSequencesOfBranchUrl, sapWarehousesUrl, selectKeyToInt, selectKeyToText, toSapOptions, withCodeInName, withCurrentOption,
	withSavedBranchOptions,
} from "siagrob1/helpers/SapOptions";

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
	// O servidor devolve o Code das condições de pagamento como TEXTO.
	const options = toSapOptions([{ Code: "-1", Name: "À Vista" }, { Code: "0", Name: "Zero" }, { Code: "3", Name: "30 dias" }]);
	assert.deepEqual(options.map(o => o.Key), ["-1", "0", "3"]);
	assert.strictEqual(options[0].Code, "-1");
});

QUnit.test("withCurrentOption acrescenta o código gravado que o SAP não lista", function (assert) {
	const options = toSapOptions([{ Code: "-1", Name: "À Vista" }]);
	assert.strictEqual(withCurrentOption(options, "-1"), options, "já na lista: intacta");
	const extended = withCurrentOption(options, "0");
	assert.strictEqual(extended.length, 2, "0 é um valor, não vazio");
	assert.strictEqual(extended[1].Key, "0");
	assert.strictEqual(extended[1].Name, "0 (não encontrada no SAP)");
	assert.strictEqual(withCurrentOption(options, null), options, "sem valor atual: nada a acrescentar");
	assert.strictEqual(withCurrentOption(options, undefined), options);
});

QUnit.test("withCurrentOption aceita o rótulo do item ausente (sequência/depósito da filial)", function (assert) {
	const extended = withCurrentOption(toSapOptions([{ Code: "01", Name: "Armazém" }]), "02", "não encontrado no SAP");
	assert.strictEqual(extended[1].Name, "02 (não encontrado no SAP)");
	assert.strictEqual(extended[1].Code, "02");
});

QUnit.test("escapeODataString dobra a aspa simples", function (assert) {
	assert.strictEqual(escapeODataString("A'B"), "A''B");
	assert.strictEqual(escapeODataString("001"), "001");
});

QUnit.test("withCodeInName mostra código - nome nos Selects da filial", function (assert) {
	const options = withCodeInName(toSapOptions([{ Code: "44", Name: "NF-e Saída" }, { Code: "02", Name: "Armazém X" }]));
	assert.deepEqual(options.map(o => o.Name), ["44 - NF-e Saída", "02 - Armazém X"]);
	assert.deepEqual(options.map(o => o.Key), ["44", "02"], "a chave não muda");
});

QUnit.test("withSavedBranchOptions mantém sequência e depósito gravados que o SAP não lista", function (assert) {
	const empty = { Key: "", Code: null as string, Name: "" };
	const base: BranchSapOptions = {
		sequences: [empty, { Key: "44", Code: "44", Name: "44 - NF-e Saída" }],
		warehouses: [empty, { Key: "01", Code: "01", Name: "01 - Armazém" }],
		sequencesFailed: false, warehousesFailed: false, error: null,
	};
	const result = withSavedBranchOptions(base, 45, "02");
	assert.strictEqual(result.sequences[2].Name, "45 (não encontrado no SAP)", "sequência Int32 vira chave de texto");
	assert.strictEqual(result.sequences[2].Key, "45");
	assert.strictEqual(result.warehouses[2].Name, "02 (não encontrado no SAP)");
	assert.strictEqual(withSavedBranchOptions(base, 44, "01").sequences.length, 2, "já na lista: nada a acrescentar");
	assert.strictEqual(withSavedBranchOptions(base, null, null).warehouses.length, 2, "sem valor gravado");
	assert.strictEqual(withSavedBranchOptions({ ...base, sequences: [], sequencesFailed: true }, 45, null).sequences.length, 0,
		"sequências: consulta falhou, não inventa item");
	assert.strictEqual(withSavedBranchOptions({ ...base, sequences: [], warehouses: [] }, 45, "02").sequences.length, 0,
		"código da filial em branco: listas vazias");
	assert.strictEqual(withSavedBranchOptions({ ...base, warehouses: [], warehousesFailed: true }, null, "02").warehouses.length, 0,
		"consulta falhou: não inventa item");
});

QUnit.test("sequências de NF por filial: URL da function com o código escapado", function (assert) {
	assert.strictEqual(sapNfSequencesOfBranchUrl("1"), "/odata/SapNfSequencesOfBranch(BranchCode='1')");
	assert.strictEqual(sapNfSequencesOfBranchUrl("O'B"), "/odata/SapNfSequencesOfBranch(BranchCode='O''B')",
		"aspa simples dobrada");
	assert.strictEqual(sapNfSequencesOfBranchUrl("A B"), "/odata/SapNfSequencesOfBranch(BranchCode='A%20B')");
	assert.strictEqual(sapWarehousesUrl("O'B"), "/odata/SapWarehouses(BranchCode='O''B')", "mesmo formato dos depósitos");
});
