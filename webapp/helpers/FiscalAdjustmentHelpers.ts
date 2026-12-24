import { formatKg, parseBrNumber } from "siagrob1/helpers/FiscalCoverageHelpers";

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

/**
 * Meio para o par sobre inteiro escalado, como o `decimal.Round(…, ToEven)` do servidor. O toPrecision tira o ruído
 * binário antes de decidir se é meio (2,5 × 2,01 = 5,0249999… no ponto flutuante).
 */
function roundHalfEven(value: number, decimals: number): number {
	const scaled = Number((Math.abs(value) * 10 ** decimals).toPrecision(15));
	const floor = Math.floor(scaled);
	const diff = scaled - floor;
	const result = Math.abs(diff - 0.5) < 1e-9 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(scaled);
	return Math.sign(value) * result / 10 ** decimals || 0;
}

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

/**
 * kg digitado em 3 casas e R$ em 2, meio para o par, como o servidor: ele RECUSA mais casas que isso, então o cliente
 * arredonda antes de calcular teto/totais e antes de montar o corpo (nem mais estrito nem mais frouxo que ele).
 */
export function roundQuantity(value: number): number {
	return roundHalfEven(value, 3);
}

export function roundAmount(value: number): number {
	return roundHalfEven(value, 2);
}

function typedQuantity(text: string): number {
	return roundQuantity(typed(text));
}

function typedAmount(text: string): number {
	return roundAmount(typed(text));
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

/**
 * "Complemento" / "Devolução fiscal": o rótulo do tipo no documento e no vínculo. A devolução fiscal da NF emitida pelo
 * cliente (`issuedByCustomer`) é "Devolução do cliente".
 */
export function adjustmentTypeText(type: string, issuedByCustomer = false): string {
	switch (type) {
		case "Complement": return "Complemento";
		case "FiscalReturn": return issuedByCustomer === true ? "Devolução do cliente" : "Devolução fiscal";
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

/** Teto da proposta de rateio: kg e R$; `undefined` = dimensão desconhecida, sem teto (0 só quando se SABE que é zero). */
export interface ProposalCap {
	quantity?: number;
	amount?: number;
}

/** R$ de uma devolução fiscal: quantidade (3 casas) × preço da linha citada, 2 casas, meio para o par (o teto do servidor). */
export function returnDocumentAmount(quantity: number, unitPrice: number): number {
	if (!(Number(quantity) > 0) || !(Number(unitPrice) > 0)) return 0;
	return roundAmount(roundQuantity(Number(quantity)) * Number(unitPrice));
}

/** Complemento do produto: o que decide o kg de uma unidade comercial. */
export interface KgComplement {
	CommercialUnitOfMeasureCode?: string;
	CommercialFactor?: number;
}

/**
 * kg por unidade da linha, como o `KgFactor` do servidor: KG ou vazio = 1; a UM comercial do produto = o fator dela;
 * qualquer outra coisa (ou complemento ainda não lido) = undefined (desconhecido).
 */
export function kgFactor(lineUnit: string, complement?: KgComplement): number {
	const unit = (lineUnit ?? "").trim().toUpperCase();
	if (unit === "" || unit === "KG") return 1;
	const commercial = (complement?.CommercialUnitOfMeasureCode ?? "").trim().toUpperCase();
	return complement && Number(complement.CommercialFactor) > 0 && unit === commercial ? Number(complement.CommercialFactor) : undefined;
}

/**
 * Fator de kg da linha citada; sem linha (nenhuma NF ou linha escolhida ainda) é desconhecido, não 1: o kgFactor trata
 * unidade vazia como kg, o que só vale para uma linha que existe.
 */
export function lineKgFactor(line: { UnitOfMeasureCode?: string }, complement?: KgComplement): number {
	return line ? kgFactor(line.UnitOfMeasureCode, complement) : undefined;
}

/**
 * kg do documento = quantidade na unidade da linha (já em 3 casas) × fator, 3 casas, meio para o par como o servidor;
 * fator desconhecido = desconhecido.
 */
export function documentKg(quantity: number, factor: number): number {
	return Number(factor) > 0 && Number(quantity) >= 0 ? roundQuantity(roundQuantity(Number(quantity)) * Number(factor)) : undefined;
}

export interface DocumentTotalsInput {
	type: AdjustmentType;
	valueOnly: boolean;
	/** Quantidade digitada, na unidade da linha citada; ausente/ilegível/≤ 0 = ainda não digitada. */
	quantity?: number;
	/** R$ digitado (complemento). */
	amount?: number;
	/** Preço unitário da linha citada (devolução fiscal). */
	unitPrice?: number;
	kgFactor?: number;
}

/**
 * O que o documento a emitir vale em kg e R$; `undefined` = desconhecido (nada digitado, preço ou fator ausentes).
 * Devolução fiscal: R$ = quantidade × preço. Complemento: R$ = o digitado; só valor = 0 kg (conhecido).
 */
export function documentTotals(input: DocumentTotalsInput): ProposalCap {
	const quantity = Number(input.quantity) > 0 ? Number(input.quantity) : undefined;
	const kg = input.valueOnly ? 0 : quantity === undefined ? undefined : documentKg(quantity, input.kgFactor);
	let amount: number;
	if (input.type === "FiscalReturn") {
		amount = quantity !== undefined && Number(input.unitPrice) > 0 ? returnDocumentAmount(quantity, input.unitPrice) : undefined;
	} else {
		amount = Number(input.amount) > 0 ? roundAmount(Number(input.amount)) : undefined;
	}
	return { quantity: kg, amount };
}

export interface ProposalPlanInput extends DocumentTotalsInput {
	mode: "create" | "allocate";
	/** A proposta ainda é a do sistema (ninguém mexeu nas linhas). */
	proposing: boolean;
	/** Saldo da carga em módulo (emitir); ausente = sem saldo a limitar. */
	balanceQuantity?: number;
	balanceAmount?: number;
	/** O que ainda falta ratear do documento (ratear depois). */
	remainingQuantity?: number;
	remainingAmount?: number;
}

function minDefined(a: number, b: number): number {
	return a === undefined ? b : b === undefined ? a : Math.min(a, b);
}

/**
 * Qual teto vale agora e se a proposta se refaz sozinha quando o documento muda. Emitir: o menor entre o saldo da
 * carga e o documento (dimensão desconhecida não limita). Ratear depois: o que falta ratear (só valor: kg 0). Só se
 * refaz ao emitir e enquanto a proposta é a do sistema.
 */
export function proposalPlan(input: ProposalPlanInput): { cap: ProposalCap; recompute: boolean } {
	if (input.mode === "allocate") {
		return {
			cap: { quantity: input.valueOnly ? 0 : input.remainingQuantity, amount: input.remainingAmount },
			recompute: false,
		};
	}
	const document = documentTotals(input);
	return {
		cap: {
			quantity: minDefined(document.quantity, typeof input.balanceQuantity === "number" ? round(input.balanceQuantity, 3) : undefined),
			amount: minDefined(document.amount, typeof input.balanceAmount === "number" ? round(input.balanceAmount, 2) : undefined),
		},
		recompute: input.proposing === true,
	};
}

/**
 * Preenche o teto pelos valores na ordem das linhas: cada uma leva o que cabe do que sobrou. Os valores e o teto são
 * arredondados antes (3 casas no kg, 2 no R$) e o resto sai de subtração arredondada, então a soma fecha com o teto
 * sem perder nem inventar centavo. Teto ausente (`undefined`) devolve os valores como estão.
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

/** Soma do rateio: kg com 3 casas, R$ com 2 (sem o ruído do ponto flutuante). */
export function allocationTotals(rows: AdjustmentAllocationRow[]): { quantity: number; amount: number } {
	const unreadable = unreadableRowMessage(rows);
	if (unreadable) throw new Error(unreadable);
	let quantity = 0;
	let amount = 0;
	for (const r of rows ?? []) {
		quantity += typedQuantity(r.Quantity);
		amount += typedAmount(r.Amount);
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
	if (input.valueOnly && rows.some(r => typedQuantity(r.Quantity) > 0)) {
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
		const quantity = typedQuantity(r.Quantity);
		const amount = typedAmount(r.Amount);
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
	if (Number(input.quantity) > 0) body.Quantity = roundQuantity(Number(input.quantity));
	if (Number(input.amount) > 0) body.Amount = roundAmount(Number(input.amount));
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
		(typeof r.BalanceQuantity === "number" && typedQuantity(r.Quantity) > round(r.BalanceQuantity, 3) + 1e-9)
		|| (typeof r.BalanceAmount === "number" && typedAmount(r.Amount) > round(r.BalanceAmount, 2) + 1e-9));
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

/** Item de Select de tipo de documento de saída (filtro da lista, relatórios). */
export type InvoiceTypeOption = { Key: string; Text: string };

/**
 * "Tipo" do filtro da lista de documentos de saída (chave = nome do enum). Complemento e Devolução fiscal só existem em
 * SAPB1: em STANDALONE (ou com o modo ainda não lido) a lista é a de antes.
 */
export function salesInvoiceTypeFilterOptions(sapMode: boolean): InvoiceTypeOption[] {
	const options = [
		{ Key: "", Text: "Todos" }, { Key: "Normal", Text: "Normal" }, { Key: "Return", Text: "Retorno" },
		{ Key: "IcmsComplement", Text: "Complemento de ICMS" },
	];
	return sapMode === true
		? [...options, { Key: "Complement", Text: "Complemento" }, { Key: "FiscalReturn", Text: "Devolução fiscal" }]
		: options;
}

/** "Tipo" dos relatórios de documentos de saída (chave = número do enum, como o relatório espera). 3 e 4 só em SAPB1. */
export function salesInvoiceReportTypeOptions(sapMode: boolean): InvoiceTypeOption[] {
	const options = [
		{ Key: "", Text: "Todos" }, { Key: "0", Text: "Normal" }, { Key: "1", Text: "Devolução" },
		{ Key: "2", Text: "Complemento de ICMS" },
	];
	return sapMode === true
		? [...options, { Key: "3", Text: "Complemento" }, { Key: "4", Text: "Devolução fiscal" }]
		: options;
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
