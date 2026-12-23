import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import {
	AdjustmentAllocationRow, AdjustmentType, adjustmentAllocateBody, adjustmentCreateBody, adjustmentTypeText,
	ProposalCap, allocationTotals, capValues, documentTotals, roundAmount, roundQuantity, validateAdjustment,
} from "siagrob1/helpers/FiscalAdjustmentHelpers";
import { FiscalCoverageDelivery, formatBrl, formatKg, parseBrNumber } from "siagrob1/helpers/FiscalCoverageHelpers";
import { SapOption } from "siagrob1/helpers/SapOptions";

/**
 * Estado do diálogo e da lista de "Ajustes fiscais de venda" (GAC-1226 parte A, §9.2) transformado em pedido ao
 * servidor. Nada aqui lança: toda recusa volta como frase pt-BR em `message` (os helpers de rateio lançam com número
 * ilegível, por isso a validação roda antes deles).
 */

const QUANTITY_TOLERANCE = 0.001;
const AMOUNT_TOLERANCE = 0.005;

/** Linha do rateio no diálogo: a do helper de ajustes + o que a tabela mostra. */
export interface AdjustmentEditorRow extends AdjustmentAllocationRow {
	/** Número fiscal da NF da entrega; sem ele, o do documento. */
	DocumentText: string;
	ContractCode: string;
	LoadCode: string;
	/** Saldo da entrega com sinal (Real − Fiscal: positivo = falta de NF, negativo = sobra); null = desconhecido. */
	SignedBalanceQuantity: number;
	SignedBalanceAmount: number;
}

/** Formulário de emissão (modelo do diálogo). Números chegam como o texto digitado em pt-BR. */
export interface AdjustmentFormState {
	Type: AdjustmentType;
	OriginInvoiceKey: string;
	OriginItemKey: string;
	/** Linhas da NF citada: com mais de uma, a linha é obrigatória. */
	LineCount: number;
	/** Unidade da linha citada: em KG a quantidade do documento já é o teto do rateio em kg. */
	UnitOfMeasureCode: string;
	UsageCode: string;
	/** Complemento só de valor (quantidade 0). */
	ValueOnly: boolean;
	QuantityText: string;
	AmountText: string;
	PaymentConditionCode: string;
	TaxPayerComments: string;
	ShipmentLoadKey: string;
	/** Preço unitário da linha citada: a devolução fiscal vale quantidade × preço (teto do rateio em R$). */
	UnitPrice?: number;
	/** kg por unidade da linha citada (KG/vazio = 1; UM comercial = o fator do produto); ausente = desconhecido. */
	KgFactor?: number;
	Rows: AdjustmentAllocationRow[];
}

export type AdjustmentRequest = { message: string; body: Record<string, unknown> };

function refuse(message: string): AdjustmentRequest {
	return { message, body: null };
}

function text(value: unknown): string {
	return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

/**
 * Código inteiro ("12"), com sinal: a condição de pagamento do SAP pode ser 0 ou negativa (-1 = "À Vista"), e o servidor
 * aceita qualquer Int32. Vazio → null; outra coisa → NaN.
 */
function code(value: string): number {
	const raw = text(value);
	if (!raw) return null;
	return /^-?\d+$/.test(raw) ? Number(raw) : NaN;
}

/** Item do Select da condição de pagamento do complemento. */
export type PaymentConditionChoice = { Key: string; Name: string };

/**
 * Itens do Select "Condição de pagamento" (SAPB1: a lista vem do SAP, como no complemento fiscal do contrato). O item
 * vazio vem primeiro e quer dizer "a da NF citada" (o pedido não leva condição). Leitura que falhou (`null`) deixa só ele:
 * emitir nunca fica bloqueado por isso.
 */
export function paymentConditionChoices(options: SapOption[]): PaymentConditionChoice[] {
	return [{ Key: "", Name: "A da NF citada" }, ...(options ?? []).map(o => ({ Key: o.Key, Name: o.Name }))];
}

/**
 * Pedido de FiscalAdjustmentsCreate a partir do formulário. Complemento: utilização e valor obrigatórios, quantidade
 * só se não for "só valor". Devolução fiscal: só a quantidade (o valor, a utilização e a condição vêm da NF citada no
 * servidor). O teto do rateio em kg só é conferido aqui quando a linha citada é em KG; em outra unidade, quem converte é
 * o servidor.
 */
export function adjustmentCreateRequest(state: AdjustmentFormState): AdjustmentRequest {
	if (!text(state.OriginInvoiceKey)) return refuse("Escolha a NF citada.");
	if (Number(state.LineCount) > 1 && !text(state.OriginItemKey)) return refuse("Escolha a linha da NF citada.");

	const complement = state.Type === "Complement";
	let usageCode: number;
	let paymentConditionCode: number;
	let amount = 0;
	let quantity = 0;

	if (complement) {
		usageCode = code(state.UsageCode);
		if (usageCode === null || Number.isNaN(usageCode)) return refuse("Informe a utilização do complemento.");
		const parsedAmount = parseBrNumber(state.AmountText);
		if (Number.isNaN(parsedAmount)) return refuse("Valor do complemento inválido.");
		// 2 casas antes de teto e corpo: o servidor recusa mais que isso.
		amount = roundAmount(parsedAmount ?? 0);
		paymentConditionCode = code(state.PaymentConditionCode);
		if (Number.isNaN(paymentConditionCode)) return refuse("Condição de pagamento inválida.");
	}

	const valueOnly = complement && state.ValueOnly === true;
	if (!valueOnly) {
		const parsedQuantity = parseBrNumber(state.QuantityText);
		if (Number.isNaN(parsedQuantity)) return refuse("Quantidade inválida.");
		// 3 casas antes do kg do documento (quantidade × fator) e do corpo: o servidor recusa mais que isso.
		quantity = roundQuantity(parsedQuantity ?? 0);
		if (complement && !(quantity > 0)) return refuse("Informe a quantidade do complemento ou marque \"Só valor\".");
	}

	const rows = state.Rows ?? [];
	// O que o documento vale (kg pelo fator da linha, R$ da devolução = quantidade × preço); desconhecido, o servidor julga.
	const totals = documentTotals({
		type: state.Type, valueOnly, quantity, amount, unitPrice: state.UnitPrice, kgFactor: state.KgFactor,
	});
	const message = validateAdjustment({
		type: state.Type,
		quantity,
		amount,
		valueOnly,
		documentQuantity: totals.quantity,
		documentAmount: complement ? amount : totals.amount,
		rows,
	});
	if (message) return refuse(message);

	try {
		return {
			message: null,
			body: adjustmentCreateBody({
				type: state.Type,
				originInvoiceKey: text(state.OriginInvoiceKey),
				originItemKey: text(state.OriginItemKey) || undefined,
				usageCode: complement ? usageCode : undefined,
				quantity,
				amount: complement ? amount : undefined,
				paymentConditionCode: complement && paymentConditionCode !== null ? paymentConditionCode : undefined,
				taxPayerComments: state.TaxPayerComments,
				shipmentLoadKey: text(state.ShipmentLoadKey) || undefined,
				rows,
			}),
		};
	} catch (e) {
		return refuse((e as Error).message);
	}
}

/**
 * Pedido de FiscalAdjustmentsAllocate ("Ratear" depois): o teto é o que o documento ainda tem a ratear em kg e R$. As
 * recusas de cabeçalho de `validateAdjustment` (valor/quantidade do documento) não se aplicam a documento já emitido:
 * por isso ele recebe 1 e 1 ali, e só o rateio é conferido.
 */
export function adjustmentAllocateRequest(
	key: string, type: AdjustmentType, remainingQuantity: number, remainingAmount: number, rows: AdjustmentAllocationRow[],
): AdjustmentRequest {
	const message = validateAdjustment({
		type, quantity: 1, amount: 1, documentQuantity: remainingQuantity, documentAmount: remainingAmount,
		ceiling: "remaining", rows: rows ?? [],
	});
	if (message) return refuse(message);
	try {
		return { message: null, body: adjustmentAllocateBody(key, rows ?? []) };
	} catch (e) {
		return refuse((e as Error).message);
	}
}

function rowKey(r: { DeliveryItemKey: string; SalesContractKey: string }): string {
	return `${r.DeliveryItemKey}|${r.SalesContractKey}`;
}

function hasTyped(r: AdjustmentAllocationRow): boolean {
	return text(r.Quantity) !== "" || text(r.Amount) !== "";
}

/** Parte do saldo que o tipo cobre, em módulo: falta no complemento, sobra na devolução; a outra é null (sem aviso). */
function balanceFor(value: number, wanted: number): number {
	if (typeof value !== "number") return null;
	return Math.sign(value) === wanted ? Math.abs(value) : null;
}

/**
 * Linhas do rateio depois de "Buscar entregas": as já digitadas ficam (na ordem em que estavam), as vazias dão lugar ao
 * resultado novo, e entrega × contrato não se repete.
 */
export function editorRows(
	current: AdjustmentEditorRow[], deliveries: FiscalCoverageDelivery[], type: AdjustmentType,
): AdjustmentEditorRow[] {
	const wanted = type === "Complement" ? 1 : -1;
	const kept = (current ?? []).filter(hasTyped);
	const seen = new Set(kept.map(rowKey));
	const added: AdjustmentEditorRow[] = [];
	for (const d of deliveries ?? []) {
		if (seen.has(rowKey(d))) continue;
		seen.add(rowKey(d));
		const documentText = d.TaxDocumentNumber || d.InvoiceNumber || "";
		added.push({
			DeliveryItemKey: d.DeliveryItemKey,
			SalesContractKey: d.SalesContractKey,
			Label: [documentText && `NF ${documentText}`, d.ContractCode].filter(Boolean).join(" / ") || d.DeliveryItemKey,
			BalanceQuantity: balanceFor(d.BalanceQuantity, wanted),
			BalanceAmount: balanceFor(d.BalanceAmount, wanted),
			Quantity: "",
			Amount: "",
			DocumentText: documentText,
			ContractCode: d.ContractCode ?? "",
			LoadCode: d.LoadCode ?? "",
			SignedBalanceQuantity: typeof d.BalanceQuantity === "number" ? d.BalanceQuantity : null,
			SignedBalanceAmount: typeof d.BalanceAmount === "number" ? d.BalanceAmount : null,
		});
	}
	return [...kept, ...added];
}

function amountText(value: number): string {
	return Number(value).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * "Preencher pelo saldo": linhas ainda vazias recebem o saldo do tipo (só valor: só o R$), na ordem, até o teto (o
 * documento; o que as linhas já digitadas somam também conta). Sem teto, o saldo inteiro. Não muta a entrada.
 */
export function fillFromBalance<T extends AdjustmentAllocationRow>(rows: T[], valueOnly: boolean, cap?: ProposalCap): T[] {
	const list = rows ?? [];
	const used = { quantity: 0, amount: 0 };
	for (const r of list) {
		if (!hasTyped(r)) continue;
		used.quantity += roundQuantity(parseBrNumber(r.Quantity) || 0);
		used.amount += roundAmount(parseBrNumber(r.Amount) || 0);
	}
	const empty = list.filter(r => !hasTyped(r));
	const quantities = capValues(empty.map(r => !valueOnly && r.BalanceQuantity > 0 ? r.BalanceQuantity : 0), cap?.quantity, 3, used.quantity);
	const amounts = capValues(empty.map(r => r.BalanceAmount > 0 ? r.BalanceAmount : 0), cap?.amount, 2, used.amount);
	let i = 0;
	return list.map(r => {
		if (hasTyped(r)) return r;
		const quantity = quantities[i] > 0 ? formatKg(quantities[i]) : "";
		const amount = amounts[i] > 0 ? amountText(amounts[i]) : "";
		i++;
		return { ...r, Quantity: quantity, Amount: amount };
	});
}

/** Rodapé do rateio: "Rateado: x kg · R$ y de a kg · R$ b". Teto desconhecido sai do texto; número ilegível vira a recusa. */
export function allocationSummary(rows: AdjustmentAllocationRow[], documentQuantity: number, documentAmount: number): string {
	let totals: { quantity: number; amount: number };
	try {
		totals = allocationTotals(rows ?? []);
	} catch (e) {
		return (e as Error).message;
	}
	const done = `Rateado: ${formatKg(totals.quantity)} kg · ${formatBrl(totals.amount)}`;
	const ceiling = [
		typeof documentQuantity === "number" ? `${formatKg(documentQuantity)} kg` : "",
		typeof documentAmount === "number" ? formatBrl(documentAmount) : "",
	].filter(Boolean).join(" · ");
	return ceiling ? `${done} de ${ceiling}` : done;
}

/** Linha da lista FiscalAdjustmentsList, normalizada. */
export interface AdjustmentListRow {
	Key: string;
	InvoiceNumber: string;
	Type: string;
	TypeText: string;
	InvoiceStatus: string;
	NfeStatus: string;
	TaxDocumentNumber: string;
	InvoiceDate: string;
	CardCode: string;
	CardName: string;
	OriginInvoiceNumber: string;
	OriginTaxDocumentNumber: string;
	/** NF citada: o número fiscal, senão o do documento. */
	OriginText: string;
	LoadCode: string;
	Quantity: number;
	Amount: number;
	RemainingQuantity: number;
	RemainingAmount: number;
	/** Ainda há kg (≥ 0,001) ou R$ (≥ 0,005) a ratear. */
	HasRemaining: boolean;
	/** Documento só de valor (servidor); undefined quando a resposta não traz (backend antigo: deduz-se). */
	ValueOnly: boolean;
	/** Devolução fiscal da NF emitida pelo cliente (o texto do tipo vira "Devolução do cliente"). */
	IssuedByCustomer: boolean;
}

function toNumber(value: unknown): number {
	const n = Number(value);
	return value === null || value === undefined || value === "" || !Number.isFinite(n) ? 0 : n;
}

/** Linha da resposta (camelCase, ou PascalCase) com números de verdade. */
export function normalizeAdjustmentRow(raw: unknown): AdjustmentListRow {
	const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const pick = (name: string) => data[name.charAt(0).toLowerCase() + name.slice(1)] ?? data[name];
	const type = text(pick("Type"));
	const issuedByCustomer = pick("IssuedByCustomer") === true;
	const remainingQuantity = toNumber(pick("RemainingQuantity"));
	const remainingAmount = toNumber(pick("RemainingAmount"));
	const originNumber = text(pick("OriginInvoiceNumber"));
	const originTax = text(pick("OriginTaxDocumentNumber"));
	return {
		Key: text(pick("Key")),
		InvoiceNumber: text(pick("InvoiceNumber")),
		Type: type,
		TypeText: adjustmentTypeText(type, issuedByCustomer),
		InvoiceStatus: text(pick("InvoiceStatus")),
		NfeStatus: text(pick("NfeStatus")),
		TaxDocumentNumber: text(pick("TaxDocumentNumber")),
		InvoiceDate: text(pick("InvoiceDate")),
		CardCode: text(pick("CardCode")),
		CardName: text(pick("CardName")),
		OriginInvoiceNumber: originNumber,
		OriginTaxDocumentNumber: originTax,
		OriginText: originTax || originNumber,
		LoadCode: text(pick("LoadCode")),
		Quantity: toNumber(pick("Quantity")),
		Amount: toNumber(pick("Amount")),
		RemainingQuantity: remainingQuantity,
		RemainingAmount: remainingAmount,
		HasRemaining: remainingQuantity >= QUANTITY_TOLERANCE || remainingAmount >= AMOUNT_TOLERANCE,
		ValueOnly: typeof pick("ValueOnly") === "boolean" ? pick("ValueOnly") as boolean : undefined,
		IssuedByCustomer: issuedByCustomer,
	};
}

/** "Ratear" na linha: permissão de ajustes, algo a ratear e documento não cancelado (o servidor confere o resto). */
export function canAllocateAdjustment(row: AdjustmentListRow, canManageAdjustments: boolean): boolean {
	return canManageAdjustments === true && row?.HasRemaining === true && row.InvoiceStatus !== "Cancelled";
}

/**
 * "Só valor" no ratear depois. A lista (FiscalAdjustmentsList) não traz a flag; o resumo do documento traz
 * (`LineBalances[].ValueOnly`): com ela, vale ela. Sem ela, complemento sem kg a ratear é tratado como só valor (o
 * servidor recusa kg acima do saldo de qualquer forma). Devolução fiscal nunca é só valor.
 */
export function allocateValueOnly(type: AdjustmentType, valueOnly: boolean, remainingQuantity: number): boolean {
	if (type !== "Complement") return false;
	if (typeof valueOnly === "boolean") return valueOnly;
	return !(remainingQuantity > 0);
}

/** O kg do rateio é digitável: devolução fiscal sempre; complemento só se não for só de valor. */
export function kgEditable(type: AdjustmentType, valueOnly: boolean): boolean {
	return type !== "Complement" || valueOnly !== true;
}

function odataText(value: string): string {
	return `'${(value ?? "").replace(/'/g, "''")}'`;
}

/**
 * `$filter` do value help da NF citada: venda Normal, confirmada, com nota no SAP, do cliente. A devolução fiscal própria
 * exige também NF emitida pelo Siagro (esboço no SAP e não emitida por terceiro). `extra` vem do seed (ex.: a carga).
 */
export function originInvoiceFilter(type: AdjustmentType, cardCode: string, extra: string): string {
	return [
		"InvoiceType eq 'Normal'",
		"InvoiceStatus eq 'Confirmed'",
		"SapDocEntry ne null",
		`CardCode eq ${odataText(cardCode)}`,
		type === "FiscalReturn" ? "SapDraftEntry ne null and TaxDocumentIssuedByThirdParty eq false" : "",
		extra ? `(${extra})` : "",
	].filter(Boolean).join(" and ");
}

/**
 * Quantidade e valor digitados no cabeçalho do diálogo, como números já em 3 e 2 casas (meio para o par, como o
 * servidor); ilegível ou vazio = undefined (desconhecido). Mesma leitura do teto, do rodapé e do pedido.
 */
export function typedDocument(quantityText: string, amountText: string): { quantity: number; amount: number } {
	const quantity = parseBrNumber(quantityText);
	const amount = parseBrNumber(amountText);
	return {
		quantity: Number.isFinite(quantity) ? roundQuantity(quantity) : undefined,
		amount: Number.isFinite(amount) ? roundAmount(amount) : undefined,
	};
}

/**
 * Textos do "emitir sem ratear". Só a tela avulsa é a tela onde se rateia depois ("nesta tela"); da carga o documento
 * fica com saldo a ratear em "Ajustes fiscais de venda", e quem não tem a permissão não é mandado para uma tela que não
 * abre.
 */
export function allocateLaterTexts(fromLoad: boolean, canManageAdjustments: boolean): { note: string; confirm: string } {
	if (!fromLoad) {
		return {
			note: "Opcional: sem rateio o documento é emitido e fica com saldo a ratear nesta tela.",
			confirm: " Sem rateio: rateie depois nesta tela.",
		};
	}
	return {
		note: "Opcional: sem rateio o documento é emitido e fica com saldo a ratear.",
		confirm: canManageAdjustments === true
			? " Sem rateio: rateie depois em \"Ajustes fiscais de venda\"."
			: " Sem rateio: peça a quem tem acesso a \"Ajustes fiscais de venda\" para ratear.",
	};
}

/**
 * Faixa que barra a lista "Ajustes fiscais de venda"; null = a lista abre. As opções vêm todas desligadas (Enabled
 * false) em STANDALONE e com a cobertura fiscal desligada, também para ADMIN: isso não é falta de permissão. As duas
 * causas chegam iguais (o servidor não diz qual), por isso uma frase só. A chave "Ajustes fiscais" desligada só barra
 * criar: a lista e o ratear seguem.
 */
export function adjustmentListBlockMessage(
	options: { Enabled: boolean; CanManageAdjustments: boolean }, optionsFailed: boolean,
): string {
	if (optionsFailed) return "Não foi possível ler as opções dos ajustes fiscais. Atualize a página para tentar de novo.";
	if (options?.Enabled !== true) return "Os ajustes fiscais não estão ligados nesta empresa.";
	if (options.CanManageAdjustments !== true) return "Você não tem permissão para ajustes fiscais.";
	return null;
}

/**
 * Value help "Contrato" das telas de ajuste fiscal (lista avulsa e diálogo). O ajuste vem depois da entrega, quando o
 * contrato muitas vezes já está encerrado: aprovado OU encerrado, pelo $filter estático (o fragmento compartilhado só
 * declara aprovado, e as outras telas seguem assim). O filtro de cliente vai SEMPRE: o diálogo é reaproveitado por
 * (view, fragmento) e lista vazia não substitui o filtro da abertura anterior, então sem cliente vai um que casa tudo.
 */
export function adjustmentContractValueHelp(cardCode: string): { filters: Filter[]; staticFilter: string } {
	const customer = text(cardCode);
	return {
		filters: [customer
			? new Filter("CardCode", FilterOperator.EQ, customer)
			: new Filter("CardCode", FilterOperator.NE, "")],
		staticFilter: "Status eq 'Approved' or Status eq 'Finished'",
	};
}

/**
 * Quantidade pré-preenchida pelo seed (que vem SEMPRE em kg, ex.: o saldo da carga) contra a unidade da linha citada.
 * Linha em KG: o kg é a quantidade. Outra unidade: um número em kg num campo de SC enganaria, então o campo fica vazio e
 * a nota diz o saldo em kg. Valor que o usuário digitou nunca é apagado; vazio ou igual ao seed = intocado. Linha ainda
 * desconhecida (unidade vazia) ou sem seed: nada muda.
 */
export function seededQuantity(
	seedKg: number, seedText: string, unit: string, currentText: string,
): { quantityText: string; note: string } {
	const current = currentText ?? "";
	const untouched = current.trim() === "" || current === seedText;
	const code = text(unit).toUpperCase();
	if (!(seedKg > 0) || !seedText || !untouched || !code) return { quantityText: current, note: "" };
	if (code === "KG") return { quantityText: seedText, note: "" };
	const kg = seedKg.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
	return { quantityText: "", note: `Saldo da carga: ${kg} kg. Informe a quantidade em ${text(unit)} da NF.` };
}
