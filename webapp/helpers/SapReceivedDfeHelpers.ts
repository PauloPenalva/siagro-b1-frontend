import { Column as ExportColumn, EdmType } from "sap/ui/export/library";
import { FetchResult, odataProp, odataValue } from "siagrob1/helpers/FetchHelpers";
import { anyOfFilter } from "siagrob1/helpers/FilterHelpers";
import { futureDeliveryRoleText } from "siagrob1/helpers/PurchaseFutureDeliveryHelpers";
import formatter from "siagrob1/model/formatter";

/**
 * Regras de tela da caixa "NF-e recebidas" do SAPB1 (GAC-1226), puras para teste.
 */

export interface SapReceivedDfeFilter {
	BranchCode: string;
	DateFrom: string;
	DateTo: string;
	Issuer: string;
	Number: string;
	AccessKey: string;
	CoverageSituations: string[];
	FutureDeliveryRoles: string[];
	Posted: "" | "yes" | "no";
	IncludeCancelled: boolean;
}

/**
 * `$select` explícito da lista. `Id`, `Situation`, `BranchCode` e `CardCode` não têm coluna: sem estar aqui, o
 * controller leria `undefined` da linha (ou dispararia uma late property).
 */
export const SAP_RECEIVED_DFE_LIST_SELECT = "Id,BranchCode,CardCode,AccessKey,IssuerTaxId,IssuerName,IssueDate,Number,"
	+ "Series,TotalValue,Cfop,Situation,SapDocEntry,SapIsDraft,CoverageSituation,FutureDeliveryRole,PurchaseInvoiceDocEntry";

/** `Number` é Edm.Int32 no servidor. */
const MAX_INT32 = 2147483647;

const esc = (value: string): string => value.replace(/'/g, "''");

const parseNumber = (value: string): number => {
	const text = (value ?? "").trim();
	const number = Number(text);
	return /^\d+$/.test(text) && number <= MAX_INT32 ? number : null;
};

/** Número digitado que o filtro ignora (a tela avisa o usuário). */
export function isIgnoredSapReceivedDfeNumber(value: string): boolean {
	return !!value?.trim() && parseNumber(value) === null;
}

/** Meia-noite local do dia `yyyy-MM-dd`, deslocada em `days`. */
const localMidnight = (date: string, days = 0): string => {
	const [y, m, d] = date.split("-").map(Number);
	return new Date(y, m - 1, d + days).toISOString();
};

/**
 * `$filter` cru da lista. A filial entra SEMPRE (o servidor não filtra por filial; sem ela a lista fica vazia).
 * Enums vão como `eq 'valor'`. "Emissão até" inclui o dia inteiro: `lt` à meia-noite do dia seguinte.
 */
export function sapReceivedDfeListFilter(f: SapReceivedDfeFilter): string {
	const filters: string[] = [`BranchCode eq '${esc((f.BranchCode ?? "").trim())}'`];

	if (!f.IncludeCancelled) {
		filters.push("Situation ne 'Cancelled'");
	}
	if (f.DateFrom) {
		filters.push(`IssueDate ge ${localMidnight(f.DateFrom)}`);
	}
	if (f.DateTo) {
		filters.push(`IssueDate lt ${localMidnight(f.DateTo, 1)}`);
	}

	const issuer = f.Issuer?.trim();
	if (issuer) {
		// Só dígitos e pontuação = CNPJ/CPF digitado com máscara; o banco guarda só os dígitos.
		const digits = /^[\d./\- ]+$/.test(issuer) ? issuer.replace(/\D/g, "") : "";
		const text = esc(issuer);
		filters.push(`(contains(IssuerName,'${text}') or contains(IssuerTaxId,'${digits || text}')`
			+ ` or contains(CardCode,'${text}'))`);
	}

	const number = parseNumber(f.Number);
	if (number !== null) {
		filters.push(`Number eq ${number}`);
	}

	const accessKey = (f.AccessKey ?? "").replace(/\s/g, "");
	if (accessKey) {
		filters.push(`contains(AccessKey,'${esc(accessKey)}')`);
	}

	const coverage = anyOfFilter("CoverageSituation", f.CoverageSituations);
	if (coverage) {
		filters.push(coverage);
	}

	const futureDelivery = anyOfFilter("FutureDeliveryRole", f.FutureDeliveryRoles);
	if (futureDelivery) {
		filters.push(futureDelivery);
	}

	if (f.Posted === "yes") {
		filters.push("SapDocEntry ne null and SapIsDraft eq false");
	} else if (f.Posted === "no") {
		filters.push("(SapDocEntry eq null or SapIsDraft eq true)");
	}

	return filters.join(" and ");
}

const COVERAGE_TEXT: Record<string, string> = { None: "Sem vínculo", Partial: "Parcial", Complete: "Concluído" };
const COVERAGE_STATE: Record<string, string> = { None: "Warning", Partial: "Information", Complete: "Success" };

export const coverageSituationText = (v: string): string => COVERAGE_TEXT[v] ?? v ?? "";
export const coverageSituationState = (v: string): string => COVERAGE_STATE[v] ?? "None";

export function sapPostingText(docEntry: number, isDraft: boolean): string {
	if (docEntry === null || docEntry === undefined) {
		return "";
	}
	return isDraft ? "Rascunho" : "Lançada";
}

export function syncStatusText(s: { LastSuccessAt?: string; LastError?: string }): string {
	const last = s.LastSuccessAt
		? `Última atualização em ${formatter.formatDateTime(s.LastSuccessAt)}`
		: "Ainda sem atualização";
	return s.LastError ? `${last} — falhou: ${s.LastError}` : last;
}

export function unmappedCompaniesText(n: number): string {
	return n > 0
		? `Há ${n} empresa(s) do add-on fiscal sem filial correspondente no Siagro. As notas delas não entram na caixa.`
		: "";
}

/** Textos da barra e do aviso a partir da resposta de `SapReceivedDfesSyncStatus()`. */
export function syncStatusView(raw: unknown): { status: string; unmapped: string } {
	return {
		status: syncStatusText({
			LastSuccessAt: odataProp<string>(raw, "LastSuccessAt"),
			LastError: odataProp<string>(raw, "LastError"),
		}),
		unmapped: unmappedCompaniesText(odataProp<number>(raw, "UnmappedCompanies")),
	};
}

/**
 * Desfecho do "Atualizar agora": `Error` é falha ou recusa; `Message` é aviso de que a rodada não rodou (outra em
 * andamento), que não pode aparecer como concluída.
 */
export function syncNowOutcome(result: FetchResult): { kind: "error" | "info" | "success"; text: string } {
	const data = result.ok ? odataValue<unknown>(result.data) : undefined;
	const error = result.ok ? odataProp<string>(data, "Error") : result.message;
	if (error) {
		return { kind: "error", text: error };
	}

	const message = odataProp<string>(data, "Message");
	return message ? { kind: "info", text: message } : { kind: "success", text: "Atualização concluída." };
}

export function canEnter(
	row: { Situation: string; PurchaseInvoiceDocEntry: number }, canManage: boolean): boolean {
	return !!row && canManage === true && row.Situation !== "Cancelled" && (row.PurchaseInvoiceDocEntry ?? null) === null;
}

type ExportSource = {
	IssueDate?: string;
	TotalValue?: number | string;
	SapDocEntry?: number;
	SapIsDraft?: boolean;
	CoverageSituation?: string;
	FutureDeliveryRole?: string;
	Situation?: string;
	[key: string]: unknown;
};

/**
 * Colunas do Excel, na ordem da planilha. `IssueDate` carrega a hora: `EdmType.Date` usa o dia em UTC (e o Spreadsheet
 * descarta o `utc` dele), e a nota emitida depois das 21h saía no dia seguinte. `DateTime` com `utc: false` é o dia da tela.
 * "Entrega futura" só sai com a cobertura de compra ligada, como na tela.
 */
export function sapReceivedDfeExportColumns(futureDelivery: boolean): ExportColumn[] {
	return [
		{ label: "Emissão", property: "IssueDate", type: EdmType.DateTime, utc: false, format: "dd/mm/yyyy" },
		{ label: "CNPJ", property: "IssuerTaxId", type: EdmType.String },
		{ label: "Emitente", property: "IssuerName", type: EdmType.String },
		{ label: "Número", property: "Number", type: EdmType.Number },
		{ label: "Série", property: "Series", type: EdmType.String },
		{ label: "Valor", property: "TotalValue", type: EdmType.Number, scale: 2, delimiter: true },
		{ label: "CFOP", property: "Cfop", type: EdmType.String },
		{ label: "Lançada no SAP", property: "SapPosting", type: EdmType.String },
		{ label: "Situação do vínculo", property: "CoverageText", type: EdmType.String },
		...(futureDelivery ? [{ label: "Entrega futura", property: "FutureDeliveryText", type: EdmType.String }] : []),
		{ label: "Situação da NF-e", property: "SituationText", type: EdmType.String },
		{ label: "Chave de acesso", property: "AccessKey", type: EdmType.String },
	];
}

/** Linhas do Excel: as colunas calculadas (lançamento, vínculo, cancelamento) saem com os textos da tela. */
export function sapReceivedDfeExportRows(rows: ExportSource[]): Record<string, unknown>[] {
	return rows.map(row => ({
		...row,
		IssueDate: row.IssueDate ? new Date(row.IssueDate) : null,
		TotalValue: row.TotalValue === null || row.TotalValue === undefined ? null : Number(row.TotalValue),
		SapPosting: sapPostingText(row.SapDocEntry, row.SapIsDraft),
		CoverageText: coverageSituationText(row.CoverageSituation),
		FutureDeliveryText: futureDeliveryRoleText(row.FutureDeliveryRole),
		SituationText: row.Situation === "Cancelled" ? "Cancelada" : row.Situation === "Denied" ? "Denegada" : "Autorizada",
	}));
}

/** O que o "Dar entrada" faz com a resposta de `ReceivedDfesEntryPreview`. */
export type SapEntryStep =
	| { kind: "blocked"; message: string }
	| { kind: "adopt"; question: string }
	| { kind: "form"; warning: string };

/** `Adopt` adota a nota do SAP; `Post`/`Producer` abrem a inclusão; o resto (inclusive modo desconhecido) para aqui. */
export function sapEntryStep(preview: unknown): SapEntryStep {
	switch (odataProp<string>(preview, "Mode")) {
		case "Adopt":
			return {
				kind: "adopt",
				question: `Esta NF-e já está lançada no SAP (nota ${odataProp<number>(preview, "SapDocNum")}). O Siagro vai criar `
					+ "o documento de entrada com as linhas da nota do SAP, sem lançar outra. Continuar?",
			};
		case "Post":
		case "Producer":
			return { kind: "form", warning: odataProp<string>(preview, "Warning") ?? "" };
		default:
			return {
				kind: "blocked",
				message: odataProp<string>(preview, "Message") || "Não foi possível dar entrada nesta NF-e.",
			};
	}
}

/** Estado da tela conforme a configuração: falha na leitura (`loaded` falso) não é o mesmo que cobertura desligada. */
export function coverageGate(
	purchaseEnabled: boolean, loaded: boolean): { enabled: boolean; disabled: boolean; readFailed: boolean } {
	const enabled = loaded && purchaseEnabled === true;
	return { enabled, disabled: loaded && !enabled, readFailed: !loaded };
}
