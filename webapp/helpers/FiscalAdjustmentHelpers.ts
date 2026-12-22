import { FiscalCoverageDelivery, formatKg, parseBrNumber } from "siagrob1/helpers/FiscalCoverageHelpers";

/**
 * Ajustes fiscais de venda (GAC-1226 parte A, §9): "Complemento" (falta de NF) e "Devolução fiscal" (sobra de NF),
 * documentos só fiscais rateados por entrega em kg e R$. As contas de saldo e teto são do servidor; aqui só se propõe,
 * se confere o óbvio antes de enviar e se monta o corpo das ações.
 */

/** Nomes do enum InvoiceType do servidor que são ajuste (3 = Complement, 4 = FiscalReturn). */
export type AdjustmentType = "Complement" | "FiscalReturn";

/** Linha do rateio. Quantity e Amount são o texto digitado (pt-BR); o saldo vem em módulo, null = desconhecido. */
export interface AdjustmentAllocationRow {
	DeliveryItemKey: string;
	SalesContractKey: string;
	Label: string;
	BalanceQuantity: number;
	BalanceAmount: number;
	Quantity: string;
	Amount: string;
}

const QUANTITY_TOLERANCE = 0.001;
const AMOUNT_TOLERANCE = 0.005;

/** Meio para cima sobre inteiro escalado (1,005 → 1,01); o toPrecision tira o ruído binário de 1,005 × 100. */
function round(value: number, decimals: number): number {
	const factor = 10 ** decimals;
	const scaled = Math.round(Number((Math.abs(value) * factor).toPrecision(15)));
	return Math.sign(value) * scaled / factor || 0;
}

/** Texto digitado → número; vazio ou ilegível → 0 (a validação separa o ilegível). */
function typed(text: string): number {
	const n = parseBrNumber(text);
	return n === null || Number.isNaN(n) ? 0 : n;
}

function isUnreadable(text: string): boolean {
	return Number.isNaN(parseBrNumber(text));
}

/** Primeira linha com kg ou R$ ilegível, em frase pt-BR; "" se todas leem. */
function unreadableRowMessage(rows: AdjustmentAllocationRow[]): string {
	for (const r of rows ?? []) {
		if (isUnreadable(r.Quantity)) return `Quantidade inválida no rateio (${r.Label}).`;
		if (isUnreadable(r.Amount)) return `Valor inválido no rateio (${r.Label}).`;
	}
	return "";
}

function formatAmount(value: number): string {
	return Number(value ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "Complemento" / "Devolução fiscal": o rótulo do tipo no documento e no vínculo. */
export function adjustmentTypeText(type: string): string {
	switch (type) {
		case "Complement": return "Complemento";
		case "FiscalReturn": return "Devolução fiscal";
		default: return type ?? "";
	}
}

/** Sinal do saldo (Saldo = Real − Fiscal): +1 falta, −1 sobra, 0 dentro da tolerância. O kg decide; sem kg, o valor. */
function balanceSign(quantity: number, amount: number): number {
	if (typeof quantity === "number" && Math.abs(quantity) >= QUANTITY_TOLERANCE) {
		return Math.sign(quantity);
	}
	if (typeof amount === "number" && Math.abs(amount) >= AMOUNT_TOLERANCE) {
		return Math.sign(amount);
	}
	return 0;
}

/** Falta de NF → Complemento; sobra → Devolução fiscal; saldo zerado ou desconhecido → nenhum. */
export function suggestAdjustmentType(balanceKg: number, balanceAmount: number): AdjustmentType {
	const sign = balanceSign(balanceKg, balanceAmount);
	return sign > 0 ? "Complement" : sign < 0 ? "FiscalReturn" : null;
}

/** Teto da proposta de rateio (o documento a emitir): kg e R$; ausente = sem teto naquela unidade. */
export interface ProposalCap {
	quantity?: number;
	amount?: number;
}

/** R$ de uma devolução fiscal: quantidade (na unidade da linha citada) × preço unitário da linha, meio para cima em 2 casas. */
export function returnDocumentAmount(quantity: number, unitPrice: number): number {
	if (!(Number(quantity) > 0) || !(Number(unitPrice) > 0)) return 0;
	return round(Number(quantity) * Number(unitPrice), 2);
}

export interface ProposalCapInput {
	type: AdjustmentType;
	valueOnly: boolean;
	/** Quantidade do documento na unidade da linha citada; ausente ou ilegível = 0. */
	quantity: number;
	/** A linha citada é em KG: só então a quantidade do documento é kg (outra unidade: quem converte é o servidor). */
	unitIsKg: boolean;
	/** Preço unitário da linha citada (devolução fiscal). */
	unitPrice?: number;
	/** R$ digitado (complemento). */
	amount?: number;
	/** Saldo da carga em módulo; ausente = sem saldo a limitar. */
	balanceQuantity?: number;
	balanceAmount?: number;
}

/**
 * O que a proposta de rateio pode somar: o menor entre o saldo da carga e o documento. Devolução fiscal vale
 * quantidade × preço da linha citada (sem preço, nada se propõe em R$); complemento vale o valor digitado. O kg do
 * documento só é conhecido quando a linha é em KG: em outra unidade (ou só valor) não se propõe kg.
 */
export function proposalCap(input: ProposalCapInput): ProposalCap {
	const quantity = Number(input.quantity) > 0 ? Number(input.quantity) : 0;
	const documentQuantity = input.valueOnly || !input.unitIsKg ? 0 : round(quantity, 3);
	const documentAmount = input.type === "FiscalReturn"
		? returnDocumentAmount(quantity, input.unitPrice)
		: round(Number(input.amount) > 0 ? Number(input.amount) : 0, 2);
	return {
		quantity: typeof input.balanceQuantity === "number" ? Math.min(round(input.balanceQuantity, 3), documentQuantity) : documentQuantity,
		amount: typeof input.balanceAmount === "number" ? Math.min(round(input.balanceAmount, 2), documentAmount) : documentAmount,
	};
}

/**
 * Reparte o teto pelos valores, na ordem: cada um leva o que cabe do que sobrou. Teto ausente devolve os valores como
 * estão; o resto é sempre em inteiros escalados, então a soma é exata (nenhum centavo se perde nem se inventa).
 */
export function capValues(values: number[], cap: number, decimals: number, alreadyUsed = 0): number[] {
	if (typeof cap !== "number") return values.slice();
	let left = Math.max(0, round(cap - alreadyUsed, decimals));
	return values.map(v => {
		const take = Math.min(round(v, decimals), left);
		left = round(left - take, decimals);
		return take;
	});
}

/** Entregas com saldo do sinal do tipo viram linhas do rateio, com o saldo em módulo como valor proposto (até o teto). */
export function proposeAllocations(deliveries: FiscalCoverageDelivery[], type: AdjustmentType, cap?: ProposalCap): AdjustmentAllocationRow[] {
	const wanted = type === "Complement" ? 1 : -1;
	const kept = (deliveries ?? []).filter(d => balanceSign(d.BalanceQuantity, d.BalanceAmount) === wanted);
	// Só a parte do saldo que tem o sinal do tipo: a outra (se vier com sinal oposto) não se propõe.
	const quantities = capValues(
		kept.map(d => typeof d.BalanceQuantity === "number" ? Math.max(0, wanted * d.BalanceQuantity) : 0), cap?.quantity, 3);
	const amounts = capValues(
		kept.map(d => typeof d.BalanceAmount === "number" ? Math.max(0, wanted * d.BalanceAmount) : 0), cap?.amount, 2);
	return kept.map((d, i) => ({
		DeliveryItemKey: d.DeliveryItemKey,
		SalesContractKey: d.SalesContractKey,
		Label: [d.InvoiceNumber && `NF ${d.InvoiceNumber}`, d.ContractCode].filter(Boolean).join(" / ") || d.DeliveryItemKey,
		BalanceQuantity: typeof d.BalanceQuantity === "number" ? Math.abs(d.BalanceQuantity) : null,
		BalanceAmount: typeof d.BalanceAmount === "number" ? Math.abs(d.BalanceAmount) : null,
		Quantity: quantities[i] > 0 ? formatKg(quantities[i]) : "",
		Amount: amounts[i] > 0 ? formatAmount(amounts[i]) : "",
	}));
}

/** Soma do rateio: kg com 3 casas, R$ com 2 (sem o ruído do ponto flutuante). */
export function allocationTotals(rows: AdjustmentAllocationRow[]): { quantity: number; amount: number } {
	const unreadable = unreadableRowMessage(rows);
	if (unreadable) throw new Error(unreadable);
	let quantity = 0;
	let amount = 0;
	for (const r of rows ?? []) {
		quantity += round(typed(r.Quantity), 3);
		amount += round(typed(r.Amount), 2);
	}
	return { quantity: round(quantity, 3), amount: round(amount, 2) };
}

export interface AdjustmentInput {
	type: AdjustmentType;
	/** Quantidade do documento, na unidade da linha da NF citada (0 = só valor). */
	quantity: number;
	/** R$ do documento (só no complemento). */
	amount: number;
	/** Documento só de valor: o rateio é só em R$. */
	valueOnly?: boolean;
	/** Teto do rateio em kg e em R$ (o documento); ausente = não confere (o servidor decide). */
	documentQuantity?: number;
	documentAmount?: number;
	/** O que o teto é: o total do documento (emitir) ou o que ainda falta ratear (ratear depois). */
	ceiling?: "document" | "remaining";
	rows: AdjustmentAllocationRow[];
}

/** Recusa em pt-BR antes de enviar; null = pode enviar. Quem decide de fato é o servidor. */
export function validateAdjustment(input: AdjustmentInput): string {
	if (input.type === "Complement" && !(Number(input.amount) > 0)) {
		return "Informe o valor do complemento.";
	}
	if (input.type === "FiscalReturn" && !(Number(input.quantity) > 0)) {
		return "Informe a quantidade da devolução fiscal.";
	}

	const rows = input.rows ?? [];
	const unreadable = unreadableRowMessage(rows);
	if (unreadable) return unreadable;
	if (input.valueOnly && rows.some(r => typed(r.Quantity) > 0)) {
		return "Documento só de valor não ratea em kg.";
	}

	const totals = allocationTotals(rows);
	const ceilingText = input.ceiling === "remaining" ? "que falta ratear" : "total do documento";
	if (typeof input.documentQuantity === "number" && totals.quantity > round(input.documentQuantity, 3) + QUANTITY_TOLERANCE + 1e-9) {
		return `O rateio em kg passa do ${ceilingText} (${formatKg(input.documentQuantity)}).`;
	}
	if (typeof input.documentAmount === "number" && round(totals.amount, 2) > round(input.documentAmount, 2) + 1e-9) {
		return `O rateio em R$ passa do ${ceilingText} (${formatAmount(input.documentAmount)}).`;
	}
	return null;
}

/**
 * Corpo do rateio nas ações FiscalAdjustmentsCreate e FiscalAdjustmentsAllocate: coleções paralelas (mesmo tamanho e
 * ordem), números (Edm.Double, nunca texto). Linha sem kg e sem valor fica de fora.
 */
export function allocationPayload(rows: AdjustmentAllocationRow[]): {
	DeliveryItemKeys: string[]; SalesContractKeys: string[]; Quantities: number[]; Amounts: number[];
} {
	const unreadable = unreadableRowMessage(rows);
	if (unreadable) throw new Error(unreadable);
	const payload = { DeliveryItemKeys: [] as string[], SalesContractKeys: [] as string[], Quantities: [] as number[], Amounts: [] as number[] };
	for (const r of rows ?? []) {
		const quantity = round(typed(r.Quantity), 3);
		const amount = round(typed(r.Amount), 2);
		if (!(quantity > 0) && !(amount > 0)) continue;
		payload.DeliveryItemKeys.push(r.DeliveryItemKey);
		payload.SalesContractKeys.push(r.SalesContractKey);
		payload.Quantities.push(quantity);
		payload.Amounts.push(amount);
	}
	return payload;
}

export interface AdjustmentCreateInput {
	type: AdjustmentType;
	originInvoiceKey: string;
	originItemKey?: string;
	usageCode?: number;
	quantity?: number;
	amount?: number;
	paymentConditionCode?: number;
	taxPayerComments?: string;
	shipmentLoadKey?: string;
	rows?: AdjustmentAllocationRow[];
}

/**
 * Corpo de FiscalAdjustmentsCreate: só vai o que foi informado (opcional ausente = 0 / sem rateio). O rateio vazio
 * não manda as quatro coleções ("ratear depois"). Kg e R$ são números (Edm.Double).
 */
export function adjustmentCreateBody(input: AdjustmentCreateInput): Record<string, unknown> {
	const body: Record<string, unknown> = { Type: input.type, OriginInvoiceKey: input.originInvoiceKey };
	if (input.originItemKey) body.OriginItemKey = input.originItemKey;
	if (typeof input.usageCode === "number") body.UsageCode = input.usageCode;
	if (Number(input.quantity) > 0) body.Quantity = Number(input.quantity);
	if (Number(input.amount) > 0) body.Amount = Number(input.amount);
	if (typeof input.paymentConditionCode === "number") body.PaymentConditionCode = input.paymentConditionCode;
	if (input.taxPayerComments?.trim()) body.TaxPayerComments = input.taxPayerComments.trim();
	if (input.shipmentLoadKey) body.ShipmentLoadKey = input.shipmentLoadKey;
	const allocation = allocationPayload(input.rows ?? []);
	if (allocation.DeliveryItemKeys.length > 0) Object.assign(body, allocation);
	return body;
}

/** Corpo de FiscalAdjustmentsAllocate: chave e as quatro coleções, ao menos uma linha (o servidor recusa vazio). */
export function adjustmentAllocateBody(key: string, rows: AdjustmentAllocationRow[]): Record<string, unknown> {
	const allocation = allocationPayload(rows);
	if (allocation.DeliveryItemKeys.length === 0) throw new Error("Informe ao menos uma entrega para ratear.");
	return { Key: key, ...allocation };
}

export interface AdjustmentListFilter {
	cardCode?: string;
	salesContractKey?: string;
	customerContractNumber?: string;
	/** Nome de InvoiceStatus: Pending | Confirmed | Cancelled | Returned. */
	status?: string;
	onlyUnallocated?: boolean;
	/** Date (dia local) ou "yyyy-MM-dd". */
	dateFrom?: Date | string;
	dateTo?: Date | string;
}

/** "yyyy-MM-dd" do dia local (nunca toISOString, que é UTC e desloca o dia à noite). */
export function localDateText(value: Date | string): string {
	if (typeof value === "string") return value.trim().slice(0, 10);
	if (!(value instanceof Date) || Number.isNaN(value.getTime())) return "";
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** Corpo de FiscalAdjustmentsList: tudo opcional; só vai o preenchido; datas como texto "yyyy-MM-dd". */
export function adjustmentListPayload(filter: AdjustmentListFilter): Record<string, unknown> {
	const body: Record<string, unknown> = {};
	const text = (v?: string) => (v ?? "").trim();
	if (text(filter?.cardCode)) body.CardCode = text(filter.cardCode);
	if (text(filter?.salesContractKey)) body.SalesContractKey = text(filter.salesContractKey);
	if (text(filter?.customerContractNumber)) body.CustomerContractNumber = text(filter.customerContractNumber);
	if (text(filter?.status)) body.Status = text(filter.status);
	if (filter?.onlyUnallocated === true) body.OnlyUnallocated = true;
	const from = filter?.dateFrom ? localDateText(filter.dateFrom) : "";
	const to = filter?.dateTo ? localDateText(filter.dateTo) : "";
	if (from) body.DateFrom = from;
	if (to) body.DateTo = to;
	return body;
}

/** Aviso (não bloqueia) quando o rateio passa do saldo da entrega: o saldo troca de sinal. Saldo desconhecido não avisa. */
export function overBalanceWarning(rows: AdjustmentAllocationRow[]): string {
	const over = (rows ?? []).filter(r =>
		(typeof r.BalanceQuantity === "number" && round(typed(r.Quantity), 3) > round(r.BalanceQuantity, 3) + 1e-9)
		|| (typeof r.BalanceAmount === "number" && round(typed(r.Amount), 2) > round(r.BalanceAmount, 2) + 1e-9));
	if (over.length === 0) return null;
	return over.length === 1
		? `O saldo da entrega ${over[0].Label} vai inverter.`
		: `O saldo das entregas ${over.map(r => r.Label).join(", ")} vai inverter.`;
}

/* ------------------------------------------------------------------ */
/* Carga (Tarefa 14): ajuste fiscal pendurado na carga e botão         */
/* ------------------------------------------------------------------ */

/**
 * Documento só fiscal: Complemento e Devolução fiscal. Pendurado na carga (`ShipmentLoadKey`) ao lado dos documentos
 * físicos, NUNCA é entrega nem devolução física: não conta como NF da carga em botão, total ou conferência. É o único
 * lugar com a comparação de texto; as views usam `formatter.isPhysicalInvoice`.
 */
export function isFiscalOnlyInvoice(type: string): boolean {
	return type === "Complement" || type === "FiscalReturn";
}

/** Documento de saída da carga, só com o que o botão "Ajuste fiscal" lê (enums chegam como texto do OData). */
export interface LoadInvoiceRow {
	Key: string;
	InvoiceNumber: string;
	TaxDocumentNumber: string;
	InvoiceType: string;
	InvoiceStatus: string;
	SapDocEntry: number;
	SapDraftEntry: number;
	CardCode: string;
	CardName: string;
}

function hasValue(value: unknown): boolean {
	return value !== null && value !== undefined && value !== "";
}

/** NF física viva da carga com nota no SAP: Normal, confirmada, com `SapDocEntry`. */
function isLiveSapInvoice(row: LoadInvoiceRow): boolean {
	return row?.InvoiceType === "Normal" && row.InvoiceStatus === "Confirmed" && hasValue(row.SapDocEntry);
}

/** Há NF viva com nota no SAP na carga (os ajustes fiscais da carga ignoram os documentos só fiscais). */
export function hasLiveSapInvoice(rows: LoadInvoiceRow[]): boolean {
	return (rows ?? []).some(isLiveSapInvoice);
}

/**
 * NFs da carga que o ajuste pode citar: viva com nota no SAP; a devolução fiscal só cita a emitida pelo Siagro (tem
 * esboço, `SapDraftEntry`), como a devolução da recusa.
 */
export function citableLoadInvoices(rows: LoadInvoiceRow[], type: AdjustmentType): LoadInvoiceRow[] {
	return (rows ?? []).filter(row => isLiveSapInvoice(row) && (type !== "FiscalReturn" || hasValue(row.SapDraftEntry)));
}

/**
 * "Ajuste fiscal" visível na carga: chave ligada, carga Normal, quadro de cobertura lido, saldo diferente de zero (o
 * tipo sai dele) e ao menos uma NF viva com nota no SAP. Se a devolução fiscal não tiver NF citável, o botão ainda
 * aparece e a escolha explica.
 */
export function canAdjustLoad(state: {
	loadType: string; enabled: boolean; loaded: boolean; balanceKg: number; balanceAmount: number; invoices: LoadInvoiceRow[];
}): boolean {
	return state.enabled === true && state.loaded === true && state.loadType === "Normal"
		&& suggestAdjustmentType(state.balanceKg, state.balanceAmount) !== null
		&& hasLiveSapInvoice(state.invoices);
}

/** Recusa de "Retornar" para documento só fiscal (não há mercadoria a retornar); "" para os demais. */
export function fiscalOnlyReturnMessage(type: string): string {
	if (type === "Complement") return "O complemento fiscal não pode ser retornado.";
	if (type === "FiscalReturn") return "A devolução fiscal não pode ser retornada.";
	return "";
}

/**
 * NF citada do documento de ajuste: DUAS leituras de escalares por chave, sem `$expand`. O GET por chave devolve a
 * entidade já carregada pelo serviço, que não inclui `SalesInvoiceOrigin`: o `$expand` voltaria 200 com origem nula. A
 * navegação e a propriedade tardia por rota também dão 404 nesta API.
 * (1) a chave da NF citada, no cabeçalho do documento; (2) o número dessa NF.
 */
export function citedOriginKeyUrl(salesInvoicesPath: string, key: string): string {
	return `${salesInvoicesPath}(${key})?$select=Key,SalesInvoiceOriginKey`;
}

export function citedInvoiceUrl(salesInvoicesPath: string, originKey: string): string {
	return `${salesInvoicesPath}(${originKey})?$select=Key,InvoiceNumber,TaxDocumentNumber`;
}

/** Chave da NF citada lida do cabeçalho; nula quando não há (o complemento pode citar só pela linha). */
export function citedOriginKeyFrom(raw: unknown): string {
	const key = (raw as { SalesInvoiceOriginKey?: string })?.SalesInvoiceOriginKey;
	return key ? key : null;
}

/** A NF citada para o link do cabeçalho: número fiscal quando há, senão o do documento. Sem chave, nada. */
export function citedInvoiceFrom(raw: unknown): { Key: string; Text: string } {
	const o = raw as { Key?: string; InvoiceNumber?: string; TaxDocumentNumber?: string };
	if (!o?.Key) return null;

	const number = o.TaxDocumentNumber?.trim() || o.InvoiceNumber?.trim();
	return { Key: o.Key, Text: number ? `NF ${number}` : "NF citada" };
}

/** Guid igual sem diferenciar maiúscula (a chave da rota e a do OData podem divergir na caixa). */
export function sameKey(a: string, b: string): boolean {
	return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}
