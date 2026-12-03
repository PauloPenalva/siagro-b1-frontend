import { EdmType } from "sap/ui/export/library";
import type Spreadsheet from "sap/ui/export/Spreadsheet";

/**
 * Relatório "Devoluções com nota pendente" (GAC-1226, spec 2026-11-30 §6.7): pedido do PDF/linhas e planilha montada
 * no navegador a partir de `/rows` (o servidor não tem rota de Excel).
 */
export type PendingTaxDocumentParams = {
  DateFrom?: string; DateTo?: string; BranchCode?: string; CardCode?: string; IncludeResolved?: boolean;
};

export type PendingTaxDocumentRequestBody = {
  DateFrom: string; DateTo: string; BranchCode: string; CardCode: string; IncludeResolved: boolean;
};

type ExcelColumn = ConstructorParameters<typeof Spreadsheet>[0]["workbook"]["columns"][number];

export const PENDING_TAX_DOCUMENT_EXCEL_FILE = "devolucoes-nota-pendente.xlsx";

/** Corpo do pedido (mesmo para PDF e linhas). Período obrigatório; filial e cliente vazios vão nulos (todos). */
export function pendingTaxDocumentRequest(params: PendingTaxDocumentParams):
  { ok: true; body: PendingTaxDocumentRequestBody } | { ok: false; message: string } {
  if (!params?.DateFrom || !params.DateTo) {
    return { ok: false, message: "Informe o período da devolução." };
  }
  if (params.DateFrom > params.DateTo) {
    return { ok: false, message: "A data inicial deve ser menor ou igual à final." };
  }
  const text = (value: string) => (value?.trim() ? value.trim() : null);
  return {
    ok: true,
    body: {
      DateFrom: params.DateFrom, DateTo: params.DateTo, BranchCode: text(params.BranchCode),
      CardCode: text(params.CardCode), IncludeResolved: params.IncludeResolved === true,
    },
  };
}

const DATE = { type: EdmType.Date, inputFormat: "yyyy-mm-dd", format: "dd/mm/yyyy" };
const QUANTITY = { type: EdmType.Number, scale: 3, delimiter: true };
const MONEY = { type: EdmType.Number, scale: 2, delimiter: true };

/** Colunas da planilha, na ordem do PDF (a filial, agrupamento do PDF, vem primeiro). JSON das linhas em camelCase. */
export function pendingTaxDocumentExcelColumns(): ExcelColumn[] {
  return [
    { label: "Filial", property: "branchName", width: 20 },
    { label: "Data", property: "invoiceDate", ...DATE },
    { label: "Devolução", property: "invoiceNumber" },
    { label: "Cliente", property: "cardName", width: 35 },
    { label: "NF origem", property: "originTaxDocumentNumber" },
    { label: "Série", property: "originTaxDocumentSeries" },
    { label: "Carga", property: "shipmentLoadCode" },
    { label: "Item", property: "itemSummary", width: 30 },
    { label: "Quantidade", property: "quantity", ...QUANTITY },
    { label: "Valor", property: "totalValue", ...MONEY },
    { label: "Motivo", property: "reason", width: 35 },
    { label: "Usuário", property: "createdBy" },
    { label: "Situação da nota", property: "state", width: 30 },
    { label: "Resolvida em", property: "resolvedAt", ...DATE },
    { label: "Dias em aberto", property: "daysOpen", type: EdmType.Number },
  ];
}

/** As datas chegam `yyyy-MM-ddTHH:mm:ss`: a planilha lê só a data (`inputFormat` das colunas). */
export function pendingTaxDocumentExcelRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const day = (value: unknown) => (typeof value === "string" && value.length >= 10 ? value.slice(0, 10) : value);
  return (rows ?? []).map((row) => ({
    ...row,
    ...("invoiceDate" in row ? { invoiceDate: day(row.invoiceDate) } : {}),
    ...("resolvedAt" in row ? { resolvedAt: day(row.resolvedAt) } : {}),
  }));
}
