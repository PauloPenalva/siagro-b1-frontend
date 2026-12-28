import ServerRoutes from "siagrob1/model/ServerRoutes";
import { FiscalCoverageOptions, formatBrl, formatKg, reader, toList, toNumber, toText } from "siagrob1/helpers/FiscalCoverageHelpers";
import { odataProp, sendJson } from "siagrob1/helpers/FetchHelpers";
import formatter from "siagrob1/model/formatter";

/**
 * Entrega futura na compra (GAC-1226 parte B): o papel do documento de entrada (NF mãe ou remessa), a NF mãe da remessa
 * e a utilização padrão de cada papel. As recusas são do servidor; aqui ficam só o que a tela mostra e sugere.
 * No detalhe, o saldo da NF mãe (calculado no servidor) e quais ações do fiscal aparecem.
 */

/** Nome do enum `PurchaseFutureDeliveryRole` do servidor. */
export type FutureDeliveryRole = "None" | "Mother" | "Remittance";

/** NF mãe que a tela conhece: a chave e o número. O texto só vale para a própria chave (`futureDeliveryMotherText`). */
export type FutureDeliveryMother = { key: string; text: string };

export type LineUsage = { code: number; name: string };

/** Utilização padrão de cada papel; nula quando não configurada ou sem o nome. */
export type DefaultUsages = Record<FutureDeliveryRole, LineUsage>;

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

/** As utilizações padrão da configuração vigente. A que já está em `known`, com o mesmo código, não é lida de novo. */
export async function requestDefaultUsages(options: FiscalCoverageOptions, known: DefaultUsages): Promise<DefaultUsages> {
	const read = async (role: FutureDeliveryRole): Promise<LineUsage> => {
		const code = defaultUsageCode(role, options, true);
		return code && known?.[role]?.code === code ? known[role] : requestDefaultUsage(role, options, true);
	};
	const [mother, remittance] = await Promise.all([read("Mother"), read("Remittance")]);
	return { None: null, Mother: mother, Remittance: remittance };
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

/* ------------------------------------------------------------------ */
/* Saldo da NF mãe (detalhe do documento e contrato de compra)          */
/* ------------------------------------------------------------------ */

type FutureDeliveryAmounts = {
	InvoicedKg: number; InvoicedAmount: number; RemittedKg: number; RemittedAmount: number; BalanceKg: number; BalanceAmount: number;
};

/** Linha da NF mãe. */
export type FutureDeliveryLine = FutureDeliveryAmounts & { ItemCode: string };

/** Remessa da mãe, em qualquer situação; só a Confirmada entra no remetido. */
export type FutureDeliveryRemittance = { Key: string; Number: string; IssueDate: string; Status: string; Kg: number; Amount: number };

/** Espelho do `PurchaseFutureDeliveryBalance` do servidor. */
export type FutureDeliveryBalance = {
	MotherKey: string;
	MotherNumber: string;
	/** Nome do enum `PurchaseFutureDeliverySituation`. */
	Situation: string;
	ClosedManually: boolean;
	ClosedAt: string;
	ClosedBy: string;
	ClosedReason: string;
	Lines: FutureDeliveryLine[];
	Remittances: FutureDeliveryRemittance[];
};

const LINE_FIELDS = ["InvoicedKg", "InvoicedAmount", "RemittedKg", "RemittedAmount", "BalanceKg", "BalanceAmount"] as const;

function normalizeLine(raw: unknown): FutureDeliveryLine {
	const pick = reader(raw);
	const amounts = Object.fromEntries(LINE_FIELDS.map(name => [name, toNumber(pick(name))])) as FutureDeliveryAmounts;
	return { ItemCode: toText(pick("ItemCode")), ...amounts };
}

function normalizeRemittance(raw: unknown): FutureDeliveryRemittance {
	const pick = reader(raw);
	return {
		Key: toText(pick("Key")), Number: toText(pick("Number")), IssueDate: toText(pick("IssueDate")),
		Status: toText(pick("Status")), Kg: toNumber(pick("Kg")), Amount: toNumber(pick("Amount")),
	};
}

/** Saldo da NF mãe num DTO da cobertura; `null` quando o documento não tem entrega futura. */
export function normalizeFutureDeliveryBalance(raw: unknown): FutureDeliveryBalance {
	const pick = reader(raw);
	const motherKey = toText(pick("MotherKey"));
	if (!motherKey) {
		return null;
	}
	return {
		MotherKey: motherKey,
		MotherNumber: toText(pick("MotherNumber")),
		Situation: toText(pick("Situation")),
		ClosedManually: pick("ClosedManually") === true,
		ClosedAt: toText(pick("ClosedAt")),
		ClosedBy: toText(pick("ClosedBy")),
		ClosedReason: toText(pick("ClosedReason")),
		Lines: toList(pick("Lines"), normalizeLine),
		Remittances: toList(pick("Remittances"), normalizeRemittance),
	};
}

const SITUATIONS: Record<string, { text: string; state: string }> = {
	NoRemittance: { text: "Sem remessa", state: "None" },
	InProgress: { text: "Em andamento", state: "Information" },
	Complete: { text: "Concluída", state: "Success" },
	PendingComplement: { text: "Pendente de complemento", state: "Error" },
	PendingReturn: { text: "Pendente de devolução", state: "Warning" },
};

export function futureDeliverySituationText(situation: string): string {
	return SITUATIONS[situation]?.text ?? situation ?? "";
}

export function futureDeliverySituationState(situation: string): string {
	return SITUATIONS[situation]?.state ?? "None";
}

/** Folga do servidor (`KgTolerance` e `AmountTolerance`): diferença até ela ainda conta como fechada. */
const KG_TOLERANCE = 0.001;
const AMOUNT_TOLERANCE = 0.01;

/** Linha remetida a maior: a que deixa a NF mãe pendente de complemento. */
function isOverRemitted(line: FutureDeliveryLine): boolean {
	return line.BalanceKg < -KG_TOLERANCE || line.BalanceAmount < -AMOUNT_TOLERANCE;
}

export type FutureDeliveryLineView = FutureDeliveryLine & { ItemName: string; OverRemitted: boolean; State: string };

/** NF mãe como as telas mostram: os totais das linhas dela e os textos prontos. */
export type FutureDeliveryView = FutureDeliveryAmounts & {
	MotherKey: string;
	MotherNumberText: string;
	MotherText: string;
	SituationText: string;
	SituationState: string;
	ClosedManually: boolean;
	ClosedText: string;
	BalanceText: string;
	Board: { Label: string; Quantity: number; Amount: number }[];
	Lines: FutureDeliveryLineView[];
	/** Mais de uma linha: os totais podem compensar a sobra de uma com a falta de outra, e a situação segue a pior. */
	ShowLines: boolean;
	Remittances: (FutureDeliveryRemittance & { NumberText: string })[];
};

const NO_NUMBER = "(sem número)";

const round = (value: number, places: number): number => Number(value.toFixed(places));

/**
 * A situação vem SEMPRE do servidor: sem fator de kg na unidade ele devolve saldo de 0 kg, que aqui não pode parecer
 * concluída. `items`: produtos que a tela já conhece, para o nome ao lado do código.
 */
export function futureDeliveryView(
	balance: FutureDeliveryBalance, items: { ItemCode: string; ItemName: string }[] = []): FutureDeliveryView {
	if (!balance) {
		return null;
	}
	const totals = Object.fromEntries(LINE_FIELDS.map(name =>
		[name, round(balance.Lines.reduce((sum, line) => sum + line[name], 0), name.endsWith("Kg") ? 3 : 2)])) as FutureDeliveryAmounts;
	const closed = [balance.ClosedBy && `por ${balance.ClosedBy}`, balance.ClosedAt && `em ${formatter.formatDateTime(balance.ClosedAt)}`]
		.filter(Boolean).join(" ");
	return {
		...totals,
		MotherKey: balance.MotherKey,
		MotherNumberText: balance.MotherNumber || NO_NUMBER,
		MotherText: `NF mãe nº ${balance.MotherNumber || NO_NUMBER}`,
		SituationText: futureDeliverySituationText(balance.Situation),
		SituationState: futureDeliverySituationState(balance.Situation),
		ClosedManually: balance.ClosedManually,
		ClosedText: balance.ClosedManually ? `Remessas encerradas ${closed}. Motivo: ${balance.ClosedReason}` : "",
		BalanceText: `${formatKg(totals.BalanceKg)} kg e ${formatBrl(totals.BalanceAmount)}`,
		Board: [
			{ Label: "Faturado", Quantity: totals.InvoicedKg, Amount: totals.InvoicedAmount },
			{ Label: "Remetido", Quantity: totals.RemittedKg, Amount: totals.RemittedAmount },
			{ Label: "A remeter", Quantity: totals.BalanceKg, Amount: totals.BalanceAmount },
		],
		Lines: balance.Lines.map(line => {
			const over = isOverRemitted(line);
			return {
				...line, ItemName: items.find(i => i.ItemCode === line.ItemCode)?.ItemName ?? "",
				OverRemitted: over, State: over ? futureDeliverySituationState("PendingComplement") : "None",
			};
		}),
		ShowLines: balance.Lines.length > 1,
		Remittances: balance.Remittances.map(r => ({ ...r, NumberText: r.Number || NO_NUMBER })),
	};
}

/* ------------------------------------------------------------------ */
/* Ações do fiscal no detalhe (formatters posicionais)                  */
/* ------------------------------------------------------------------ */

// Escondem só o que nunca pode dar certo; o resto o servidor recusa com a mensagem. `enabled` e `canManage` são os da cobertura.

/** "Marcar como NF mãe": NF-e do tipo Normal, confirmada e sem papel. */
export function canMarkAsMother(enabled: unknown, canManage: unknown, role: unknown, status: unknown, invoiceType: unknown,
	taxDocumentKind: unknown): boolean {
	return enabled === true && canManage === true && role === "None" && status === "Confirmed" && invoiceType === "Normal"
		&& taxDocumentKind === "Nfe";
}

/** "Encerrar remessas": mãe confirmada com o saldo já lido e não encerrada. O saldo na tela da remessa é o da mãe dela. */
export function canCloseRemittances(enabled: unknown, canManage: unknown, role: unknown, status: unknown,
	balance: { ClosedManually: boolean }): boolean {
	return enabled === true && canManage === true && role === "Mother" && status === "Confirmed" && balance?.ClosedManually === false;
}

/** "Reabrir remessas": não exige confirmada; a mãe encerrada que voltou a Pendente só se edita depois de reaberta. */
export function canReopenRemittances(enabled: unknown, canManage: unknown, role: unknown, balance: { ClosedManually: boolean }): boolean {
	return enabled === true && canManage === true && role === "Mother" && balance?.ClosedManually === true;
}

/** "Informar NF mãe": a remessa adotada do SAP confirma sem ela; a comum a informa na edição. */
export function canInformMother(enabled: unknown, canManage: unknown, role: unknown, status: unknown, sapAdopted: unknown,
	originKey: unknown): boolean {
	return enabled === true && canManage === true && role === "Remittance" && status === "Confirmed" && sapAdopted === true && !originKey;
}

/** Bloco "Entrega futura": documento com papel, ou sem papel quando dá para marcar. */
export function isFutureDeliveryBlockVisible(enabled: unknown, canManage: unknown, role: unknown, status: unknown, invoiceType: unknown,
	taxDocumentKind: unknown): boolean {
	return enabled === true
		&& (toRole(role) !== "None" || canMarkAsMother(enabled, canManage, role, status, invoiceType, taxDocumentKind));
}
