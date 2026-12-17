import ServerRoutes from "siagrob1/model/ServerRoutes";
import { sendJson } from "siagrob1/helpers/FetchHelpers";

/**
 * Cobertura fiscal da saída pela carga (GAC-1226 §6, §7 e §9): espelho dos DTOs do servidor
 * (FiscalCoverageSummaryDto, FiscalCoverageLinkDto, FiscalCoverageDeliveryDto, FiscalCoverageOptionsDto) e os textos da
 * tela. Real, Fiscal e Saldo são calculados no servidor; aqui só se mostra.
 */

/** Chaves da cobertura que as telas precisam. Tudo falso em STANDALONE ou com a cobertura desligada. */
export type FiscalCoverageOptions = {
	Enabled: boolean;
	AdvanceBillingEnabled: boolean;
	/** yyyy-MM-dd; null sem data. */
	StartDate: string;
	/** Estornar e vincular à mão (FISCAL_COVERAGE_MANAGE ou ADMIN). */
	CanManage: boolean;
};

/** Vínculo de cobertura. Situações em texto (nome do enum). */
export type FiscalCoverageLink = {
	Key: string;
	SalesInvoiceKey: string;
	SalesInvoiceItemKey: string;
	DeliveryItemKey: string;
	SalesContractKey: string;
	ShipmentLoadKey: string;
	InvoiceNumber: string;
	TaxDocumentNumber: string;
	AccessKey: string;
	ContractCode: string;
	LoadCode: string;
	/** Invoice | Return */
	Kind: string;
	/** System | Manual */
	Origin: string;
	/** Pending | Active | Reversed */
	Status: string;
	NfeStatus: string;
	Quantity: number;
	Amount: number;
	CreatedAt: string;
	CreatedBy: string;
	ReversedAt: string;
	ReversedBy: string;
	ReversalReason: string;
};

/** Entrega (linha do documento) num contrato: Real, Fiscal e Saldo dela. */
export type FiscalCoverageDelivery = {
	DeliveryItemKey: string;
	SalesInvoiceKey: string;
	SalesContractKey: string;
	ShipmentLoadKey: string;
	InvoiceNumber: string;
	TaxDocumentNumber: string;
	LoadCode: string;
	ContractCode: string;
	Assessment: string;
	FiscalQuantity: number;
	FiscalAmount: number;
	RealQuantity: number;
	RealAmount: number;
	BalanceQuantity: number;
	BalanceAmount: number;
};

/** Linha do documento e quanto dela já está vinculado (só no escopo do documento). */
export type FiscalCoverageLineBalance = {
	SalesInvoiceItemKey: string;
	ItemCode: string;
	ItemName: string;
	LineQuantity: number;
	LineAmount: number;
	LinkedQuantity: number;
	LinkedAmount: number;
};

/**
 * Resumo de Real, Fiscal e Saldo. Os campos anuláveis do servidor (descarregado, conferido, Real, Saldo) ficam `null`
 * quando desconhecidos: zero diria "nada", e não "não apurado".
 */
export type FiscalCoverageSummary = {
	Enabled: boolean;
	StartDate: string;
	HasOlderDeliveries: boolean;
	/** None | Provisional | Final */
	Assessment: string;
	InvoicedQuantity: number;
	InvoicedAmount: number;
	AuthorizedCount: number;
	PendingCount: number;
	ShippedQuantity: number;
	DischargedQuantity: number;
	CheckedQuantity: number;
	RealQuantity: number;
	RealAmount: number;
	FiscalQuantity: number;
	FiscalAmount: number;
	BalanceQuantity: number;
	BalanceAmount: number;
	MissingPrice: boolean;
	/** Produto sem conversão para kg; "" sem aviso. */
	UnitWarning: string;
	WithinTolerance: boolean;
	InvoiceExcessQuantity: number;
	UnassessedCount: number;
	UnassessedQuantity: number;
	UnassessedAmount: number;
	Links: FiscalCoverageLink[];
	Deliveries: FiscalCoverageDelivery[];
	LineBalances: FiscalCoverageLineBalance[];
};

/** Tolerância de quantidade do servidor (kg com 3 casas). */
const QUANTITY_TOLERANCE = 0.001;

const ASSESSMENTS = ["None", "Provisional", "Final"];

/** Lê PascalCase ou camelCase: o formato da resposta depende da rota (formatador do OData ou não). */
function reader(raw: unknown): (name: string) => unknown {
	const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	return (name: string) => data[name] ?? data[name.charAt(0).toLowerCase() + name.slice(1)];
}

function toNumber(value: unknown): number {
	const n = Number(value);
	return value === null || value === undefined || value === "" || !Number.isFinite(n) ? 0 : n;
}

/** Decimal anulável: nulo continua nulo (Edm.Decimal pode chegar como texto). */
function toNullableNumber(value: unknown): number {
	return value === null || value === undefined || value === "" ? null : toNumber(value);
}

function toText(value: unknown): string {
	return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** Enum como nome ("Final") ou como número (2), conforme o serializador. */
function toAssessment(value: unknown): string {
	if (typeof value === "number") return ASSESSMENTS[value] ?? "None";
	return ASSESSMENTS.includes(value as string) ? value as string : "None";
}

function toList<T>(value: unknown, map: (row: unknown) => T): T[] {
	return Array.isArray(value) ? value.map(map) : [];
}

function normalizeLink(raw: unknown): FiscalCoverageLink {
	const pick = reader(raw);
	return {
		Key: toText(pick("Key")),
		SalesInvoiceKey: toText(pick("SalesInvoiceKey")),
		SalesInvoiceItemKey: toText(pick("SalesInvoiceItemKey")),
		DeliveryItemKey: toText(pick("DeliveryItemKey")),
		SalesContractKey: toText(pick("SalesContractKey")),
		ShipmentLoadKey: toText(pick("ShipmentLoadKey")),
		InvoiceNumber: toText(pick("InvoiceNumber")),
		TaxDocumentNumber: toText(pick("TaxDocumentNumber")),
		AccessKey: toText(pick("AccessKey")),
		ContractCode: toText(pick("ContractCode")),
		LoadCode: toText(pick("LoadCode")),
		Kind: toText(pick("Kind")),
		Origin: toText(pick("Origin")),
		Status: toText(pick("Status")),
		NfeStatus: toText(pick("NfeStatus")),
		Quantity: toNumber(pick("Quantity")),
		Amount: toNumber(pick("Amount")),
		CreatedAt: toText(pick("CreatedAt")),
		CreatedBy: toText(pick("CreatedBy")),
		ReversedAt: toText(pick("ReversedAt")),
		ReversedBy: toText(pick("ReversedBy")),
		ReversalReason: toText(pick("ReversalReason")),
	};
}

function normalizeDelivery(raw: unknown): FiscalCoverageDelivery {
	const pick = reader(raw);
	return {
		DeliveryItemKey: toText(pick("DeliveryItemKey")),
		SalesInvoiceKey: toText(pick("SalesInvoiceKey")),
		SalesContractKey: toText(pick("SalesContractKey")),
		ShipmentLoadKey: toText(pick("ShipmentLoadKey")),
		InvoiceNumber: toText(pick("InvoiceNumber")),
		TaxDocumentNumber: toText(pick("TaxDocumentNumber")),
		LoadCode: toText(pick("LoadCode")),
		ContractCode: toText(pick("ContractCode")),
		Assessment: toAssessment(pick("Assessment")),
		FiscalQuantity: toNumber(pick("FiscalQuantity")),
		FiscalAmount: toNumber(pick("FiscalAmount")),
		RealQuantity: toNullableNumber(pick("RealQuantity")),
		RealAmount: toNullableNumber(pick("RealAmount")),
		BalanceQuantity: toNullableNumber(pick("BalanceQuantity")),
		BalanceAmount: toNullableNumber(pick("BalanceAmount")),
	};
}

function normalizeLineBalance(raw: unknown): FiscalCoverageLineBalance {
	const pick = reader(raw);
	return {
		SalesInvoiceItemKey: toText(pick("SalesInvoiceItemKey")),
		ItemCode: toText(pick("ItemCode")),
		ItemName: toText(pick("ItemName")),
		LineQuantity: toNumber(pick("LineQuantity")),
		LineAmount: toNumber(pick("LineAmount")),
		LinkedQuantity: toNumber(pick("LinkedQuantity")),
		LinkedAmount: toNumber(pick("LinkedAmount")),
	};
}

/** Resumo da function FiscalCoverageFor*, em PascalCase ou camelCase. Vazio = cobertura desligada. */
export function normalizeCoverage(raw: unknown): FiscalCoverageSummary {
	const pick = reader(raw);
	return {
		Enabled: pick("Enabled") === true,
		StartDate: toText(pick("StartDate")).slice(0, 10) || null,
		HasOlderDeliveries: pick("HasOlderDeliveries") === true,
		Assessment: toAssessment(pick("Assessment")),
		InvoicedQuantity: toNumber(pick("InvoicedQuantity")),
		InvoicedAmount: toNumber(pick("InvoicedAmount")),
		AuthorizedCount: toNumber(pick("AuthorizedCount")),
		PendingCount: toNumber(pick("PendingCount")),
		ShippedQuantity: toNumber(pick("ShippedQuantity")),
		DischargedQuantity: toNullableNumber(pick("DischargedQuantity")),
		CheckedQuantity: toNullableNumber(pick("CheckedQuantity")),
		RealQuantity: toNullableNumber(pick("RealQuantity")),
		RealAmount: toNullableNumber(pick("RealAmount")),
		FiscalQuantity: toNumber(pick("FiscalQuantity")),
		FiscalAmount: toNumber(pick("FiscalAmount")),
		BalanceQuantity: toNullableNumber(pick("BalanceQuantity")),
		BalanceAmount: toNullableNumber(pick("BalanceAmount")),
		MissingPrice: pick("MissingPrice") === true,
		UnitWarning: toText(pick("UnitWarning")),
		WithinTolerance: pick("WithinTolerance") === true,
		InvoiceExcessQuantity: toNumber(pick("InvoiceExcessQuantity")),
		UnassessedCount: toNumber(pick("UnassessedCount")),
		UnassessedQuantity: toNumber(pick("UnassessedQuantity")),
		UnassessedAmount: toNumber(pick("UnassessedAmount")),
		Links: toList(pick("Links"), normalizeLink),
		Deliveries: toList(pick("Deliveries"), normalizeDelivery),
		LineBalances: toList(pick("LineBalances"), normalizeLineBalance),
	};
}

/** Opções da function FiscalCoverageOptions, nos dois formatos. Vazio = tudo desligado. */
export function normalizeCoverageOptions(raw: unknown): FiscalCoverageOptions {
	const pick = reader(raw);
	return {
		Enabled: pick("Enabled") === true,
		AdvanceBillingEnabled: pick("AdvanceBillingEnabled") === true,
		StartDate: toText(pick("StartDate")).slice(0, 10) || null,
		CanManage: pick("CanManage") === true,
	};
}

/** Opções desligadas: o que vale até a resposta chegar, e quando ela falha. */
export const COVERAGE_OFF: FiscalCoverageOptions = normalizeCoverageOptions(null);

let optionsRequest: Promise<FiscalCoverageOptions> = null;
let optionsValue: FiscalCoverageOptions = null;

/**
 * Lê as opções UMA vez por sessão (trocar de empresa é relogin, que recarrega a página e zera este cache). Falha não
 * fica guardada: devolve desligado e a próxima tela tenta de novo.
 */
export function requestFiscalCoverageOptions(): Promise<FiscalCoverageOptions> {
	optionsRequest ??= sendJson("GET", ServerRoutes.fiscalCoverageOptions).then(result => {
		if (!result.ok) {
			optionsRequest = null;
			return COVERAGE_OFF;
		}
		optionsValue = normalizeCoverageOptions(result.data);
		return optionsValue;
	});
	return optionsRequest;
}

/** Opções já lidas nesta sessão; `null` enquanto a primeira leitura não voltou. */
export function cachedFiscalCoverageOptions(): FiscalCoverageOptions {
	return optionsValue;
}

/**
 * "Faturar" na carga. Carregada e Faturada Parcial com saldo, como hoje; com a emissão antecipada ligada, também a
 * Planejada e a Faturada antecipada (§7.1), que faturam pelo planejado da liberação. Remoção nunca fatura.
 */
export function canBillLoad(
	load: { LoadType: string; Status: string; AvailableQuantity: number }, advanceBilling: boolean): boolean {
	if (load?.LoadType !== "Normal") return false;

	if (load.Status === "Open" || load.Status === "PartiallyInvoiced") {
		return Number(load.AvailableQuantity) > 0;
	}

	return advanceBilling === true && (load.Status === "Planned" || load.Status === "AdvanceInvoiced");
}

/**
 * A carga aceita romaneio ("Expedir" e "Vincular Romaneios"). Espelha ShipmentLoadsAttachTransactionsService e
 * ShipmentLoadAdvanceBilling.AcceptsShipments: as situações de hoje, a Faturada antecipada, e a Faturada/Descarregada
 * com NF acima do expedido (o servidor ainda confere se a NF antecipada está viva).
 */
export function acceptsShipments(status: string, invoiceExcessQuantity: number): boolean {
	if (status === "Planned" || status === "Open" || status === "InTransshipment" || status === "AdvanceInvoiced") {
		return true;
	}
	return (status === "Invoiced" || status === "Discharged") && Number(invoiceExcessQuantity) > QUANTITY_TOLERANCE;
}

/** kg em pt-BR, até 3 casas: 2000 → "2.000", 1234.5 → "1.234,5". */
export function formatKg(value: number): string {
	return Number(value ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

/** R$ em pt-BR com 2 casas e espaço comum (o Intl de moeda usa espaço não separável). */
export function formatBrl(value: number): string {
	return `R$ ${Number(value ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Explicação do Saldo (§6): a parte da NF acima do expedido (resolvida cancelando) e o resto, que é quebra. No
 * exemplo do desenho, Saldo −2.100 com 2.000 acima do expedido: "NF acima do expedido: 2.000 kg. Quebra: 100 kg."
 */
export function balanceExplanation(s: FiscalCoverageSummary): string {
	const parts: string[] = [];
	const excess = Number(s?.InvoiceExcessQuantity ?? 0);

	if (excess > QUANTITY_TOLERANCE) {
		parts.push(`NF acima do expedido: ${formatKg(excess)} kg.`);
	}

	if (s?.BalanceQuantity !== null && s?.BalanceQuantity !== undefined) {
		const loss = Math.round((-Number(s.BalanceQuantity) - Math.max(excess, 0)) * 1000) / 1000;
		if (loss > QUANTITY_TOLERANCE) {
			parts.push(`Quebra: ${formatKg(loss)} kg.`);
		}
	}

	return parts.join(" ");
}

/** Entregas fora do Saldo por não terem apuração (§6): "Sem apuração: 7 NFs, 7.000 kg, R$ 14.000,00". */
export function unassessedText(s: FiscalCoverageSummary): string {
	const count = Number(s?.UnassessedCount ?? 0);
	if (!(count > 0)) return "";

	return `Sem apuração: ${count} ${count === 1 ? "NF" : "NFs"}, ${formatKg(s.UnassessedQuantity)} kg, `
		+ formatBrl(s.UnassessedAmount);
}

export function assessmentText(value: unknown): string {
	switch (toAssessment(value)) {
		case "Provisional": return "Provisória";
		case "Final": return "Definitiva";
		default: return "Sem apuração";
	}
}

export function linkStatusText(value: string): string {
	switch (value) {
		case "Pending": return "Pendente";
		case "Active": return "Ativo";
		case "Reversed": return "Estornado";
		default: return value ?? "";
	}
}

export function linkKindText(value: string): string {
	switch (value) {
		case "Invoice": return "Normal";
		case "Return": return "Devolução";
		default: return value ?? "";
	}
}

/** Linha do quadro da cobertura (§9). Quantidade ou valor nulo = desconhecido (a célula fica vazia). */
export type CoverageBoardRow = {
	Label: string;
	Quantity: number;
	Amount: number;
	Note: string;
	/** Estado do ObjectNumber: só o Saldo fora da tolerância sai em Error. */
	State: string;
};

function plural(count: number, singular: string, pluralText: string): string {
	return `${count} ${count === 1 ? singular : pluralText}`;
}

/**
 * Quadro "Cobertura fiscal" da carga (§9): Faturado, Expedido, Descarregado, Conferido, Real, Fiscal e Saldo. O Real é o
 * kg apurado (ticket na Provisória, conferido na Definitiva) e o R$ dele; o Saldo, Real − Fiscal das entregas apuradas.
 */
export function coverageBoard(s: FiscalCoverageSummary): CoverageBoardRow[] {
	const balanceKnown = s.BalanceQuantity !== null && s.BalanceQuantity !== undefined;
	return [
		{
			Label: "Faturado", Quantity: s.InvoicedQuantity, Amount: s.InvoicedAmount, State: "None",
			Note: `${plural(s.AuthorizedCount, "NF autorizada", "NFs autorizadas")}, ${plural(s.PendingCount, "pendente", "pendentes")}`,
		},
		{ Label: "Expedido", Quantity: s.ShippedQuantity, Amount: null, State: "None", Note: "" },
		{ Label: "Descarregado", Quantity: s.DischargedQuantity, Amount: null, State: "None", Note: "ticket" },
		{ Label: "Conferido", Quantity: s.CheckedQuantity, Amount: null, State: "None", Note: "" },
		{
			Label: "Real", Quantity: s.RealQuantity, Amount: s.RealAmount, State: "None",
			Note: s.MissingPrice ? "sem preço em R$" : "",
		},
		{ Label: "Fiscal", Quantity: s.FiscalQuantity, Amount: s.FiscalAmount, State: "None", Note: "" },
		{
			Label: "Saldo", Quantity: s.BalanceQuantity, Amount: s.BalanceAmount,
			State: balanceKnown && s.WithinTolerance !== true ? "Error" : "None",
			Note: balanceExplanation(s),
		},
	];
}

/**
 * A carga PODE ter NF antecipada viva (GAC-1226 §7.3), e então o servidor decide o desvincular: com ela, ele deixa tirar
 * romaneio enquanto o expedido restante cobre as notas normais. Sinais, sem consulta nova: a situação Faturada
 * antecipada, a NF acima do expedido gravada na carga, ou uma nota antecipada viva já lida pela tela. Sem nenhum, vale a
 * trava de hoje no cliente. Cobertura desligada: nunca.
 */
export function mayHaveAdvanceNote(
	coverageEnabled: boolean, status: string, invoiceExcessQuantity: number, hasLiveAdvanceInvoice: boolean): boolean {
	if (coverageEnabled !== true) return false;
	return status === "AdvanceInvoiced" || Number(invoiceExcessQuantity) > QUANTITY_TOLERANCE
		|| hasLiveAdvanceInvoice === true;
}
