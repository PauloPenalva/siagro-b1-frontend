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

function round(value: number, decimals: number): number {
	const factor = 10 ** decimals;
	return Math.round((value + Number.EPSILON * Math.sign(value)) * factor) / factor;
}

/** Texto digitado → número; vazio ou ilegível → 0 (a validação separa o ilegível). */
function typed(text: string): number {
	const n = parseBrNumber(text);
	return n === null || Number.isNaN(n) ? 0 : n;
}

function isUnreadable(text: string): boolean {
	return Number.isNaN(parseBrNumber(text));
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

/** Entregas com saldo do sinal do tipo viram linhas do rateio, com o saldo em módulo como valor proposto. */
export function proposeAllocations(deliveries: FiscalCoverageDelivery[], type: AdjustmentType): AdjustmentAllocationRow[] {
	const wanted = type === "Complement" ? 1 : -1;
	return (deliveries ?? [])
		.filter(d => balanceSign(d.BalanceQuantity, d.BalanceAmount) === wanted)
		.map(d => {
			// Só a parte do saldo que tem o sinal do tipo: a outra (se vier com sinal oposto) não se propõe.
			const quantity = typeof d.BalanceQuantity === "number" ? Math.max(0, wanted * d.BalanceQuantity) : 0;
			const amount = typeof d.BalanceAmount === "number" ? Math.max(0, wanted * d.BalanceAmount) : 0;
			return {
				DeliveryItemKey: d.DeliveryItemKey,
				SalesContractKey: d.SalesContractKey,
				Label: [d.InvoiceNumber && `NF ${d.InvoiceNumber}`, d.ContractCode].filter(Boolean).join(" / ") || d.DeliveryItemKey,
				BalanceQuantity: typeof d.BalanceQuantity === "number" ? Math.abs(d.BalanceQuantity) : null,
				BalanceAmount: typeof d.BalanceAmount === "number" ? Math.abs(d.BalanceAmount) : null,
				Quantity: quantity > 0 ? formatKg(quantity) : "",
				Amount: amount > 0 ? formatAmount(amount) : "",
			};
		});
}

/** Soma do rateio: kg com 3 casas, R$ com 2 (sem o ruído do ponto flutuante). */
export function allocationTotals(rows: AdjustmentAllocationRow[]): { quantity: number; amount: number } {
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
	for (const r of rows) {
		if (isUnreadable(r.Quantity)) return `Quantidade inválida no rateio (${r.Label}).`;
		if (isUnreadable(r.Amount)) return `Valor inválido no rateio (${r.Label}).`;
	}
	if (input.valueOnly && rows.some(r => typed(r.Quantity) > 0)) {
		return "Documento só de valor não ratea em kg.";
	}

	const totals = allocationTotals(rows);
	if (typeof input.documentQuantity === "number" && totals.quantity > round(input.documentQuantity, 3) + QUANTITY_TOLERANCE + 1e-9) {
		return `O rateio em kg passa do total do documento (${formatKg(input.documentQuantity)}).`;
	}
	if (typeof input.documentAmount === "number" && round(totals.amount, 2) > round(input.documentAmount, 2) + 1e-9) {
		return `O rateio em R$ passa do total do documento (${formatAmount(input.documentAmount)}).`;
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
