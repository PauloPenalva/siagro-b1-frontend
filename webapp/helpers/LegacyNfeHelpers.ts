import { anyOfFilter } from "siagrob1/helpers/FilterHelpers";

/**
 * Regras de tela do Histórico de NF-e (notas migradas do sistema legado), puras para teste.
 */

/** Colunas da lista. O `Xml` nunca entra: é pesado e a lista só precisa do indicador `HasXml`. */
export const LEGACY_NFE_LIST_SELECT = "HasXml,IssuerTaxId,RecipientTaxId,AccessKey";

export type LegacyNfeFilterData = {
	Issuer?: string;
	DateFrom?: string;
	DateTo?: string;
	Number?: string;
	Recipient?: string;
	Status?: string[];
};

/** Notas anteriores a 2026 não têm XML guardado: sem ele não há DANFE nem download. */
export function legacyNfeFileActions(hasXml: boolean): { danfe: boolean; xml: boolean } {
	const enabled = hasXml === true;
	return { danfe: enabled, xml: enabled };
}

const esc = (value: string) => value.replace(/'/g, "''");

/**
 * `$filter` da lista. O período usa `ge`/`le` sobre a data digitada (meia-noite): o `le` inclui o
 * próprio último dia, então não se converte para `lt dia+1`. Status é enum: string crua.
 */
export function legacyNfeListFilter(data: LegacyNfeFilterData): string {
	const filters: string[] = [];

	const issuer = data.Issuer?.trim();
	if (issuer) {
		filters.push(`(contains(IssuerName,'${esc(issuer)}') or contains(IssuerTaxId,'${esc(issuer)}'))`);
	}
	if (data.DateFrom) {
		filters.push(`IssueDate ge ${data.DateFrom}`);
	}
	if (data.DateTo) {
		filters.push(`IssueDate le ${data.DateTo}`);
	}
	const number = data.Number?.trim();
	if (number && /^\d+$/.test(number)) {
		filters.push(`Number eq ${Number(number)}`);
	}
	const recipient = data.Recipient?.trim();
	if (recipient) {
		filters.push(`(contains(RecipientName,'${esc(recipient)}') or contains(RecipientTaxId,'${esc(recipient)}'))`);
	}
	const status = anyOfFilter("Status", data.Status);
	if (status) {
		filters.push(status);
	}

	return filters.length ? filters.join(" and ") : undefined;
}

export const LEGACY_NFE_STATUS_TEXT: Record<string, string> = {
	Authorized: "Autorizada",
	Cancelled: "Cancelada",
	Voided: "Inutilizada",
};

export const LEGACY_NFE_EVENT_TEXT: Record<string, string> = {
	Cancellation: "Cancelamento",
	CorrectionLetter: "Carta de correção",
	Voiding: "Inutilização",
};

export const legacyNfeStatusText = (value: string): string => LEGACY_NFE_STATUS_TEXT[value] ?? value ?? "";
export const legacyNfeEventText = (value: string): string => LEGACY_NFE_EVENT_TEXT[value] ?? value ?? "";

/** Estado do ObjectStatus por situação. */
export function legacyNfeStatusState(value: string): string {
	return value === "Authorized" ? "Success" : value === "Cancelled" ? "Error" : "Warning";
}

export const LEGACY_NFE_NOTICE =
	"Notas migradas do sistema legado. O total é aproximado (não inclui IPI nem ST). " +
	"A data dos eventos de cancelamento e inutilização é a da emissão da nota, pois o legado não guardou a data real. " +
	"Notas anteriores a 2026 não têm XML nem DANFE.";
