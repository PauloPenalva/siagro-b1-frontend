import {
	LEGACY_READ_ONLY_MESSAGE, detailRouteOf, isLegacyRow, originText, rowTotal, siagroOnlyPath
} from "siagrob1/helpers/SalesInvoiceListRowHelpers";

QUnit.module("SalesInvoiceListRowHelpers - lista unificada de saídas");

QUnit.test("isLegacyRow só é verdadeiro para Origin Legacy", function (assert) {
	assert.strictEqual(isLegacyRow({ Origin: "Legacy" }), true);
	assert.strictEqual(isLegacyRow({ Origin: "Siagro" }), false);
	assert.strictEqual(isLegacyRow({}), false);
});

QUnit.test("originText e mensagem de recusa em pt-BR", function (assert) {
	assert.strictEqual(originText("Legacy"), "Legado");
	assert.strictEqual(originText("Siagro"), "Siagro");
	assert.strictEqual(LEGACY_READ_ONLY_MESSAGE, "Nota do legado é só consulta.");
});

QUnit.test("rowTotal usa o total do legado ou o GrandTotal da nota", function (assert) {
	assert.strictEqual(rowTotal({ Origin: "Legacy", LegacyTotalAmount: 950 }), 950);
	assert.strictEqual(rowTotal({ Origin: "Siagro", SalesInvoice: { GrandTotal: 120 } }), 120);
	assert.strictEqual(rowTotal({ Origin: "Siagro" }), 0);
	assert.strictEqual(rowTotal({ Origin: "Legacy" }), 0);
});

QUnit.test("siagroOnlyPath navega pela propriedade SalesInvoice", function (assert) {
	assert.strictEqual(siagroOnlyPath("TruckCode"), "SalesInvoice/TruckCode");
});

QUnit.test("detailRouteOf escolhe a rota pela origem", function (assert) {
	assert.deepEqual(detailRouteOf({ Key: "k", Origin: "Legacy" }), { name: "legacyNfesDetail", id: "k" });
	assert.deepEqual(detailRouteOf({ Key: "k", Origin: "Siagro" }), { name: "salesInvoicesDetail", id: "k" });
});
