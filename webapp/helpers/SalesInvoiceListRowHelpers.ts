/**
 * Lista unificada de Documentos de Saída: cada linha é uma nota do Siagro ou uma nota importada do
 * legado (`SalesInvoiceListRows`). Funções puras usadas pela tela para tratar as duas origens.
 */

export const LEGACY_READ_ONLY_MESSAGE = "Nota do legado é só consulta.";

export interface SalesInvoiceListRow {
	Key: string;
	Origin?: string;
	LegacyTotalAmount?: number;
	SalesInvoice?: { GrandTotal?: number };
}

export function isLegacyRow(row: { Origin?: string }): boolean {
	return row.Origin === "Legacy";
}

export function originText(origin: string): string {
	return origin === "Legacy" ? "Legado" : "Siagro";
}

export function rowTotal(row: Pick<SalesInvoiceListRow, "Origin" | "LegacyTotalAmount" | "SalesInvoice">): number {
	if (isLegacyRow(row)) {
		return row.LegacyTotalAmount ?? 0;
	}
	return row.SalesInvoice?.GrandTotal ?? 0;
}

/** Caminho de uma propriedade que só existe na nota do Siagro (via navegação da linha). */
export function siagroOnlyPath(path: string): string {
	return "SalesInvoice/" + path;
}

export function detailRouteOf(row: { Key: string; Origin?: string }): {
	name: "salesInvoicesDetail" | "legacyNfesDetail"; id: string
} {
	return { name: isLegacyRow(row) ? "legacyNfesDetail" : "salesInvoicesDetail", id: row.Key };
}
