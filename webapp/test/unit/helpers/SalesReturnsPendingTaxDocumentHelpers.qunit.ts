import {
	pendingTaxDocumentRequest, pendingTaxDocumentExcelColumns, pendingTaxDocumentExcelRows,
	PENDING_TAX_DOCUMENT_EXCEL_FILE,
} from "siagrob1/helpers/SalesReturnsPendingTaxDocumentHelpers";

QUnit.module("SalesReturnsPendingTaxDocumentHelpers - relatório de devoluções com nota pendente");

QUnit.test("pedido: período obrigatório e em ordem; filial e cliente vazios viram nulos", function (assert) {
	assert.deepEqual(
		pendingTaxDocumentRequest({ DateFrom: "2026-11-01", DateTo: "2026-11-30", BranchCode: " ", CardCode: "", IncludeResolved: false }),
		{ ok: true, body: { DateFrom: "2026-11-01", DateTo: "2026-11-30", BranchCode: null, CardCode: null, IncludeResolved: false } });
	assert.deepEqual(
		pendingTaxDocumentRequest({ DateFrom: "2026-11-01", DateTo: "2026-11-30", BranchCode: "01", CardCode: "C001", IncludeResolved: true }),
		{ ok: true, body: { DateFrom: "2026-11-01", DateTo: "2026-11-30", BranchCode: "01", CardCode: "C001", IncludeResolved: true } });
	assert.deepEqual(pendingTaxDocumentRequest({ DateFrom: "", DateTo: "2026-11-30" }),
		{ ok: false, message: "Informe o período da devolução." });
	assert.deepEqual(pendingTaxDocumentRequest({ DateFrom: "2026-12-01", DateTo: "2026-11-30" }),
		{ ok: false, message: "A data inicial deve ser menor ou igual à final." });
});

QUnit.test("Excel: colunas na ordem do PDF, com cabeçalhos em português", function (assert) {
	assert.deepEqual(pendingTaxDocumentExcelColumns().map((c) => c.label), [
		"Filial", "Data", "Devolução", "Cliente", "NF origem", "Série", "Carga", "Item", "Quantidade", "Valor", "Motivo",
		"Usuário", "Situação da nota", "Resolvida em", "Dias em aberto",
	]);
	assert.deepEqual(pendingTaxDocumentExcelColumns().map((c) => c.property), [
		"branchName", "invoiceDate", "invoiceNumber", "cardName", "originTaxDocumentNumber", "originTaxDocumentSeries",
		"shipmentLoadCode", "itemSummary", "quantity", "totalValue", "reason", "createdBy", "state", "resolvedAt", "daysOpen",
	]);
	assert.strictEqual(PENDING_TAX_DOCUMENT_EXCEL_FILE, "devolucoes-nota-pendente.xlsx");
});

QUnit.test("Excel: datas do JSON viram yyyy-MM-dd para a planilha; o resto passa igual", function (assert) {
	const rows = pendingTaxDocumentExcelRows([
		{ invoiceNumber: "DV1", invoiceDate: "2026-11-30T00:00:00", resolvedAt: null, daysOpen: 1 },
		{ invoiceNumber: "DV2", invoiceDate: "2026-11-02T00:00:00", resolvedAt: "2026-11-05T14:30:00", daysOpen: 3 },
	]);
	assert.deepEqual(rows, [
		{ invoiceNumber: "DV1", invoiceDate: "2026-11-30", resolvedAt: null, daysOpen: 1 },
		{ invoiceNumber: "DV2", invoiceDate: "2026-11-02", resolvedAt: "2026-11-05", daysOpen: 3 },
	]);
	assert.deepEqual(pendingTaxDocumentExcelRows(undefined), []);
});
