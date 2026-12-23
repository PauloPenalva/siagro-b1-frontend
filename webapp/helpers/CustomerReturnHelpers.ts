import { formatBrl, formatKg, parseBrNumber } from "siagrob1/helpers/FiscalCoverageHelpers";
import { localDateText, roundAmount, roundQuantity } from "siagrob1/helpers/FiscalAdjustmentHelpers";

/**
 * Devolução do cliente (GAC-1226 parte B): a NF que o cliente emitiu é registrada como devolução fiscal e rateada por
 * entrega COM SINAL (negativo reduz o Fiscal). As contas definitivas são do servidor; aqui se confere o óbvio antes de
 * enviar e se monta o corpo da ação FiscalAdjustmentsRegisterCustomerReturn.
 */

/** Linha do rateio. Quantity e Amount são o texto digitado em pt-BR (com "-" ASCII); o saldo da entrega vem com sinal. */
export interface SignedAllocationRow {
	DeliveryItemKey: string;
	SalesContractKey: string;
	Label: string;
	/** Saldo da entrega (Real − Fiscal: positivo = falta de NF, negativo = sobra); null = desconhecido. */
	SignedBalanceQuantity: number;
	SignedBalanceAmount: number;
	Quantity: string;
	Amount: string;
}

type Pair = { quantity: number; amount: number };

const MINUS = "\u2212";

/** Texto → número em 3 (kg) ou 2 casas (R$); vazio ou ilegível → 0 (a validação separa o ilegível). */
function typedQuantity(text: string): number {
	const n = parseBrNumber(text);
	return n === null || Number.isNaN(n) ? 0 : roundQuantity(n);
}

function typedAmount(text: string): number {
	const n = parseBrNumber(text);
	return n === null || Number.isNaN(n) ? 0 : roundAmount(n);
}

/** Primeira linha com kg ou R$ ilegível, em frase pt-BR; "" se todas leem. */
function unreadableMessage(rows: SignedAllocationRow[]): string {
	for (const r of rows ?? []) {
		if (Number.isNaN(parseBrNumber(r.Quantity))) return `Quantidade inválida no rateio (${r.Label}).`;
		if (Number.isNaN(parseBrNumber(r.Amount))) return `Valor inválido no rateio (${r.Label}).`;
	}
	return "";
}

/** Soma COM SINAL do rateio: kg com 3 casas e R$ com 2, meio para o par em cada linha, como o servidor. */
export function signedAllocationTotals(rows: SignedAllocationRow[]): Pair {
	let quantity = 0;
	let amount = 0;
	for (const r of rows ?? []) {
		quantity += typedQuantity(r.Quantity);
		amount += typedAmount(r.Amount);
	}
	return { quantity: roundQuantity(quantity), amount: roundAmount(amount) };
}

/**
 * O que ainda cabe ratear na linha da NF do cliente, em módulo, kg e R$ cada um: max(0, linha + soma com sinal), onde a
 * soma com sinal é o já vinculado (`linked`, com sinal) mais as linhas novas. Regra do servidor: chegar a −linha custa
 * linha + soma, e não "linha − |soma|" (vinculado +5.000 numa linha de 10.000 deixa 15.000).
 */
export function customerReturnRemaining(line: Pair, linked: Pair, rows: SignedAllocationRow[]): Pair {
	const added = signedAllocationTotals(rows);
	return {
		quantity: Math.max(0, roundQuantity(line.quantity + linked.quantity + added.quantity)),
		amount: Math.max(0, roundAmount(line.amount + linked.amount + added.amount)),
	};
}

/**
 * Recusa em pt-BR antes de enviar; "" = pode enviar. A soma com sinal (já vinculado + linhas novas) tem de ficar entre
 * −linha e zero, em kg e em R$, nos dois limites inclusive; um grama ou um centavo fora recusa.
 */
export function validateCustomerReturnAllocation(line: Pair, linked: Pair, rows: SignedAllocationRow[]): string {
	const unreadable = unreadableMessage(rows);
	if (unreadable) return unreadable;

	const added = signedAllocationTotals(rows);
	const quantity = roundQuantity(linked.quantity + added.quantity);
	const amount = roundAmount(linked.amount + added.amount);
	const lineQuantity = roundQuantity(line.quantity);
	const lineAmount = roundAmount(line.amount);
	if (quantity > 0 || quantity < -lineQuantity || amount > 0 || amount < -lineAmount) {
		return `O rateio passa da NF do cliente: a soma precisa ficar entre ${MINUS}${formatKg(lineQuantity)} kg e zero e entre `
			+ `${MINUS}${formatBrl(lineAmount)} e zero.`;
	}
	return "";
}

/**
 * Coleções paralelas (mesmo tamanho e ordem) do rateio, números (Edm.Double) COM o sinal digitado. Linha com kg e R$
 * zerados fica de fora. Número ilegível lança (a validação roda antes).
 */
export function signedAllocationPayload(rows: SignedAllocationRow[]): {
	DeliveryItemKeys: string[]; SalesContractKeys: string[]; Quantities: number[]; Amounts: number[];
} {
	const unreadable = unreadableMessage(rows);
	if (unreadable) throw new Error(unreadable);

	const payload = { DeliveryItemKeys: [] as string[], SalesContractKeys: [] as string[], Quantities: [] as number[], Amounts: [] as number[] };
	for (const r of rows ?? []) {
		const quantity = typedQuantity(r.Quantity);
		const amount = typedAmount(r.Amount);
		if (quantity === 0 && amount === 0) continue;
		payload.DeliveryItemKeys.push(r.DeliveryItemKey);
		payload.SalesContractKeys.push(r.SalesContractKey);
		payload.Quantities.push(quantity);
		payload.Amounts.push(amount);
	}
	return payload;
}

/** O saldo (Real − Fiscal) depois do rateio troca de sinal? Rateio negativo reduz o Fiscal, então o saldo sobe. */
function flips(balance: number, allocation: number, round: (v: number) => number): boolean {
	if (typeof balance !== "number" || balance === 0 || allocation === 0) return false;
	const after = round(balance - allocation);
	return after !== 0 && Math.sign(after) !== Math.sign(balance);
}

/** Aviso (não bloqueia): "O saldo da entrega {Label} vai inverter." por linha cujo saldo troca de sinal; "" sem nenhuma. */
export function invertingDeliveries(rows: SignedAllocationRow[]): string {
	return (rows ?? [])
		.filter(r => flips(r.SignedBalanceQuantity, typedQuantity(r.Quantity), roundQuantity)
			|| flips(r.SignedBalanceAmount, typedAmount(r.Amount), roundAmount))
		.map(r => `O saldo da entrega ${r.Label} vai inverter.`)
		.join(" ");
}

/** Formulário de registro da NF do cliente (modelo da tela). Números chegam como o texto digitado em pt-BR. */
export interface CustomerReturnFormState {
	CardCode: string;
	BranchCode: string;
	AccessKey: string;
	Number: string;
	Series: string;
	/** yyyy-MM-dd. */
	IssueDate: string;
	/** NF de venda citada e a linha dela (opcionais). */
	OriginInvoiceKey: string;
	OriginItemKey: string;
	ItemCode: string;
	/** Inteiro em texto. */
	UsageCode: string;
	/** kg e R$ da NF do cliente: a linha contra a qual o rateio é conferido. */
	Quantity: string;
	Amount: string;
	TaxPayerComments: string;
	Rows: SignedAllocationRow[];
}

function trimmed(value: unknown): string {
	return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

/** Chave de acesso só com dígitos: espaços colados da DANFE saem. */
function accessKeyDigits(value: string): string {
	return trimmed(value).replace(/\s+/g, "");
}

function parsedPositive(text: string): number {
	const n = parseBrNumber(text);
	return n !== null && Number.isFinite(n) && n > 0 ? n : 0;
}

/** Recusa em pt-BR antes de enviar; "" = pode enviar. */
export function validateCustomerReturnForm(state: CustomerReturnFormState): string {
	if (!/^\d{44}$/.test(accessKeyDigits(state.AccessKey))) return "A chave de acesso deve ter 44 dígitos.";
	if (!trimmed(state.Number) || !trimmed(state.Series) || !trimmed(state.IssueDate)) {
		return "Informe número, série e data da nota do cliente.";
	}
	if (!trimmed(state.ItemCode) || !/^-?\d+$/.test(trimmed(state.UsageCode))) return "Informe o produto e a utilização.";

	const quantity = parsedPositive(state.Quantity);
	const amount = parsedPositive(state.Amount);
	if (!(quantity > 0) || !(amount > 0)) return "Informe a quantidade e o valor da nota do cliente.";

	return validateCustomerReturnAllocation(
		{ quantity: roundQuantity(quantity), amount: roundAmount(amount) }, { quantity: 0, amount: 0 }, state.Rows);
}

/**
 * Corpo de FiscalAdjustmentsRegisterCustomerReturn: nomes exatos do servidor; kg e R$ números (Edm.Double) com o sinal
 * do rateio; `IssueDate` yyyy-MM-dd; `UsageCode` inteiro; Guids e textos opcionais só vão preenchidos; sem linhas de
 * rateio as quatro coleções não vão.
 */
export function customerReturnCreateBody(state: CustomerReturnFormState): Record<string, unknown> {
	const body: Record<string, unknown> = {
		CardCode: trimmed(state.CardCode),
		BranchCode: trimmed(state.BranchCode),
		AccessKey: accessKeyDigits(state.AccessKey),
		Number: trimmed(state.Number),
		Series: trimmed(state.Series),
		IssueDate: localDateText(state.IssueDate),
	};
	if (trimmed(state.OriginInvoiceKey)) body.OriginInvoiceKey = trimmed(state.OriginInvoiceKey);
	if (trimmed(state.OriginItemKey)) body.OriginItemKey = trimmed(state.OriginItemKey);
	if (trimmed(state.ItemCode)) body.ItemCode = trimmed(state.ItemCode);
	if (/^-?\d+$/.test(trimmed(state.UsageCode))) body.UsageCode = Number(trimmed(state.UsageCode));
	body.Quantity = roundQuantity(parsedPositive(state.Quantity));
	body.Amount = roundAmount(parsedPositive(state.Amount));
	if (trimmed(state.TaxPayerComments)) body.TaxPayerComments = trimmed(state.TaxPayerComments);

	const allocation = signedAllocationPayload(state.Rows ?? []);
	if (allocation.DeliveryItemKeys.length > 0) Object.assign(body, allocation);
	return body;
}
