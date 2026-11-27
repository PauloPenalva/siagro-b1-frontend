/** Portões do diálogo de faturamento: modo da integração (SAPB1 x STANDALONE) e filial que emite NF-e (GAC-1226). */
export type BillingFlags = { SapMode?: boolean; NfeFlow?: boolean; InvoiceCardCode?: string };

/**
 * Cliente para o qual a nota é emitida. O "Cliente da nota" só vale em SAPB1 com a filial emitindo NF-e;
 * vazio ou fora desse caso, vale o cliente da liberação (o do contrato).
 */
export function billingCardCode(flags: BillingFlags, releaseCardCode?: string): string {
	const invoiceCardCode = (flags.InvoiceCardCode ?? "").trim();
	if (flags.SapMode === true && flags.NfeFlow === true && invoiceCardCode) {
		return invoiceCardCode;
	}
	return releaseCardCode ?? "";
}

/**
 * O complemento fiscal vale para esta nota: filial emitindo NF-e e, em SAPB1, documento do tipo NF-e ("Outros / Sem
 * NF" não vai ao SAP como nota). STANDALONE não depende do tipo.
 */
export function fiscalComplementApplies(flags: BillingFlags, taxDocumentKind?: string): boolean {
	return flags.NfeFlow === true && (flags.SapMode !== true || taxDocumentKind === "Nfe");
}

/** Complemento fiscal do contrato: vale para a nota (`fiscalComplementApplies`) e há uma liberação (contrato) escolhida. */
export function showFiscalComplement(flags: BillingFlags, taxDocumentKind?: string, contractKey?: string): boolean {
	return fiscalComplementApplies(flags, taxDocumentKind) && !!contractKey;
}

/** Pedido/item do cliente: dado do fluxo STANDALONE, nunca exibido em SAPB1. */
export function showCustomerOrder(flags: BillingFlags): boolean {
	return flags.SapMode !== true;
}

// Formatters do Billing.fragment.xml (core:require): as partes chegam soltas, na ordem do binding.

/** Campos do complemento fiscal (natureza, condição, informações). */
export function isFiscalComplementVisible(
	nfeFlow: boolean, sapMode: boolean, taxDocumentKind: string, contractKey: string): boolean {
	return showFiscalComplement({ NfeFlow: nfeFlow, SapMode: sapMode }, taxDocumentKind, contractKey);
}

/** Pedido / Item do cliente: o complemento visível e fora do SAPB1. */
export function isCustomerOrderVisible(
	nfeFlow: boolean, sapMode: boolean, taxDocumentKind: string, contractKey: string): boolean {
	const flags = { NfeFlow: nfeFlow, SapMode: sapMode };
	return showFiscalComplement(flags, taxDocumentKind, contractKey) && showCustomerOrder(flags);
}

/** Aviso de complemento incompleto: consultado sem erro e sem natureza/condição. */
export function isFiscalComplementIncomplete(
	nfeFlow: boolean, sapMode: boolean, taxDocumentKind: string, contractKey: string,
	loading: boolean, error: boolean, isComplete: boolean): boolean {
	return showFiscalComplement({ NfeFlow: nfeFlow, SapMode: sapMode }, taxDocumentKind, contractKey)
		&& !loading && error !== true && isComplete !== true;
}

/** Aviso de falha na consulta do complemento. */
export function isFiscalComplementError(
	nfeFlow: boolean, sapMode: boolean, taxDocumentKind: string, error: boolean): boolean {
	return fiscalComplementApplies({ NfeFlow: nfeFlow, SapMode: sapMode }, taxDocumentKind) && error === true;
}
