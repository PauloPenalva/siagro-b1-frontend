import ServerRoutes from "siagrob1/model/ServerRoutes";
import { FiscalCoverageOptions } from "siagrob1/helpers/FiscalCoverageHelpers";
import { odataProp, sendJson } from "siagrob1/helpers/FetchHelpers";

/**
 * Entrega futura na compra (GAC-1226 parte B): o papel do documento de entrada (NF mãe ou remessa), a NF mãe da remessa
 * e a utilização padrão de cada papel. As recusas são do servidor; aqui ficam só o que a tela mostra e sugere.
 */

/** Nome do enum `PurchaseFutureDeliveryRole` do servidor. */
export type FutureDeliveryRole = "None" | "Mother" | "Remittance";

/** NF mãe que a tela conhece: a chave e o número. O texto só vale para a própria chave (`futureDeliveryMotherText`). */
export type FutureDeliveryMother = { key: string; text: string };

export type LineUsage = { code: number; name: string };

const ROLE_LABELS: Record<FutureDeliveryRole, string> = { None: "Não", Mother: "NF mãe", Remittance: "Remessa" };

function toRole(value: unknown): FutureDeliveryRole {
	return value === "Mother" || value === "Remittance" ? value : "None";
}

export function futureDeliveryRoleText(role: unknown): string {
	return ROLE_LABELS[toRole(role)];
}

/**
 * Campo "Entrega futura" (formatter posicional): cobertura de compra ligada e NF-e do tipo Normal. O documento que já tem
 * papel mostra o campo mesmo fora disso, para dar como voltar a "Não" depois de trocar o tipo.
 */
export function isFutureDeliveryVisible(enabled: unknown, invoiceType: unknown, taxDocumentKind: unknown, role: unknown): boolean {
	return enabled === true && ((invoiceType === "Normal" && taxDocumentKind === "Nfe") || toRole(role) !== "None");
}

/** Campo "NF mãe": só na remessa. */
export function isFutureDeliveryMotherVisible(enabled: unknown, role: unknown): boolean {
	return enabled === true && toRole(role) === "Remittance";
}

/** Número da NF mãe do documento. O modelo `ui` é do componente: texto guardado para outra chave não aparece. */
export function futureDeliveryMotherText(originKey: string, mother: FutureDeliveryMother): string {
	return originKey && mother?.key === originKey ? mother.text ?? "" : "";
}

/**
 * Utilização padrão do papel (Integração SAP); null sem papel, sem configuração, com a cobertura de compra desligada ou com a
 * coluna "Natureza" escondida: o operador não veria o que foi preenchido.
 */
export function defaultUsageCode(role: unknown, options: FiscalCoverageOptions, usageColumnVisible: boolean): number {
	if (options?.PurchaseEnabled !== true || !usageColumnVisible) {
		return null;
	}
	const byRole: Record<FutureDeliveryRole, number> = {
		None: null, Mother: options.FutureDeliveryMotherUsageCode, Remittance: options.FutureDeliveryRemittanceUsageCode,
	};
	return byRole[toRole(role)] || null;
}

/** Só a linha SEM utilização recebe a padrão; a que já tem (escolhida ou sugerida antes) nunca é trocada. */
export function needsDefaultUsage(usageCode: unknown): boolean {
	return !usageCode;
}

export function withDefaultUsage<T extends { UsageCode: number; UsageName: string }>(rows: T[], usage: LineUsage): T[] {
	return usage
		? rows.map(row => needsDefaultUsage(row.UsageCode) ? { ...row, UsageCode: usage.code, UsageName: usage.name } : row)
		: rows;
}

/** Nome da utilização; "" quando a leitura falha. */
export async function requestUsageName(code: number): Promise<string> {
	const result = await sendJson("GET", `${ServerRoutes.usages}(${code})?$select=Name`);
	return result.ok ? odataProp<string>(result.data, "Name") ?? "" : "";
}

/** Utilização padrão do papel já com o nome que a linha mostra. Sem o nome não preenche: o código ficaria invisível na grade. */
export async function requestDefaultUsage(
	role: unknown, options: FiscalCoverageOptions, usageColumnVisible: boolean): Promise<LineUsage> {
	const code = defaultUsageCode(role, options, usageColumnVisible);
	const name = code ? await requestUsageName(code) : "";
	return name ? { code, name } : null;
}

/** "47 - Compra futura" (Integração SAP); sem o nome, só o código; vazio sem código. */
export function usageDisplayText(code: number, name: string): string {
	if (!code) {
		return "";
	}
	return name ? `${code} - ${name}` : String(code);
}

/** Papel e NF mãe com que o rascunho nasce: os sugeridos pelo XML; nenhum na digitação ou com a cobertura desligada. */
export function draftFutureDelivery(
	draft: { FutureDeliveryRole?: string; FutureDeliveryMotherKey?: string; FutureDeliveryMotherNumber?: string }, enabled: boolean,
): { role: FutureDeliveryRole; mother: FutureDeliveryMother } {
	const role = enabled ? toRole(draft?.FutureDeliveryRole) : "None";
	const key = role === "Remittance" ? draft.FutureDeliveryMotherKey ?? null : null;
	return { role, mother: { key, text: key ? draft.FutureDeliveryMotherNumber ?? "" : "" } };
}
