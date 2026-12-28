import {
	CoverageBoardRow, CoverageLinkLimits, formatBrl, formatKg, linkStatusText, parseBrNumber, reader, toList, toNullableNumber, toNumber, toText,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import {
	FutureDeliveryBalance, FutureDeliveryView, futureDeliveryRoleText, futureDeliveryView, normalizeFutureDeliveryBalance,
} from "siagrob1/helpers/PurchaseFutureDeliveryHelpers";

/**
 * Cobertura fiscal da COMPRA (GAC-1226 A1): espelho dos DTOs do servidor (PurchaseCoverage*Dto), normalizadores e os
 * textos/validações das telas. Os textos ficam fixos aqui, como nos helpers da cobertura de venda. Kg e R$ de vínculo e
 * plano são sempre positivos; o sentido vem do tipo da NF. Real e saldo são calculados no servidor.
 */

/** Linha da NF e quanto dela já está coberto (vínculos vivos + planos). Sem fator de kg: `QuantityKg` nulo e disponível 0. */
export type PurchaseCoverageLine = {
	PurchaseInvoiceItemKey: string;
	ItemCode: string;
	ItemName: string;
	UnitOfMeasureCode: string;
	QuantityKg: number;
	Amount: number;
	LinkedQuantity: number;
	LinkedAmount: number;
	AvailableQuantity: number;
	AvailableAmount: number;
	PurchaseContractKey: string;
	ContractCode: string;
};

/** Vínculo de cobertura de compra. Situação e origem pelo nome do enum. */
export type PurchaseCoverageLink = {
	Key: string;
	PurchaseInvoiceItemKey: string;
	PurchaseInvoiceKey: string;
	InvoiceNumber: string;
	/** "número-série" da NF; sem número fiscal, o número interno. */
	TaxDocument: string;
	/** Nome do PurchaseInvoiceType (Normal, Return...). */
	InvoiceType: string;
	PurchaseContractKey: string;
	ContractCode: string;
	StorageTransactionKey: string;
	StorageTransactionCode: string;
	Quantity: number;
	Amount: number;
	/** Invoice | FutureDeliveryInvoice (NF mãe de entrega futura: fora das somas de coberto). */
	Kind: string;
	/** Pending | Active | Reversed */
	Status: string;
	/** System | Manual */
	Origin: string;
	CreatedAt: string;
	CreatedBy: string;
	ReversedAt: string;
	ReversedBy: string;
	ReversalReason: string;
	ReplacesLinkKey: string;
	/** Código do título firme gerado pelo vínculo; "" sem firme. */
	FirmDocumentCode: string;
};

/** Plano de cobertura (NF de produtor sem contra-nota). */
export type PurchaseCoveragePlan = {
	Key: string;
	PurchaseInvoiceItemKey: string;
	PurchaseContractKey: string;
	ContractCode: string;
	StorageTransactionKey: string;
	StorageTransactionCode: string;
	Quantity: number;
	Amount: number;
	CreatedAt: string;
	CreatedBy: string;
};

export type PurchaseCarrier = "Self" | "CounterNote" | "Plan" | "None";

/** Cobertura de um Documento de Entrada. */
export type PurchaseCoverageInvoice = {
	Enabled: boolean;
	Carrier: PurchaseCarrier;
	/** Por que o documento não carrega cobertura (Carrier None com a chave ligada); "" sem recusa. */
	Refusal: string;
	CounterNoteKey: string;
	CounterNoteNumber: string;
	Lines: PurchaseCoverageLine[];
	Links: PurchaseCoverageLink[];
	Plans: PurchaseCoveragePlan[];
	/** Saldo da NF mãe: o do próprio documento, ou o da mãe da remessa; null sem entrega futura. */
	FutureDelivery: FutureDeliveryBalance;
};

/** Contrato que a linha pode cobrir. */
export type PurchaseCoverageContractOption = {
	PurchaseContractKey: string;
	Code: string;
	ItemCode: string;
	/** É o contrato informado na linha da NF. */
	IsLineContract: boolean;
};

/** Entrega (romaneio) num contrato de compra, em kg. */
export type PurchaseCoverageDelivery = {
	StorageTransactionKey: string;
	Code: string;
	/** ISO; "" sem data. */
	Date: string;
	TypeName: string;
	AllocatedQuantity: number;
	CoveredQuantity: number;
	PendingQuantity: number;
	BalanceQuantity: number;
	/** "número-série" das NFs que cobrem a entrega, separados por ", ". */
	InvoiceNumbers: string;
};

/** Visão do contrato de compra. R$ nulo = contrato sem preço em R$ (só kg). */
export type PurchaseContractCoverage = {
	PurchaseContractKey: string;
	ContractedQuantity: number;
	DeliveredQuantity: number;
	CoveredQuantity: number;
	PendingQuantity: number;
	BalanceQuantity: number;
	ContractOnlyQuantity: number;
	PricePerKg: number;
	DeliveredAmount: number;
	CoveredAmount: number;
	PendingAmount: number;
	BalanceAmount: number;
	Deliveries: PurchaseCoverageDelivery[];
	Links: PurchaseCoverageLink[];
	/** NFs mãe com vínculo vigente no contrato. */
	FutureDelivery: FutureDeliveryBalance[];
};

const MOTHER_LINK = "FutureDeliveryInvoice";
const KINDS = ["Invoice", MOTHER_LINK];
const CARRIERS: string[] = ["Self", "CounterNote", "Plan", "None"];
const STATUSES = ["Pending", "Active", "Reversed"];
const ORIGINS = ["System", "Manual"];

/** Texto anulável do servidor (Guid ou string): nulo/ausente vira "". */
function nullableText(value: unknown): string {
	return toText(value);
}

/** Nulo continua nulo (linha sem contrato). */
function nullableKeepText(value: unknown): string {
	return value === null || value === undefined ? null : toText(value);
}

function oneOf(value: unknown, allowed: string[], fallback: string): string {
	return typeof value === "string" && allowed.includes(value) ? value : fallback;
}

function normalizeLine(raw: unknown): PurchaseCoverageLine {
	const pick = reader(raw);
	return {
		PurchaseInvoiceItemKey: toText(pick("PurchaseInvoiceItemKey")),
		ItemCode: toText(pick("ItemCode")),
		ItemName: toText(pick("ItemName")),
		UnitOfMeasureCode: toText(pick("UnitOfMeasureCode")),
		QuantityKg: toNullableNumber(pick("QuantityKg")),
		Amount: toNumber(pick("Amount")),
		LinkedQuantity: toNumber(pick("LinkedQuantity")),
		LinkedAmount: toNumber(pick("LinkedAmount")),
		AvailableQuantity: toNumber(pick("AvailableQuantity")),
		AvailableAmount: toNumber(pick("AvailableAmount")),
		PurchaseContractKey: nullableKeepText(pick("PurchaseContractKey")),
		ContractCode: nullableKeepText(pick("ContractCode")),
	};
}

function normalizeLink(raw: unknown): PurchaseCoverageLink {
	const pick = reader(raw);
	return {
		Key: toText(pick("Key")),
		PurchaseInvoiceItemKey: toText(pick("PurchaseInvoiceItemKey")),
		PurchaseInvoiceKey: toText(pick("PurchaseInvoiceKey")),
		InvoiceNumber: toText(pick("InvoiceNumber")),
		TaxDocument: toText(pick("TaxDocument")),
		InvoiceType: toText(pick("InvoiceType")),
		PurchaseContractKey: toText(pick("PurchaseContractKey")),
		ContractCode: toText(pick("ContractCode")),
		StorageTransactionKey: nullableText(pick("StorageTransactionKey")),
		StorageTransactionCode: nullableText(pick("StorageTransactionCode")),
		Quantity: toNumber(pick("Quantity")),
		Amount: toNumber(pick("Amount")),
		Kind: oneOf(pick("Kind"), KINDS, "Invoice"),
		Status: oneOf(pick("Status"), STATUSES, "Pending"),
		Origin: oneOf(pick("Origin"), ORIGINS, "System"),
		CreatedAt: toText(pick("CreatedAt")),
		CreatedBy: toText(pick("CreatedBy")),
		ReversedAt: nullableText(pick("ReversedAt")),
		ReversedBy: nullableText(pick("ReversedBy")),
		ReversalReason: nullableText(pick("ReversalReason")),
		ReplacesLinkKey: nullableText(pick("ReplacesLinkKey")),
		FirmDocumentCode: nullableText(pick("FirmDocumentCode")),
	};
}

function normalizePlan(raw: unknown): PurchaseCoveragePlan {
	const pick = reader(raw);
	return {
		Key: toText(pick("Key")),
		PurchaseInvoiceItemKey: toText(pick("PurchaseInvoiceItemKey")),
		PurchaseContractKey: toText(pick("PurchaseContractKey")),
		ContractCode: toText(pick("ContractCode")),
		StorageTransactionKey: nullableText(pick("StorageTransactionKey")),
		StorageTransactionCode: nullableText(pick("StorageTransactionCode")),
		Quantity: toNumber(pick("Quantity")),
		Amount: toNumber(pick("Amount")),
		CreatedAt: toText(pick("CreatedAt")),
		CreatedBy: toText(pick("CreatedBy")),
	};
}

function normalizeDelivery(raw: unknown): PurchaseCoverageDelivery {
	const pick = reader(raw);
	return {
		StorageTransactionKey: toText(pick("StorageTransactionKey")),
		Code: toText(pick("Code")),
		Date: nullableText(pick("Date")),
		TypeName: toText(pick("TypeName")),
		AllocatedQuantity: toNumber(pick("AllocatedQuantity")),
		CoveredQuantity: toNumber(pick("CoveredQuantity")),
		PendingQuantity: toNumber(pick("PendingQuantity")),
		BalanceQuantity: toNumber(pick("BalanceQuantity")),
		InvoiceNumbers: toText(pick("InvoiceNumbers")),
	};
}

/** Coleção do OData: lista pura ou embrulhada em `value`. */
function unwrapList(raw: unknown): unknown[] {
	if (Array.isArray(raw)) return raw;
	const inner = raw && typeof raw === "object" ? (raw as { value?: unknown }).value : undefined;
	return Array.isArray(inner) ? inner : [];
}

/** Resposta de PurchaseCoverageForInvoice, em PascalCase ou camelCase. Vazio = cobertura desligada. */
export function normalizePurchaseCoverage(raw: unknown): PurchaseCoverageInvoice {
	const pick = reader(raw);
	return {
		Enabled: pick("Enabled") === true,
		Carrier: oneOf(pick("Carrier"), CARRIERS, "None") as PurchaseCarrier,
		Refusal: nullableText(pick("Refusal")),
		CounterNoteKey: nullableText(pick("CounterNoteKey")),
		CounterNoteNumber: nullableText(pick("CounterNoteNumber")),
		Lines: toList(pick("Lines"), normalizeLine),
		Links: toList(pick("Links"), normalizeLink),
		Plans: toList(pick("Plans"), normalizePlan),
		FutureDelivery: normalizeFutureDeliveryBalance(pick("FutureDelivery")),
	};
}

/** Resposta de PurchaseCoverageForContract. R$ nulo continua nulo (zero diria "nada", não "sem preço"). */
export function normalizePurchaseContractCoverage(raw: unknown): PurchaseContractCoverage {
	const pick = reader(raw);
	return {
		PurchaseContractKey: toText(pick("PurchaseContractKey")),
		ContractedQuantity: toNumber(pick("ContractedQuantity")),
		DeliveredQuantity: toNumber(pick("DeliveredQuantity")),
		CoveredQuantity: toNumber(pick("CoveredQuantity")),
		PendingQuantity: toNumber(pick("PendingQuantity")),
		BalanceQuantity: toNumber(pick("BalanceQuantity")),
		ContractOnlyQuantity: toNumber(pick("ContractOnlyQuantity")),
		PricePerKg: toNullableNumber(pick("PricePerKg")),
		DeliveredAmount: toNullableNumber(pick("DeliveredAmount")),
		CoveredAmount: toNumber(pick("CoveredAmount")),
		PendingAmount: toNumber(pick("PendingAmount")),
		BalanceAmount: toNullableNumber(pick("BalanceAmount")),
		Deliveries: toList(pick("Deliveries"), normalizeDelivery),
		Links: toList(pick("Links"), normalizeLink),
		FutureDelivery: toList(pick("FutureDelivery"), normalizeFutureDeliveryBalance),
	};
}

/** Resposta de PurchaseCoverageLinkableDeliveries (coleção). */
export function normalizePurchaseCoverageDeliveries(raw: unknown): PurchaseCoverageDelivery[] {
	return unwrapList(raw).map(normalizeDelivery);
}

/** Resposta de PurchaseCoverageLinkableContracts (coleção). */
export function normalizePurchaseCoverageContractOptions(raw: unknown): PurchaseCoverageContractOption[] {
	return unwrapList(raw).map(row => {
		const pick = reader(row);
		return {
			PurchaseContractKey: toText(pick("PurchaseContractKey")),
			Code: toText(pick("Code")),
			ItemCode: toText(pick("ItemCode")),
			IsLineContract: pick("IsLineContract") === true,
		};
	});
}

/** Quem carrega a cobertura da NF, para a seção explicar. Vazio quando a própria NF carrega ou não há o que explicar. */
export function purchaseCarrierText(c: PurchaseCoverageInvoice): string {
	switch (c?.Carrier) {
		case "CounterNote": return `A cobertura desta NF fica na contra-nota ${c.CounterNoteNumber}.`;
		case "Plan": return "NF de produtor sem contra-nota: a escolha fica como plano e vira vínculo ao gerar a contra-nota.";
		default: return "";
	}
}

/**
 * Limites do vínculo da linha da NF de compra: só o saldo da linha (a falta da entrega não é conhecida aqui, então
 * LackQuantity/LackAmount são nulos). Serve à `validateLink` e à `proportionalLinkAmount` da cobertura de venda.
 */
export function purchaseLinkLimits(line: PurchaseCoverageLine): CoverageLinkLimits {
	const quantity = Math.max(0, Number(line?.AvailableQuantity ?? 0));
	const amount = Math.max(0, Number(line?.AvailableAmount ?? 0));
	return {
		LineQuantity: quantity,
		LineAmount: amount,
		LackQuantity: null,
		LackAmount: null,
		MaxQuantity: quantity,
		MaxAmount: amount,
		Restores: false,
		RestoreQuantity: 0,
		RestoreAmount: 0,
	};
}

/** Folga de kg do servidor (3 casas). */
const QUANTITY_TOLERANCE = 0.001;

/** Listas paralelas da ação PurchaseCoverageDistribute, na ordem das linhas; descarta vazias, zero e inválidas. */
export function purchaseDistributionPayload(
	rows: { StorageTransactionKey: string; Quantity: string }[]): { StorageTransactionKeys: string[]; Quantities: number[] } {
	const keys: string[] = [];
	const quantities: number[] = [];
	for (const row of rows ?? []) {
		const quantity = parseBrNumber(row.Quantity);
		if (quantity === null || Number.isNaN(quantity) || !(quantity > 0)) continue;
		keys.push(row.StorageTransactionKey);
		quantities.push(quantity);
	}
	return { StorageTransactionKeys: keys, Quantities: quantities };
}

/** "" quando a distribuição cabe no vínculo; senão a mensagem. Pode distribuir só parte do kg. */
export function validatePurchaseDistribution(totalQuantity: number, rows: { Quantity: string }[]): string {
	let sum = 0;
	for (const row of rows ?? []) {
		const quantity = parseBrNumber(row.Quantity);
		if (Number.isNaN(quantity)) return "Número inválido: use o formato 1.234,56.";
		if (quantity !== null && quantity > 0) sum += quantity;
	}
	if (!(sum > 0)) return "Informe ao menos uma entrega com kg maior que zero.";
	if (Math.round(sum * 1000) / 1000 > Math.round(Number(totalQuantity) * 1000) / 1000 + QUANTITY_TOLERANCE / 2) {
		return `A distribuição passa dos ${formatKg(totalQuantity)} kg do vínculo.`;
	}
	return "";
}

/**
 * Quadro do contrato de compra: Contratado, Entregue, Coberto por NF, Pendente e Saldo. Sem preço em R$ (PricePerKg nulo)
 * nenhuma linha leva R$ e o Saldo explica por quê.
 */
export function purchaseContractBoard(c: PurchaseContractCoverage): CoverageBoardRow[] {
	const priced = c?.PricePerKg !== null && c?.PricePerKg !== undefined;
	const money = (value: number): number => (priced ? value : null);
	return [
		{ Label: "Contratado", Quantity: c.ContractedQuantity, Amount: null, State: "None", Note: "" },
		{ Label: "Entregue", Quantity: c.DeliveredQuantity, Amount: money(c.DeliveredAmount), State: "None", Note: "" },
		{ Label: "Coberto por NF", Quantity: c.CoveredQuantity, Amount: money(c.CoveredAmount), State: "None", Note: "" },
		{ Label: "Pendente", Quantity: c.PendingQuantity, Amount: money(c.PendingAmount), State: "None", Note: "" },
		{
			Label: "Saldo", Quantity: c.BalanceQuantity, Amount: money(c.BalanceAmount), State: "None",
			Note: priced ? "" : "Contrato sem preço em R$: saldo só em kg.",
		},
	];
}

/* ------------------------------------------------------------------ */
/* Seção do Documento de Entrada e diálogo "Vincular saldo"            */
/* ------------------------------------------------------------------ */

/** Saldo mínimo da linha para oferecer "Vincular saldo" (a folga de kg do servidor). */
const MIN_LINKABLE_QUANTITY = 0.001;

export type PurchaseCoverageLineView = PurchaseCoverageLine & { CanLink: boolean };
export type PurchaseCoverageLinkView = PurchaseCoverageLink & { CanDistribute: boolean; CanReverse: boolean };

/**
 * Partes do modelo `coverage` da seção, derivadas do resumo. Não leva `Enabled`: ele vem das opções (a seção só lê
 * o resumo quando está ligada) e gravá-lo aqui o zeraria antes da primeira resposta.
 */
export type PurchaseCoverageView = {
	Carrier: PurchaseCarrier;
	Refusal: string;
	CounterNoteKey: string;
	CounterNoteNumber: string;
	CarrierText: string;
	HasCounterNote: boolean;
	/** Self ou Plan: a NF carrega a própria cobertura e há o que o usuário possa fazer. */
	CanAct: boolean;
	IsPlan: boolean;
	ShowPlans: boolean;
	Lines: PurchaseCoverageLineView[];
	CurrentLinks: PurchaseCoverageLinkView[];
	ReversedLinks: PurchaseCoverageLink[];
	Plans: PurchaseCoveragePlan[];
	FutureDelivery: FutureDeliveryView;
};

/**
 * Apresentação do resumo: separa vigentes e estornados e decide, por linha e por vínculo, o que cada botão oferece.
 * Contra-nota (a cobertura é dela) e "None" (recusa) são só leitura; "Distribuir" só no vínculo vivo sem romaneio e que não
 * seja de NF mãe (ela cobre só o contrato);
 * "Estornar" só em vínculo vivo de NF que carrega a própria cobertura. A permissão (CanManage) é do botão.
 */
export function purchaseCoverageView(c: PurchaseCoverageInvoice): PurchaseCoverageView {
	const carrier: PurchaseCarrier = c?.Carrier ?? "None";
	const self = carrier === "Self";
	const canAct = self || carrier === "Plan";
	const links = c?.Links ?? [];
	const plans = c?.Plans ?? [];
	return {
		Carrier: carrier,
		Refusal: c?.Refusal ?? "",
		CounterNoteKey: c?.CounterNoteKey ?? "",
		CounterNoteNumber: c?.CounterNoteNumber ?? "",
		CarrierText: c ? purchaseCarrierText(c) : "",
		HasCounterNote: carrier === "CounterNote" && !!c?.CounterNoteKey,
		CanAct: canAct,
		IsPlan: carrier === "Plan",
		ShowPlans: carrier === "Plan" || plans.length > 0,
		Lines: (c?.Lines ?? []).map(l => ({ ...l, CanLink: canAct && Number(l.AvailableQuantity) > MIN_LINKABLE_QUANTITY })),
		CurrentLinks: links
			.filter(l => l.Status !== "Reversed")
			.map(l => ({ ...l, CanDistribute: self && !l.StorageTransactionKey && l.Kind !== MOTHER_LINK, CanReverse: self })),
		ReversedLinks: links.filter(l => l.Status === "Reversed"),
		Plans: plans,
		FutureDelivery: futureDeliveryView(c?.FutureDelivery, c?.Lines),
	};
}

/** Estado inicial do diálogo de vínculo/plano (modelo `purchaseCoverageLink`). */
export type PurchaseLinkSeed = {
	Title: string;
	ConfirmText: string;
	ItemCode: string;
	ItemName: string;
	LineText: string;
	Contracts: PurchaseCoverageContractOption[];
	ContractKey: string;
	ContractOnly: boolean;
	/** NF mãe: cobre só o contrato e o diálogo não oferece a escolha. */
	ContractOnlyFixed: boolean;
	Deliveries: PurchaseCoverageDelivery[];
	QuantityText: string;
	AmountText: string;
	LimitText: string;
	Message: string;
	LoadError: string;
	/** Remessa: a NF mãe não pôde ser lida e a lista de contratos está sem filtro. */
	MotherWarning: string;
	Busy: boolean;
};

function sameGuid(a: string, b: string): boolean {
	return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/**
 * Estado inicial do diálogo a partir da linha: kg e R$ já no saldo dela; o contrato da linha vem escolhido (a opção
 * marcada IsLineContract, senão a de mesma chave que a linha; sem nenhum dos dois, nada escolhido). Plan troca só os
 * textos. A lista de contratos é a que chegou do servidor.
 */
export function purchaseLinkSeed(
	line: PurchaseCoverageLine, contracts: PurchaseCoverageContractOption[], carrier: PurchaseCarrier,
	isMother = false): PurchaseLinkSeed {
	const limits = purchaseLinkLimits(line);
	const options = contracts ?? [];
	const chosen = options.find(o => o.IsLineContract) ?? options.find(o => sameGuid(o.PurchaseContractKey, line?.PurchaseContractKey));
	const plan = carrier === "Plan";
	const saldo = `${formatKg(limits.MaxQuantity)} kg e ${formatBrl(limits.MaxAmount)}`;
	return {
		Title: plan ? "Planejar cobertura" : "Vincular saldo",
		ConfirmText: plan ? "Planejar" : "Vincular",
		ItemCode: line?.ItemCode ?? "",
		ItemName: line?.ItemName ?? "",
		LineText: `Saldo da linha da NF: ${saldo}.`,
		Contracts: options,
		ContractKey: chosen?.PurchaseContractKey ?? "",
		ContractOnly: isMother,
		ContractOnlyFixed: isMother,
		Deliveries: [],
		QuantityText: formatKg(limits.MaxQuantity),
		AmountText: limits.MaxAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
		LimitText: `Máximo: ${saldo} (o saldo da linha).`,
		Message: "",
		LoadError: "",
		MotherWarning: "",
		Busy: false,
	};
}

/**
 * Contratos que a REMESSA pode cobrir: só os que a NF mãe dela cobre com vínculo vigente (o servidor recusa os outros).
 * Documento sem mãe (`motherKey` vazio): todos. Mãe não lida (`mother` null): todos, com aviso.
 */
export function remittanceContracts(options: PurchaseCoverageContractOption[], motherKey: string,
	mother: PurchaseCoverageInvoice): { Contracts: PurchaseCoverageContractOption[]; Warning: string; Error: string } {
	if (!motherKey) return { Contracts: options, Warning: "", Error: "" };
	if (!mother) {
		return {
			Contracts: options, Error: "",
			Warning: "Não foi possível consultar os contratos da NF mãe. O sistema confere o contrato ao gravar.",
		};
	}
	const covered = mother.Links.filter(l => l.Kind === MOTHER_LINK && l.Status !== "Reversed");
	const contracts = options.filter(o => covered.some(l => sameGuid(l.PurchaseContractKey, o.PurchaseContractKey)));
	return {
		Contracts: contracts, Warning: "",
		Error: contracts.length ? "" : "A NF mãe desta remessa não cobre nenhum contrato que esta linha possa usar.",
	};
}

/* ------------------------------------------------------------------ */
/* Contrato de compra: painel "Cobertura fiscal" e NFs por entrega     */
/* ------------------------------------------------------------------ */

/** Resumo do contrato para a FiscalCoverageSection: o corpo não traz `Enabled` (quem liga a seção são as opções). */
export type PurchaseContractCoverageSummary = PurchaseContractCoverage & { Enabled: boolean };

export function normalizePurchaseContractSummary(raw: unknown): PurchaseContractCoverageSummary {
	return { ...normalizePurchaseContractCoverage(raw), Enabled: true };
}

export type PurchaseContractLinkView = PurchaseCoverageLink & { StatusText: string; TypeText: string };

const INVOICE_TYPE_TEXTS: Record<string, string> = { Normal: "Normal", Return: "Devolução", ValueComplement: "Complemento de valor" };

export type PurchaseContractCoverageView = {
	Board: CoverageBoardRow[];
	Deliveries: PurchaseCoverageDelivery[];
	/** NFs vigentes do contrato (pendentes e ativas); as estornadas não contam para a cobertura. */
	Links: PurchaseContractLinkView[];
	/** Há R$ no quadro (contrato com preço): sem ele a coluna R$ não aparece. */
	HasPrice: boolean;
	/** NFs mãe de entrega futura. Só informação: não somam no quadro. */
	FutureDeliveries: FutureDeliveryView[];
};

export function purchaseContractCoverageView(c: PurchaseContractCoverage): PurchaseContractCoverageView {
	if (!c) return { Board: [], Deliveries: [], Links: [], HasPrice: false, FutureDeliveries: [] };
	const board = purchaseContractBoard(c);
	// O vínculo da remessa é comum: quem diz que o documento é remessa é a lista da NF mãe, no mesmo resumo.
	const remittances = new Set(c.FutureDelivery.flatMap(balance => balance.Remittances.map(r => r.Key)));
	const typeText = (l: PurchaseCoverageLink): string => {
		if (l.Kind === MOTHER_LINK) return futureDeliveryRoleText("Mother");
		if (remittances.has(l.PurchaseInvoiceKey)) return futureDeliveryRoleText("Remittance");
		return INVOICE_TYPE_TEXTS[l.InvoiceType] ?? l.InvoiceType;
	};
	return {
		Board: board,
		Deliveries: c.Deliveries,
		Links: c.Links.filter(l => l.Status !== "Reversed").map(l => ({
			...l, StatusText: linkStatusText(l.Status),
			TypeText: typeText(l),
		})),
		HasPrice: board.some(r => r.Amount !== null && r.Amount !== undefined),
		FutureDeliveries: c.FutureDelivery.map(balance => futureDeliveryView(balance)),
	};
}

/** NFs vigentes de uma entrega (romaneio). Sem chave nada casa: vínculo sem romaneio não é de entrega alguma. */
export function purchaseDeliveryLinks<T extends { StorageTransactionKey: string }>(links: T[], storageTransactionKey: string): T[] {
	if (!storageTransactionKey) return [];
	return (links ?? []).filter(l => l.StorageTransactionKey === storageTransactionKey);
}

/**
 * Conciliação Fiscal de Compras: o diálogo de vínculos mostra R$, Situação e Contrato só quando os vínculos vêm da
 * cobertura (chave ligada: `Amount` não nulo). Chave desligada, tudo vem nulo e a tela fica como sempre foi.
 */
export function reconciliationShowsCoverage(links: { Amount?: number }[]): boolean {
	return (links ?? []).some(l => l.Amount !== null && l.Amount !== undefined);
}

/** Texto do diálogo de estorno de um vínculo de compra; vínculo só do contrato não tem romaneio. */
export function purchaseReverseDescription(
	link: { ContractCode: string; StorageTransactionCode: string; Quantity: number; Amount: number }): string {
	const delivery = link.StorageTransactionCode ? `romaneio ${link.StorageTransactionCode}` : "sem romaneio";
	return `Contrato ${link.ContractCode || "-"}, ${delivery}: ${formatKg(link.Quantity)} kg e ${formatBrl(link.Amount)}.`;
}
