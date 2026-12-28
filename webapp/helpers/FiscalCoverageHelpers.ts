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
	/** Ajustes fiscais (complemento e devolução fiscal) ligados. */
	AdjustmentsEnabled: boolean;
	/** Ratear depois e estornar ajustes (FISCAL_ADJUSTMENT_MANAGE ou ADMIN). */
	CanManageAdjustments: boolean;
	/** Cobertura fiscal de COMPRA ligada (GAC-1226 A1); falso quando o servidor não manda. */
	PurchaseEnabled: boolean;
	/** Utilização padrão da NF mãe e da remessa de entrega futura na compra; null = não configurada. */
	FutureDeliveryMotherUsageCode: number;
	FutureDeliveryRemittanceUsageCode: number;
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
	/** O vínculo é de um complemento ou devolução fiscal (estornar exige a permissão de ajustes). */
	IsAdjustment: boolean;
	/** Só no vínculo de ajuste contábil: o motivo e a referência do lançamento; "" nos demais. */
	AdjustmentReason: string;
	AccountingReference: string;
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
	/**
	 * Só no "Vincular saldo": ainda há, nesta entrega e contrato, vínculo do sistema da linha da NF estornado à mão a
	 * recompor. O teto passa a ser o maior entre a falta da entrega e o que há a recompor, dentro do saldo da linha
	 * (conferência real de 21/12/2026).
	 */
	RestoresReversedLink: boolean;
	/** kg (positivo) estornado à mão menos o recomposto depois; 0 quando não há o que recompor. */
	RestorableQuantity: number;
	/** R$ (positivo) na mesma conta de RestorableQuantity. */
	RestorableAmount: number;
	/** Parte do Fiscal vinda de ajuste contábil (kg e R$ com o sinal do Saldo); 0 sem ajuste. */
	AccountingAdjustmentQuantity: number;
	AccountingAdjustmentAmount: number;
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
	/** Só em documento de ajuste: kg e R$ ainda a ratear (0 nos demais). */
	RemainingQuantity: number;
	RemainingAmount: number;
	/** Linha só de valor (sem kg). */
	ValueOnly: boolean;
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
	/** Só no escopo do documento: ele é um complemento ou uma devolução fiscal (só fiscal, não entrega nada). */
	IsAdjustment: boolean;
	/** "Complement" | "FiscalReturn" quando IsAdjustment; "" nos demais. */
	AdjustmentKind: string;
	/** Parte do Fiscal vinda de ajustes (complemento +, devolução fiscal −). */
	AdjustmentQuantity: number;
	AdjustmentAmount: number;
	/** O documento é uma devolução fiscal da NF emitida pelo cliente (texto "Devolução do cliente"). */
	IssuedByCustomer: boolean;
	/** Ajustes contábeis de entregas definitivas somados no resumo (kg e R$ com o sinal do Saldo). */
	AccountingAdjustmentQuantity: number;
	AccountingAdjustmentAmount: number;
};

/** Tolerância de quantidade do servidor (kg com 3 casas). */
const QUANTITY_TOLERANCE = 0.001;

const ASSESSMENTS = ["None", "Provisional", "Final"];

/** Lê PascalCase ou camelCase: o formato da resposta depende da rota (formatador do OData ou não). */
export function reader(raw: unknown): (name: string) => unknown {
	const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	return (name: string) => data[name] ?? data[name.charAt(0).toLowerCase() + name.slice(1)];
}

export function toNumber(value: unknown): number {
	const n = Number(value);
	return value === null || value === undefined || value === "" || !Number.isFinite(n) ? 0 : n;
}

/** Decimal anulável: nulo continua nulo (Edm.Decimal pode chegar como texto). */
export function toNullableNumber(value: unknown): number {
	return value === null || value === undefined || value === "" ? null : toNumber(value);
}

export function toText(value: unknown): string {
	return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** Enum como nome ("Final") ou como número (2), conforme o serializador. */
function toAssessment(value: unknown): string {
	if (typeof value === "number") return ASSESSMENTS[value] ?? "None";
	return ASSESSMENTS.includes(value as string) ? value as string : "None";
}

export function toList<T>(value: unknown, map: (row: unknown) => T): T[] {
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
		IsAdjustment: pick("IsAdjustment") === true,
		AdjustmentReason: toText(pick("AdjustmentReason")),
		AccountingReference: toText(pick("AccountingReference")),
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
		RestoresReversedLink: pick("RestoresReversedLink") === true,
		RestorableQuantity: toNumber(pick("RestorableQuantity")),
		RestorableAmount: toNumber(pick("RestorableAmount")),
		AccountingAdjustmentQuantity: toNumber(pick("AccountingAdjustmentQuantity")),
		AccountingAdjustmentAmount: toNumber(pick("AccountingAdjustmentAmount")),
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
		RemainingQuantity: toNumber(pick("RemainingQuantity")),
		RemainingAmount: toNumber(pick("RemainingAmount")),
		ValueOnly: pick("ValueOnly") === true,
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
		IsAdjustment: pick("IsAdjustment") === true,
		AdjustmentKind: toText(pick("AdjustmentKind")),
		AdjustmentQuantity: toNumber(pick("AdjustmentQuantity")),
		AdjustmentAmount: toNumber(pick("AdjustmentAmount")),
		IssuedByCustomer: pick("IssuedByCustomer") === true,
		AccountingAdjustmentQuantity: toNumber(pick("AccountingAdjustmentQuantity")),
		AccountingAdjustmentAmount: toNumber(pick("AccountingAdjustmentAmount")),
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
		AdjustmentsEnabled: pick("AdjustmentsEnabled") === true,
		CanManageAdjustments: pick("CanManageAdjustments") === true,
		PurchaseEnabled: pick("PurchaseEnabled") === true,
		FutureDeliveryMotherUsageCode: toNullableNumber(pick("FutureDeliveryMotherUsageCode")),
		FutureDeliveryRemittanceUsageCode: toNullableNumber(pick("FutureDeliveryRemittanceUsageCode")),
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

/**
 * Esquece as opções guardadas: a Integração SAP chama depois de gravar, para a cobertura ligada (ou desligada) valer nas
 * telas seguintes sem recarregar a página.
 */
export function invalidateFiscalCoverageOptions(): void {
	optionsRequest = null;
	optionsValue = null;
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

	return isAdvanceBilling(load.LoadType, load.Status, advanceBilling);
}

/** Faturamento antecipado (§7.1): carga Normal Planejada ou Faturada antecipada, com a emissão antecipada ligada. */
export function isAdvanceBilling(loadType: string, status: string, advanceBilling: boolean): boolean {
	return advanceBilling === true && loadType === "Normal" && (status === "Planned" || status === "AdvanceInvoiced");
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
 * Com ajuste contábil (parte B) a conta é sobre o Saldo de ANTES do ajuste (o servidor já o desconta: Saldo = Real −
 * Fiscal − ajustes, e o ajuste tem o sinal do Saldo); a linha "Ajustes contábeis" do quadro explica o fechamento.
 */
export function balanceExplanation(s: FiscalCoverageSummary): string {
	const parts: string[] = [];
	const excess = Number(s?.InvoiceExcessQuantity ?? 0);

	if (excess > QUANTITY_TOLERANCE) {
		parts.push(`NF acima do expedido: ${formatKg(excess)} kg.`);
	}

	if (s?.BalanceQuantity !== null && s?.BalanceQuantity !== undefined) {
		const beforeAdjustment = Number(s.BalanceQuantity) + Number(s.AccountingAdjustmentQuantity ?? 0);
		const loss = Math.round((-beforeAdjustment - Math.max(excess, 0)) * 1000) / 1000;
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
		case "Complement": return "Complemento";
		case "FiscalReturn": return "Devolução fiscal";
		case "AccountingAdjustment": return "Ajuste contábil";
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

/** "Ajustes contábeis" (kg e R$ com o sinal do Saldo): só aparece quando há ajuste; o Saldo continua o do servidor. */
function accountingAdjustmentRows(s: FiscalCoverageSummary): CoverageBoardRow[] {
	const quantity = Number(s.AccountingAdjustmentQuantity ?? 0);
	const amount = Number(s.AccountingAdjustmentAmount ?? 0);
	return quantity === 0 && amount === 0
		? []
		: [{ Label: "Ajustes contábeis", Quantity: quantity, Amount: amount, State: "None", Note: "" }];
}

function plural(count: number, singular: string, pluralText: string): string {
	return `${count} ${count === 1 ? singular : pluralText}`;
}

/**
 * Quadro "Cobertura fiscal" da carga (§9): Faturado, Expedido, Descarregado, Conferido, Real, Fiscal e Saldo. O Real é o
 * kg apurado (ticket na Provisória, conferido na Definitiva) e o R$ dele; o Saldo, Real − Fiscal das entregas apuradas.
 * `explainBalance`: só a carga explica o Saldo (NF acima do expedido e quebra) — o resumo do contrato não traz o excesso
 * das cargas, e a conta chamaria de quebra o que é NF acima do expedido.
 */
export function coverageBoard(s: FiscalCoverageSummary, explainBalance = false): CoverageBoardRow[] {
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
		...accountingAdjustmentRows(s),
		{
			Label: "Saldo", Quantity: s.BalanceQuantity, Amount: s.BalanceAmount,
			State: balanceKnown && s.WithinTolerance !== true ? "Error" : "None",
			Note: explainBalance ? balanceExplanation(s) : "",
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


/* ------------------------------------------------------------------ */
/* Modelo das seções (carga, contrato, documento)                      */
/* ------------------------------------------------------------------ */

/** Partes do quadro da carga calculadas do resumo. `null` = sem resumo (lendo ou falhou): tudo vazio. */
export type LoadCoverageView = {
	Board: CoverageBoardRow[];
	UnassessedText: string;
	/** Mesmo aviso do contrato: "Entregas anteriores a dd/mm/aaaa não entram.". */
	OlderText: string;
	/** Vínculos vigentes (Pendente e Ativo); os estornados ficam na tela do documento. */
	CurrentLinks: FiscalCoverageLink[];
	/** Há ajuste contábil entre os vigentes: só então aparecem as colunas Motivo e Referência (parte B). */
	HasAccountingAdjustment: boolean;
};

export type ContractCoverageView = {
	Board: CoverageBoardRow[];
	UnassessedText: string;
	/** "Entregas anteriores a dd/mm/aaaa não entram.", só quando o contrato tem alguma. */
	OlderText: string;
	Deliveries: FiscalCoverageDelivery[];
	/**
	 * Ajustes contábeis vigentes (parte B) com o número da entrega ajustada. `SalesInvoiceKey` passa a ser o documento DA
	 * ENTREGA (o que o `onOpenCoverageInvoice` abre, e onde o ajuste se estorna); "" se a entrega não está no resumo.
	 */
	AccountingAdjustments: InvoiceCoverageLink[];
};

/** Vínculo da NF com o número do documento da entrega coberta (das entregas do próprio resumo). */
export type InvoiceCoverageLink = FiscalCoverageLink & { DeliveryNumber: string };

/** Linha do documento com o saldo ainda sem vínculo, em kg e R$. */
export type InvoiceCoverageLine = FiscalCoverageLineBalance & {
	RemainingQuantity: number;
	RemainingAmount: number;
	/** Sobra kg e R$ para "Vincular saldo" (a permissão a tela confere à parte). */
	CanLink: boolean;
};

export type InvoiceCoverageView = {
	CurrentLinks: InvoiceCoverageLink[];
	ReversedLinks: InvoiceCoverageLink[];
	Lines: InvoiceCoverageLine[];
	/** Há vínculo pendente: com a nota informada à mão (sem esboço), "Conferir chave" faz sentido. */
	HasPendingLink: boolean;
	UnitWarning: string;
	/** O documento é um complemento ou uma devolução fiscal: a seção mostra o rateio, não a cobertura da NF normal. */
	IsAdjustment: boolean;
	AdjustmentKind: string;
	/** "Complemento" / "Devolução fiscal"; "" fora de ajuste. */
	AdjustmentText: string;
	/** Linhas com kg ou R$ ainda a ratear ("Ratear" só faz sentido com alguma). */
	AllocatableLines: number;
	/** Há ajuste contábil entre os vigentes: só então aparece a coluna "Lançamento contábil" (parte B). */
	HasAccountingAdjustment: boolean;
};

/** Modelo `coverage` de uma seção: opções da sessão, o resumo e as partes da tela, e o estado da leitura. */
export type CoverageModelData<T extends object> = FiscalCoverageOptions & T & {
	Summary: FiscalCoverageSummary;
	Loading: boolean;
	Loaded: boolean;
	Error: string;
};

/** R$ com 2 casas e kg com 3: evita 0,1 + 0,2 de ponto flutuante na comparação com o limite. */
function round(value: number, decimals: number): number {
	const factor = 10 ** decimals;
	return Math.round(Number(value) * factor) / factor;
}

export function loadCoverageView(s: FiscalCoverageSummary): LoadCoverageView {
	if (!s) return { Board: [], UnassessedText: "", OlderText: "", CurrentLinks: [], HasAccountingAdjustment: false };
	const current = s.Links.filter(l => l.Status !== "Reversed");
	return {
		Board: coverageBoard(s, true),
		UnassessedText: unassessedText(s),
		OlderText: s.HasOlderDeliveries ? startDateNotice(s.StartDate) : "",
		CurrentLinks: current,
		HasAccountingAdjustment: current.some(isAccountingAdjustment),
	};
}

function isAccountingAdjustment(l: FiscalCoverageLink): boolean {
	return l.Kind === "AccountingAdjustment";
}

/** yyyy-MM-dd (ou ISO) → "Entregas anteriores a dd/mm/aaaa não entram."; sem data, vazio. */
export function startDateNotice(date: string): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
	return match ? `Entregas anteriores a ${match[3]}/${match[2]}/${match[1]} não entram.` : "";
}

/** Contrato (§9): só Real, Fiscal, Ajustes contábeis (quando há) e Saldo; o expedido é da carga. */
export function contractCoverageView(s: FiscalCoverageSummary): ContractCoverageView {
	if (!s) return { Board: [], UnassessedText: "", OlderText: "", Deliveries: [], AccountingAdjustments: [] };
	// A lista "Ajustes contábeis" mostra a entrega ajustada: o número e o documento dela vêm das entregas do resumo.
	const deliveries = new Map(s.Deliveries.map(d => [d.DeliveryItemKey, d]));
	return {
		// "Ajustes contábeis" (parte B) só existe com ajuste: explica o Saldo do servidor, que já o desconta.
		Board: coverageBoard(s).filter(r => ["Real", "Fiscal", "Ajustes contábeis", "Saldo"].includes(r.Label)),
		UnassessedText: unassessedText(s),
		OlderText: s.HasOlderDeliveries ? startDateNotice(s.StartDate) : "",
		Deliveries: s.Deliveries,
		AccountingAdjustments: s.Links
			.filter(l => isAccountingAdjustment(l) && l.Status !== "Reversed")
			.map(l => {
				const d = deliveries.get(l.DeliveryItemKey);
				return { ...l, DeliveryNumber: d ? d.TaxDocumentNumber || d.InvoiceNumber : "", SalesInvoiceKey: d?.SalesInvoiceKey ?? "" };
			}),
	};
}

/** Documento (§5.4): vínculos vigentes apartados dos estornados e o saldo de cada linha. */
export function invoiceCoverageView(s: FiscalCoverageSummary): InvoiceCoverageView {
	if (!s) {
		return {
			CurrentLinks: [], ReversedLinks: [], Lines: [], HasPendingLink: false, UnitWarning: "",
			IsAdjustment: false, AdjustmentKind: "", AdjustmentText: "", AllocatableLines: 0, HasAccountingAdjustment: false,
		};
	}

	const numbers = new Map(s.Deliveries.map(d => [d.DeliveryItemKey, d.TaxDocumentNumber || d.InvoiceNumber]));
	const links = s.Links.map(l => ({ ...l, DeliveryNumber: numbers.get(l.DeliveryItemKey) ?? "" }));
	const lines = s.LineBalances.map(l => {
		// Documento de ajuste: o "a ratear" é do servidor (teto do rateio menos os vínculos vigentes, em módulo); a conta
		// da NF normal (linha − vinculado) não vale, porque o teto em kg vem do fator do produto e a linha pode ser só de
		// valor. O "Vincular saldo" da NF normal não se aplica: o rateio tem o seu diálogo.
		if (s.IsAdjustment) return { ...l, CanLink: false };

		const remainingQuantity = round(l.LineQuantity - l.LinkedQuantity, 3);
		const remainingAmount = round(l.LineAmount - l.LinkedAmount, 2);
		return {
			...l,
			RemainingQuantity: remainingQuantity,
			RemainingAmount: remainingAmount,
			CanLink: remainingQuantity > QUANTITY_TOLERANCE && remainingAmount > 0,
		};
	});

	const current = links.filter(l => l.Status !== "Reversed");
	return {
		CurrentLinks: current,
		ReversedLinks: links.filter(l => l.Status === "Reversed"),
		Lines: lines,
		HasPendingLink: links.some(l => l.Status === "Pending"),
		UnitWarning: s.UnitWarning,
		IsAdjustment: s.IsAdjustment,
		AdjustmentKind: s.IsAdjustment ? s.AdjustmentKind : "",
		AdjustmentText: s.IsAdjustment ? adjustmentKindText(s.AdjustmentKind, s.IssuedByCustomer) : "",
		AllocatableLines: s.IsAdjustment
			? lines.filter(l => l.RemainingQuantity > QUANTITY_TOLERANCE || l.RemainingAmount > 0).length
			: 0,
		HasAccountingAdjustment: current.some(isAccountingAdjustment),
	};
}

/**
 * "Estornar vínculo" por VÍNCULO: o de ajuste exige a permissão de ajustes (`FISCAL_ADJUSTMENT_MANAGE`), o da NF normal a
 * da cobertura (`FISCAL_COVERAGE_MANAGE`), como o servidor.
 */
export function canReverseCoverageLink(
	isAdjustmentLink: boolean, options: { CanManage: boolean; CanManageAdjustments: boolean }): boolean {
	return isAdjustmentLink === true ? options?.CanManageAdjustments === true : options?.CanManage === true;
}

/** "Complemento" / "Devolução fiscal" (o mesmo texto do vínculo) / "Devolução do cliente" (NF emitida pelo cliente). */
function adjustmentKindText(kind: string, issuedByCustomer = false): string {
	return kind === "FiscalReturn" && issuedByCustomer ? "Devolução do cliente" : linkKindText(kind);
}

/**
 * Abertura do "Ratear" do documento de ajuste (T13, `openAllocate`): o que ainda há a ratear, somado nas linhas, e se o
 * documento é só de valor (todas as linhas). Sem resumo, nada a ratear.
 */
export function adjustmentAllocateSeed(s: FiscalCoverageSummary): { remainingQuantity: number; remainingAmount: number; valueOnly: boolean } {
	const lines = s?.LineBalances ?? [];
	return {
		remainingQuantity: round(lines.reduce((sum, l) => sum + l.RemainingQuantity, 0), 3),
		remainingAmount: round(lines.reduce((sum, l) => sum + l.RemainingAmount, 0), 2),
		valueOnly: lines.length > 0 && lines.every(l => l.ValueOnly),
	};
}

/**
 * Dados iniciais do modelo `coverage`: as opções e as partes VAZIAS. `Loaded` só vira true com a resposta da function;
 * antes dela (e depois de uma falha) as tabelas não aparecem, para zero não passar por número real. Com a cobertura
 * ligada a leitura vem em seguida: a seção já nasce ocupada.
 */
export function coverageModelData<T extends object>(
	options: FiscalCoverageOptions, present: (s: FiscalCoverageSummary) => T): CoverageModelData<T> {
	return {
		...options,
		...present(null),
		Summary: normalizeCoverage(null),
		Loading: options.Enabled === true,
		Loaded: false,
		Error: "",
	};
}

/* ------------------------------------------------------------------ */
/* Vincular saldo (§5.4)                                               */
/* ------------------------------------------------------------------ */

/**
 * Número digitado em pt-BR: ponto é milhar, vírgula é decimal ("1.234,567"). Vazio → null; qualquer outra forma → NaN
 * ("4.25" não é pt-BR: seria 425 ou 4,25?).
 */
export function parseBrNumber(text: string): number {
	const raw = (text ?? "").trim();
	if (!raw) return null;
	if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(raw)) return NaN;
	return Number(raw.replace(/\./g, "").replace(",", "."));
}

/**
 * Limites do vínculo à mão: o saldo da linha da NF (o servidor recusa acima dele) e o que falta de NF na entrega
 * (Saldo = Real − Fiscal; positivo é falta). Entrega sem apuração ou sem preço: a falta é desconhecida (null) e vale só
 * a linha. Recompor o vínculo estornado à mão da mesma linha na mesma entrega (<c>Restores</c>, enquanto o servidor diz
 * que há o que recompor): o teto é min(saldo da linha, max(falta, a recompor)) — a NF acima do expedido volta inteira,
 * mas só até o que foi estornado.
 */
export type CoverageLinkLimits = {
	LineQuantity: number;
	LineAmount: number;
	LackQuantity: number;
	LackAmount: number;
	MaxQuantity: number;
	MaxAmount: number;
	Restores: boolean;
	RestoreQuantity: number;
	RestoreAmount: number;
};

/** Falta que vale no teto: a da entrega, ou, ao recompor, o maior entre ela e o que há a recompor (null = desconhecida). */
function effectiveLack(lackValue: number, restores: boolean, restore: number): number {
	if (lackValue === null || !restores) return lackValue;
	return Math.max(lackValue, restore);
}

function lack(balance: number, decimals: number): number {
	if (balance === null || balance === undefined) return null;
	return Math.max(0, round(balance, decimals));
}

export function linkLimits(line: FiscalCoverageLineBalance, delivery: FiscalCoverageDelivery): CoverageLinkLimits {
	const lineQuantity = Math.max(0, round(line.LineQuantity - line.LinkedQuantity, 3));
	const lineAmount = Math.max(0, round(line.LineAmount - line.LinkedAmount, 2));
	const lackQuantity = lack(delivery?.BalanceQuantity, 3);
	const lackAmount = lack(delivery?.BalanceAmount, 2);
	const restoreQuantity = Math.max(0, round(delivery?.RestorableQuantity ?? 0, 3));
	const restoreAmount = Math.max(0, round(delivery?.RestorableAmount ?? 0, 2));
	const restores = delivery?.RestoresReversedLink === true && restoreQuantity > QUANTITY_TOLERANCE;
	const capQuantity = effectiveLack(lackQuantity, restores, restoreQuantity);
	const capAmount = effectiveLack(lackAmount, restores, restoreAmount);
	return {
		LineQuantity: lineQuantity,
		LineAmount: lineAmount,
		LackQuantity: lackQuantity,
		LackAmount: lackAmount,
		MaxQuantity: capQuantity === null ? lineQuantity : Math.min(lineQuantity, capQuantity),
		MaxAmount: capAmount === null ? lineAmount : Math.min(lineAmount, capAmount),
		Restores: restores,
		RestoreQuantity: restores ? restoreQuantity : 0,
		RestoreAmount: restores ? restoreAmount : 0,
	};
}

/** Texto do limite no diálogo "Vincular saldo", com o porquê quando a falta da entrega não vale. */
export function linkLimitText(limits: CoverageLinkLimits): string {
	const max = `Máximo nesta entrega: ${formatKg(limits.MaxQuantity)} kg e ${formatBrl(limits.MaxAmount)}.`;
	if (limits.Restores) {
		return `${max} Recompõe o vínculo estornado desta NF na entrega (${formatKg(limits.RestoreQuantity)} kg a recompor).`;
	}
	if (limits.LackQuantity === null || limits.LackAmount === null) {
		return `${max} A falta da entrega não é conhecida (sem apuração ou sem preço): vale o saldo da linha.`;
	}
	return max;
}

/** Entrega oferecida no "Vincular saldo", com o que falta de NF nela (null = desconhecido). */
export type CoverageLinkDelivery = FiscalCoverageDelivery & { LackQuantity: number; LackAmount: number };

/**
 * Entregas que o diálogo oferece: a entrega sem falta conhecida (Saldo zero ou negativo, já coberta) sai da lista; a de
 * falta desconhecida (sem apuração ou sem preço) fica, limitada só pelo saldo da linha. A falta parte do Saldo do
 * servidor, que conta só os vínculos ativos: um vínculo pendente de outra NF na mesma entrega não a reduz aqui.
 */
export function linkableCoverageDeliveries(
	line: FiscalCoverageLineBalance, deliveries: FiscalCoverageDelivery[]): CoverageLinkDelivery[] {
	return deliveries
		.map(d => {
			const limits = linkLimits(line, d);
			return { ...d, LackQuantity: limits.LackQuantity, LackAmount: limits.LackAmount };
		})
		.filter(d => (d.RestoresReversedLink && d.RestorableQuantity > QUANTITY_TOLERANCE) || d.LackQuantity === null || d.LackQuantity > QUANTITY_TOLERANCE);
}

/**
 * R$ do vínculo na proporção do SALDO da linha (conferência real de 21/12/2026, P2): saldo R$ × kg ÷ saldo kg, 2 casas;
 * o saldo inteiro em kg leva o saldo inteiro em R$ (o último vínculo fica com o centavo que sobrou). O servidor confere a
 * mesma conta (FiscalCoverageRules.ProportionalAmount), com 1 centavo de folga.
 */
function proportional(limits: CoverageLinkLimits, quantity: number): number {
	if (!(limits.LineQuantity > 0)) return 0;
	const q = round(quantity, 3);
	if (Math.abs(q - limits.LineQuantity) <= QUANTITY_TOLERANCE) return limits.LineAmount;
	return round(limits.LineAmount * q / limits.LineQuantity, 2);
}

/** R$ a pôr no campo quando o kg muda; null quando o kg digitado não é um número maior que zero (não mexe no R$). */
export function proportionalLinkAmount(limits: CoverageLinkLimits, quantityText: string): number {
	const quantity = parseBrNumber(quantityText);
	if (quantity === null || Number.isNaN(quantity) || !(quantity > 0)) return null;
	return proportional(limits, quantity);
}

/**
 * Sugestão ao escolher a entrega: o máximo em kg, reduzido ao que cabe no limite em R$ quando a falta em R$ é menor que a
 * proporção (preço do contrato menor que o da NF), e o R$ proporcional a esse kg.
 */
export function suggestLink(limits: CoverageLinkLimits): { Quantity: number; Amount: number } {
	let quantity = limits.MaxQuantity;
	if (limits.LineQuantity > 0 && limits.LineAmount > 0 && proportional(limits, quantity) > limits.MaxAmount) {
		quantity = Math.floor(limits.MaxAmount * limits.LineQuantity / limits.LineAmount * 1000) / 1000;
	}
	return { Quantity: quantity, Amount: Math.min(proportional(limits, quantity), limits.MaxAmount) };
}

/** Folga do R$ contra a proporção do kg: 1 centavo de arredondamento (a mesma do servidor). */
const AMOUNT_PROPORTION_TOLERANCE = 0.01;

/** "" quando kg e R$ digitados cabem nos limites; senão a mensagem para o usuário. */
export function validateLink(quantityText: string, amountText: string, limits: CoverageLinkLimits): string {
	const quantity = parseBrNumber(quantityText);
	const amount = parseBrNumber(amountText);
	if (Number.isNaN(quantity) || Number.isNaN(amount)) return "Número inválido: use o formato 1.234,56.";
	if (!(quantity > 0) || !(amount > 0)) return "Informe kg e valor maiores que zero.";

	// Ao recompor o vínculo estornado, a falta que vale é o maior entre a da entrega e o que há a recompor.
	const lackQuantity = effectiveLack(limits.LackQuantity, limits.Restores, limits.RestoreQuantity);
	const lackAmount = effectiveLack(limits.LackAmount, limits.Restores, limits.RestoreAmount);
	const lackLabel = limits.Restores
		? "do maior entre o que falta de NF na entrega e o vínculo estornado a recompor"
		: "do que falta de NF na entrega";
	if (lackQuantity !== null && lackQuantity <= QUANTITY_TOLERANCE) {
		return "Esta entrega não tem falta de NF a cobrir.";
	}

	const q = round(quantity, 3);
	const a = round(amount, 2);
	if (q > limits.LineQuantity) return `O kg passa do saldo da linha da NF (${formatKg(limits.LineQuantity)} kg).`;
	if (lackQuantity !== null && q > lackQuantity) {
		return `O kg passa ${lackLabel} (${formatKg(lackQuantity)} kg).`;
	}
	if (a > limits.LineAmount) return `O valor passa do saldo da linha da NF (${formatBrl(limits.LineAmount)}).`;
	if (lackAmount !== null && a > lackAmount) {
		return `O valor passa ${lackLabel} (${formatBrl(lackAmount)}).`;
	}
	const expected = proportional(limits, q);
	if (Math.abs(a - expected) > AMOUNT_PROPORTION_TOLERANCE + 1e-9) {
		return `O valor não corresponde a ${formatKg(q)} kg desta linha. Esperado: ${formatBrl(expected)}.`;
	}
	return "";
}

/* ------------------------------------------------------------------ */
/* Aviso antes de cancelar a NF (§8, RG10)                             */
/* ------------------------------------------------------------------ */

/** Espelho de NfeCancellationWarningDto. Vazio (sem texto, sem dependentes) com a cobertura desligada. */
export type NfeCancellationWarning = {
	AuthorizedAt: string;
	/** Horas completas desde a autorização; null sem NF-e autorizada. */
	HoursSinceAuthorization: number;
	DeadlineHours: number;
	PastDeadline: boolean;
	LoadShipped: boolean;
	LoadDischarged: boolean;
	Text: string;
	/** Já descritos pelo servidor: "devolução 000123 (Confirmada)". */
	Dependents: string[];
	/** Rateios de ajuste fiscal (complemento, devolução fiscal) que o cancelamento estorna; valores com sinal. */
	ReversedAdjustmentLinks: { Document: string; Quantity: number; Amount: number }[];
};

export function normalizeCancellationWarning(raw: unknown): NfeCancellationWarning {
	const envelope = raw && typeof raw === "object" ? (raw as { value?: unknown }).value : undefined;
	const pick = reader(envelope && typeof envelope === "object" && !Array.isArray(envelope) ? envelope : raw);
	const dependents = pick("Dependents");
	return {
		AuthorizedAt: toText(pick("AuthorizedAt")) || null,
		HoursSinceAuthorization: toNullableNumber(pick("HoursSinceAuthorization")),
		DeadlineHours: toNumber(pick("DeadlineHours")),
		PastDeadline: pick("PastDeadline") === true,
		LoadShipped: pick("LoadShipped") === true,
		LoadDischarged: pick("LoadDischarged") === true,
		Text: toText(pick("Text")),
		Dependents: Array.isArray(dependents) ? dependents.map(toText).filter(d => d !== "") : [],
		ReversedAdjustmentLinks: toList(pick("ReversedAdjustmentLinks"), raw => {
			const field = reader(raw);
			return { Document: toText(field("Document")), Quantity: toNumber(field("Quantity")), Amount: toNumber(field("Amount")) };
		}),
	};
}

/**
 * Linhas do aviso, na ordem: há quanto tempo foi autorizada (e se o prazo passou), se a mercadoria saiu ou foi
 * descarregada, o texto configurado e os dependentes. Sem aviso (cobertura desligada ou consulta falha): nenhuma.
 */
export function cancellationWarningLines(w: NfeCancellationWarning): string[] {
	if (!w) return [];
	const lines: string[] = [];

	if (w.HoursSinceAuthorization !== null && w.HoursSinceAuthorization !== undefined) {
		const elapsed = plural(w.HoursSinceAuthorization, "hora", "horas");
		const deadline = plural(w.DeadlineHours, "hora", "horas");
		lines.push(w.PastDeadline
			? `NF autorizada há ${elapsed}. O prazo regular é de ${deadline} e já passou.`
			: `NF autorizada há ${elapsed}. O prazo regular é de ${deadline}.`);
	}

	if (w.LoadDischarged) {
		lines.push("A mercadoria já foi descarregada.");
	} else if (w.LoadShipped) {
		lines.push("A mercadoria já saiu.");
	}

	if (w.Text) lines.push(w.Text);

	// GAC-1226: o cancelamento da entrega estorna os rateios de ajuste fiscal e o documento volta a "a ratear".
	if ((w.ReversedAdjustmentLinks?.length ?? 0) > 0) {
		const items = w.ReversedAdjustmentLinks
			.map(l => `${l.Document} (${formatKg(l.Quantity)} kg, ${formatBrl(l.Amount)})`).join("; ");
		lines.push(`Estes rateios de ajustes fiscais serão estornados e os documentos voltam a "a ratear": ${items}.`);
	}

	if (w.Dependents.length > 0) {
		lines.push(`Cancele antes os documentos dependentes: ${w.Dependents.join(", ")}.`);
	}
	return lines;
}

/** Dependentes vivos: o servidor recusa o cancelamento, então o botão de confirmar não habilita. */
export function cancellationBlocked(w: NfeCancellationWarning): boolean {
	return (w?.Dependents?.length ?? 0) > 0;
}

/**
 * Aviso de cancelamento do documento de saída. Cobertura desligada ou STANDALONE: nenhuma requisição além das opções já
 * guardadas. Falha da consulta: `null`, e o diálogo abre sem o aviso (avisa, não bloqueia; quem recusa é o servidor).
 */
export async function requestCancellationWarning(invoiceKey: string): Promise<NfeCancellationWarning> {
	const options = await requestFiscalCoverageOptions();
	if (!options.Enabled || !invoiceKey) return null;

	const result = await sendJson("GET", ServerRoutes.salesInvoicesGetCancellationWarning(invoiceKey));
	return result.ok ? normalizeCancellationWarning(result.data) : null;
}

