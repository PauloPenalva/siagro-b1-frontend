import { roundAmount, roundQuantity } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import {
	FiscalCoverageDelivery, FiscalCoverageOptions, formatBrl, formatKg, parseBrNumber,
} from "siagrob1/helpers/FiscalCoverageHelpers";

/**
 * Ajuste contábil de entrega definitiva (GAC-1226 parte B): zera, só na contabilidade, a divergência de uma entrega já
 * conferida. O corpo leva o saldo do par com o SEU sinal (para zerar −500 kg / −R$ 450,00 vão −500 e −450).
 */

const QUANTITY_TOLERANCE = 0.001;
const AMOUNT_TOLERANCE = 0.005;

/** Botão "Ajustar contabilmente": entrega definitiva com saldo (kg ou R$), ajustes ligados e permissão. */
export function canAdjustAccounting(delivery: FiscalCoverageDelivery, options: FiscalCoverageOptions): boolean {
	if (!delivery || delivery.Assessment !== "Final") return false;
	if (options?.AdjustmentsEnabled !== true || options.CanManageAdjustments !== true) return false;

	const quantity = delivery.BalanceQuantity;
	const amount = delivery.BalanceAmount;
	return (typeof quantity === "number" && Math.abs(quantity) >= QUANTITY_TOLERANCE)
		|| (typeof amount === "number" && Math.abs(amount) >= AMOUNT_TOLERANCE);
}

/** Proposta do diálogo: o saldo do par, com o sinal, em texto pt-BR; zero ou desconhecido não propõe nada. */
export function accountingAdjustmentSeed(delivery: FiscalCoverageDelivery): { Quantity: string; Amount: string } {
	const quantity = delivery?.BalanceQuantity;
	const amount = delivery?.BalanceAmount;
	const rounded = typeof quantity === "number" ? roundQuantity(quantity) : 0;
	const money = typeof amount === "number" ? roundAmount(amount) : 0;
	return {
		Quantity: rounded !== 0 ? formatKg(rounded) : "",
		Amount: money !== 0
			? money.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
			: "",
	};
}

/** Estado do diálogo. Quantity e Amount são o texto digitado em pt-BR (com "-" ASCII). */
export interface AccountingAdjustmentState {
	DeliveryItemKey: string;
	SalesContractKey: string;
	Quantity: string;
	Amount: string;
	Reason: string;
	AccountingReference: string;
}

function trimmed(value: string): string {
	return typeof value === "string" ? value.trim() : "";
}

/**
 * Recusa em pt-BR antes de enviar; "" = pode enviar. O servidor confere que a entrega é definitiva e o par existe, mas,
 * por desenho, NÃO confere o sinal nem o tamanho contra o saldo: quem avisa é `accountingAdjustmentWarnings`, e o
 * diálogo pede confirmação.
 */
export function validateAccountingAdjustment(state: AccountingAdjustmentState): string {
	if (!trimmed(state.Reason)) return "Informe o motivo do ajuste contábil.";
	if (!trimmed(state.AccountingReference)) return "Informe a referência do lançamento contábil.";

	const quantity = parseBrNumber(state.Quantity);
	const amount = parseBrNumber(state.Amount);
	if (Number.isNaN(quantity)) return "Quantidade inválida.";
	if (Number.isNaN(amount)) return "Valor inválido.";
	if (roundQuantity(quantity ?? 0) === 0 && roundAmount(amount ?? 0) === 0) return "Informe kg ou valor do ajuste contábil.";
	return "";
}

/** Saldo do par escolhido (kg e R$ com sinal); null = desconhecido. */
export type AccountingAdjustmentBalance = { BalanceQuantity: number; BalanceAmount: number };

/** Aviso de uma grandeza: sinal oposto ao do saldo, ou módulo acima do módulo do saldo além da tolerância; "" sem aviso. */
function balanceWarning(
	text: string, balance: number, round: (value: number) => number, tolerance: number, format: (value: number) => string,
	label: string,
): string {
	const parsed = parseBrNumber(text);
	if (parsed === null || parsed === undefined || Number.isNaN(parsed)) return "";
	if (balance === null || balance === undefined || !Number.isFinite(Number(balance))) return "";
	const value = round(parsed);
	if (value === 0) return "";
	const saldo = round(Number(balance));
	if ((saldo >= tolerance && value < 0) || (saldo <= -tolerance && value > 0)) {
		return `${label}: ${format(value)} tem o sinal oposto ao do saldo (${format(saldo)}).`;
	}
	if (round(Math.abs(value) - Math.abs(saldo)) >= tolerance) {
		return `${label}: ${format(value)} passa do saldo de ${format(saldo)}.`;
	}
	return "";
}

/**
 * Avisos antes de gravar (revisão final da parte B, F-2): o servidor não confere sinal nem tamanho do ajuste contra o
 * saldo do par, então o diálogo pede confirmação quando kg ou R$ têm o sinal oposto ao do saldo, ou passam do módulo do
 * saldo (tolerâncias 0,001 kg e 0,005 R$). Vazio, zero, ilegível (a validação recusa) ou saldo desconhecido: sem aviso.
 */
export function accountingAdjustmentWarnings(state: AccountingAdjustmentState, balance: AccountingAdjustmentBalance): string[] {
	return [
		balanceWarning(state?.Quantity, balance?.BalanceQuantity, roundQuantity, QUANTITY_TOLERANCE, v => `${formatKg(v)} kg`, "kg"),
		balanceWarning(state?.Amount, balance?.BalanceAmount, roundAmount, AMOUNT_TOLERANCE, formatBrl, "R$"),
	].filter(Boolean);
}

/** Corpo de FiscalAccountingAdjustmentsCreate: kg e R$ números (Edm.Double) com o sinal digitado; vazio vai 0. */
export function accountingAdjustmentBody(state: AccountingAdjustmentState): Record<string, unknown> {
	return {
		DeliveryItemKey: state.DeliveryItemKey,
		SalesContractKey: state.SalesContractKey,
		Quantity: roundQuantity(parseBrNumber(state.Quantity) ?? 0),
		Amount: roundAmount(parseBrNumber(state.Amount) ?? 0),
		Reason: trimmed(state.Reason),
		AccountingReference: trimmed(state.AccountingReference),
	};
}
