import Filter from "sap/ui/model/Filter";
import { anyOfFilter, unlockedUnitsOfMeasureFilter, valueHelpSearchFilter } from "siagrob1/helpers/FilterHelpers";

QUnit.module("FilterHelpers - anyOfFilter (filtro de múltipla seleção)");

QUnit.test("nenhum valor marcado não restringe a lista", function (assert) {
	assert.strictEqual(anyOfFilter("Status", []), undefined);
});

QUnit.test("modelo de filtro ainda sem o campo não restringe a lista", function (assert) {
	assert.strictEqual(anyOfFilter("Status", undefined), undefined);
	assert.strictEqual(anyOfFilter("Status", null), undefined);
});

QUnit.test("um valor vira uma comparação simples", function (assert) {
	assert.strictEqual(anyOfFilter("Status", ["Draft"]), "Status eq 'Draft'");
});

QUnit.test("vários valores viram um grupo de or entre parênteses", function (assert) {
	assert.strictEqual(
		anyOfFilter("Status", ["Draft", "Rejected", "InApproval"]),
		"(Status eq 'Draft' or Status eq 'Rejected' or Status eq 'InApproval')"
	);
});

QUnit.test("aspas simples no valor são escapadas", function (assert) {
	assert.strictEqual(anyOfFilter("Code", ["D'Ávila"]), "Code eq 'D''Ávila'");
});

QUnit.module("FilterHelpers - unlockedUnitsOfMeasureFilter (value help de unidade)");

QUnit.test("unidade sem a flag (Locked nulo) aparece junto com a liberada", function (assert) {
	const filter = unlockedUnitsOfMeasureFilter();
	const conditions = filter.getFilters().map((f: Filter): unknown[] => [f.getPath(), f.getOperator(), f.getValue1() as unknown]);

	assert.strictEqual(filter.isAnd(), false, "as duas condições se unem com or");
	assert.deepEqual(conditions, [["Locked", "EQ", "N"], ["Locked", "EQ", null]]);
});

QUnit.module("FilterHelpers - valueHelpSearchFilter (busca do value help por nome e código)");

const conditionsOf = (filter: Filter): unknown[][] =>
	filter.getFilters().map((f: Filter): unknown[] => [f.getPath(), f.getOperator(), f.getValue1() as unknown]);

QUnit.test("texto numérico: contains nos textos e eq no código numérico, unidos com or", function (assert) {
	const filter = valueHelpSearchFilter("47", ["Name", "Description"], ["Code"]);

	assert.strictEqual(filter.isAnd(), false, "or");
	assert.deepEqual(conditionsOf(filter), [["Name", "Contains", "47"], ["Description", "Contains", "47"], ["Code", "EQ", 47]]);
});

QUnit.test("espaços em volta do número não atrapalham o eq", function (assert) {
	assert.deepEqual(conditionsOf(valueHelpSearchFilter(" 47 ", ["Name"], ["Code"])), [["Name", "Contains", " 47 "], ["Code", "EQ", 47]]);
});

QUnit.test("texto não numérico nunca vira condição no campo numérico (contains em número é inválido)", function (assert) {
	assert.deepEqual(conditionsOf(valueHelpSearchFilter("compra", ["Name"], ["Code"])), [["Name", "Contains", "compra"]]);
	assert.deepEqual(conditionsOf(valueHelpSearchFilter("4.7", ["Name"], ["Code"])), [["Name", "Contains", "4.7"]], "decimal");
	assert.deepEqual(conditionsOf(valueHelpSearchFilter("-47", ["Name"], ["Code"])), [["Name", "Contains", "-47"]], "negativo");
	assert.deepEqual(conditionsOf(valueHelpSearchFilter("", ["Name"], ["Code"])), [["Name", "Contains", ""]], "vazio");
	assert.deepEqual(conditionsOf(valueHelpSearchFilter("99999999999999999999", ["Name"], ["Code"])),
		[["Name", "Contains", "99999999999999999999"]], "fora do inteiro seguro");
});

QUnit.test("sem campo numérico: igual à busca de sempre (só contains)", function (assert) {
	assert.deepEqual(conditionsOf(valueHelpSearchFilter("47", ["Name", "Description"])),
		[["Name", "Contains", "47"], ["Description", "Contains", "47"]]);
});
