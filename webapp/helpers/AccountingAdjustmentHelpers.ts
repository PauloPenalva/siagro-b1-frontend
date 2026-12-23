import { roundAmount, roundQuantity } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import {
	FiscalCoverageDelivery, FiscalCoverageOptions, formatKg, parseBrNumber,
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

/** Recusa em pt-BR antes de enviar; "" = pode enviar. O servidor confere o resto (definitiva, sinal, teto). */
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
