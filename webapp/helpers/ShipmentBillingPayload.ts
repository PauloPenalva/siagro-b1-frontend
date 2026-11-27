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

/** Complemento fiscal do contrato: só com a filial emitindo NF-e e uma liberação (contrato) escolhida. */
export function showFiscalComplement(flags: BillingFlags, contractKey?: string): boolean {
	return flags.NfeFlow === true && !!contractKey;
}

/** Pedido/item do cliente: dado do fluxo STANDALONE, nunca exibido em SAPB1. */
export function showCustomerOrder(flags: BillingFlags): boolean {
	return flags.SapMode !== true;
}
