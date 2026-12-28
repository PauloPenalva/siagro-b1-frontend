import Dialog from "sap/m/Dialog";
import { ListBase$SelectionChangeEvent } from "sap/m/ListBase";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import Table from "sap/m/Table";
import Fragment from "sap/ui/core/Fragment";
import Controller from "sap/ui/core/mvc/Controller";
import View from "sap/ui/core/mvc/View";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import JSONModel from "sap/ui/model/json/JSONModel";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import {
	AccountingAdjustmentState, accountingAdjustmentBody, accountingAdjustmentSeed, accountingAdjustmentWarnings,
	canAdjustAccounting, validateAccountingAdjustment,
} from "siagrob1/helpers/AccountingAdjustmentHelpers";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import { odataCollection, sendJson } from "siagrob1/helpers/FetchHelpers";
import { adjustmentContractValueHelp } from "siagrob1/helpers/FiscalAdjustmentFormHelpers";
import {
	FiscalCoverageDelivery, FiscalCoverageOptions, formatBrl, formatKg, normalizeCoverage,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import ServerRoutes from "siagrob1/model/ServerRoutes";

/* ------------------------------------------------------------------ */
/* Lógica pura (testada em AccountingAdjustmentDialog.qunit.ts)        */
/* ------------------------------------------------------------------ */

/** Par entrega × contrato que o diálogo mostra na busca. */
export type AccountingAdjustmentPair = FiscalCoverageDelivery & {
	/** "NF 4567" (sem número fiscal, o do documento). */
	DocumentText: string;
};

/** Filtros da busca de entregas: os da parte A mais o produto. O código do contrato é só da tela. */
export type AccountingAdjustmentSearch = {
	ItemCode: string;
	ItemName: string;
	SalesContractKey: string;
	SalesContractCode: string;
	CustomerContractNumber: string;
	TaxDocumentNumber: string;
	InvoiceNumber: string;
	LoadCode: string;
};

/** O estado do ajuste (helpers da T12) mais o que a tela mostra do par escolhido. */
export type AccountingAdjustmentPairState = AccountingAdjustmentState & {
	/** "NF 4567 / CT-1"; "" sem par. */
	PairText: string;
	/** "Saldo: -500 kg · R$ -450,00"; "Saldo: desconhecido" sem saldo apurado. */
	BalanceText: string;
	/** Saldo numérico do par, com sinal (os avisos de `accountingAdjustmentWarnings`); null = desconhecido ou sem par. */
	BalanceQuantity: number;
	BalanceAmount: number;
};

/** Opções "tudo ligado": o filtro de par da busca olha só a entrega (a tela já conferiu chave e permissão). */
const PAIR_ONLY: FiscalCoverageOptions = {
	Enabled: true, AdvanceBillingEnabled: false, StartDate: null, CanManage: false, AdjustmentsEnabled: true,
	CanManageAdjustments: true, PurchaseEnabled: false, FutureDeliveryMotherUsageCode: null, FutureDeliveryRemittanceUsageCode: null,
};

export function emptyAccountingAdjustmentSearch(): AccountingAdjustmentSearch {
	return {
		ItemCode: "", ItemName: "", SalesContractKey: "", SalesContractCode: "", CustomerContractNumber: "",
		TaxDocumentNumber: "", InvoiceNumber: "", LoadCode: "",
	};
}

function documentText(d: FiscalCoverageDelivery): string {
	const number = d?.TaxDocumentNumber || d?.InvoiceNumber || "";
	return number ? `NF ${number}` : "";
}

function pairText(d: FiscalCoverageDelivery): string {
	if (!d) return "";
	return [documentText(d), d.ContractCode].filter(Boolean).join(" / ") || d.DeliveryItemKey;
}

function balanceText(d: FiscalCoverageDelivery): string {
	if (!d) return "";
	const quantity = typeof d.BalanceQuantity === "number" ? d.BalanceQuantity : null;
	const amount = typeof d.BalanceAmount === "number" ? d.BalanceAmount : null;
	if (quantity === null && amount === null) return "Saldo: desconhecido";
	const kg = quantity === null ? "kg desconhecido" : `${formatKg(quantity)} kg`;
	const money = amount === null ? "R$ desconhecido" : formatBrl(amount);
	return `Saldo: ${kg} · ${money}`;
}

/**
 * Estado do diálogo a partir do par escolhido: as chaves do par, kg e R$ propostos pelo saldo dele, com o sinal
 * (`accountingAdjustmentSeed`), e o motivo e a referência já digitados (trocar de par não os apaga). Sem par: tudo vazio
 * menos o digitado.
 */
export function accountingAdjustmentStateFor(
	pair: FiscalCoverageDelivery, typed: { Reason: string; AccountingReference: string },
): AccountingAdjustmentPairState {
	const seed = pair ? accountingAdjustmentSeed(pair) : { Quantity: "", Amount: "" };
	return {
		DeliveryItemKey: pair?.DeliveryItemKey ?? "",
		SalesContractKey: pair?.SalesContractKey ?? "",
		Quantity: seed.Quantity,
		Amount: seed.Amount,
		Reason: typed?.Reason ?? "",
		AccountingReference: typed?.AccountingReference ?? "",
		PairText: pairText(pair),
		BalanceText: balanceText(pair),
		BalanceQuantity: typeof pair?.BalanceQuantity === "number" ? pair.BalanceQuantity : null,
		BalanceAmount: typeof pair?.BalanceAmount === "number" ? pair.BalanceAmount : null,
	};
}

/**
 * Linhas da busca: uma por (entrega, contrato), só as que se podem ajustar (definitiva e com saldo, a regra de
 * `canAdjustAccounting`). O servidor já filtra com `OnlyFinalWithBalance`; aqui só não se repete nem se oferece o que
 * ele recusaria.
 */
export function accountingAdjustmentPairs(deliveries: FiscalCoverageDelivery[]): AccountingAdjustmentPair[] {
	const seen = new Set<string>();
	const pairs: AccountingAdjustmentPair[] = [];
	for (const d of deliveries ?? []) {
		const key = `${d.DeliveryItemKey}|${d.SalesContractKey}`;
		if (seen.has(key) || !canAdjustAccounting(d, PAIR_ONLY)) continue;
		seen.add(key);
		pairs.push({ ...d, DocumentText: documentText(d) });
	}
	return pairs;
}

/**
 * Visibilidade do botão de linha "Ajuste contábil" nas seções de cobertura: a regra de `canAdjustAccounting` pelas partes
 * do binding (valores puros; o binding do objeto inteiro não percebe a troca de uma propriedade).
 */
export function canAdjustAccountingRow(
	assessment: string, balanceQuantity: number, balanceAmount: number, adjustmentsEnabled: boolean,
	canManageAdjustments: boolean,
): boolean {
	return canAdjustAccounting(
		{ Assessment: assessment, BalanceQuantity: balanceQuantity, BalanceAmount: balanceAmount } as FiscalCoverageDelivery,
		{ ...PAIR_ONLY, AdjustmentsEnabled: adjustmentsEnabled === true, CanManageAdjustments: canManageAdjustments === true },
	);
}

/** Corpo de FiscalAdjustmentsSearchDeliveries: cliente, só entregas definitivas com saldo e os filtros preenchidos. */
export function accountingAdjustmentSearchBody(cardCode: string, search: AccountingAdjustmentSearch): Record<string, unknown> {
	const body: Record<string, unknown> = { CardCode: cardCode, OnlyFinalWithBalance: true };
	const s = search ?? emptyAccountingAdjustmentSearch();
	for (const name of ["ItemCode", "SalesContractKey", "CustomerContractNumber", "TaxDocumentNumber", "InvoiceNumber", "LoadCode"] as const) {
		const value = (s[name] ?? "").trim();
		if (value) body[name] = value;
	}
	return body;
}

/* ------------------------------------------------------------------ */
/* Diálogo                                                             */
/* ------------------------------------------------------------------ */

export type AccountingAdjustmentDialogHost = {
	controller: Controller;
	view: View;
	/** Gravado: a tela relê o que mostra (a seção ou a lista). */
	onCreated?(): void;
};

type DialogState = AccountingAdjustmentPairState & {
	/** "search": a tela avulsa busca o par; "pair": aberto de uma seção, já no par (só leitura). */
	Mode: "search" | "pair";
	CardCode: string;
	CardName: string;
	Search: AccountingAdjustmentSearch;
	SearchError: string;
	Pairs: AccountingAdjustmentPair[];
	Busy: boolean;
};

const FRAGMENT = "siagrob1.view.salesFiscalAdjustments.fragments.AccountingAdjustmentDialog";
const MODEL = "accountingAdjustment";
const TABLE_ID = "accountingAdjustmentPairsTable";

/**
 * Ajuste contábil (GAC-1226 parte B, §5.3): encerra a divergência DEFINITIVA de uma entrega num contrato registrando kg
 * e R$ (com o sinal do saldo), o motivo e a referência do lançamento contábil; é um vínculo sem documento fiscal. A tela
 * avulsa abre com a busca (`open`); as seções de cobertura abrem já no par (`openPair`). No molde do
 * CustomerReturnDialog: fragmento carregado uma vez por instância (dependente da view), modelo "accountingAdjustment" na
 * view dona, `onCreated()` depois de gravar.
 */
export default class AccountingAdjustmentDialog {

	private _dialog: Dialog;
	private _inFlight = false;
	private _requestId = 0;
	private _dialogLoad: Promise<void> = null;

	constructor(private readonly host: AccountingAdjustmentDialogHost) {
		host.view.setModel(new JSONModel({}), MODEL);
	}

	/** Tela avulsa: escolher cliente, buscar entregas definitivas com saldo e escolher o par. */
	async open(seed: { cardCode?: string; cardName?: string } = {}): Promise<void> {
		this._requestId++;
		this.model().setData({
			...this.baseState("search"),
			CardCode: seed.cardCode ?? "",
			CardName: seed.cardName ?? "",
		});
		await this.ensureDialog();
		this.clearSelection();
		this._dialog.open();
	}

	/** Seção de cobertura: já no par, kg e R$ do saldo dele. */
	async openPair(delivery: FiscalCoverageDelivery): Promise<void> {
		this._requestId++;
		this.model().setData({
			...this.baseState("pair"),
			...accountingAdjustmentStateFor(delivery, null),
		});
		await this.ensureDialog();
		this._dialog.open();
	}

	async onSave(): Promise<void> {
		if (this._inFlight) return;
		// Antes da confirmação: um duplo clique não abre duas (o mesmo molde do CustomerReturnDialog.onSave).
		this._inFlight = true;
		try {
			await this.save();
		} finally {
			this.model().setProperty("/Busy", false);
			this._inFlight = false;
		}
	}

	private async save(): Promise<void> {
		const s = this.state();
		if (!s.DeliveryItemKey || !s.SalesContractKey) {
			MessageBox.warning("Escolha a entrega.");
			return;
		}
		const message = validateAccountingAdjustment(s);
		if (message) {
			MessageBox.warning(message);
			return;
		}
		// O servidor não confere sinal nem tamanho contra o saldo (por desenho): o diálogo avisa e pede confirmação.
		const warnings = accountingAdjustmentWarnings(s, s);
		if (warnings.length > 0 && !await confirmDialog(`${warnings.join("\n")}\n\nGravar mesmo assim?`, "Ajuste contábil")) return;

		this.model().setProperty("/Busy", true);
		const result = await sendJson("POST", ServerRoutes.fiscalAccountingAdjustmentsCreate, accountingAdjustmentBody(s));
		if (!result.ok) {
			MessageBox.error(result.message);
			return;
		}
		this._dialog.close();
		MessageToast.show("Ajuste contábil gravado.");
		this.host.onCreated?.();
	}

	onCancel(): void {
		if (this._inFlight) return;
		this._dialog?.close();
	}

	onAfterClose(): void {
		this._requestId++;
	}

	async onCustomerValueHelp(): Promise<void> {
		// Com os inativos (includeInactive): o ajuste contábil fecha entregas antigas, de clientes que já podem estar
		// inativos no SAP. Só neste diálogo; o da devolução do cliente segue só com os ativos.
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "CostumersSelectDialog",
			["CardCode", "CardName", "CardFName"], [new Filter("CardType", FilterOperator.EQ, "C")], undefined, undefined, true);
		if (!ctx) return;
		const cardCode = ctx.getProperty("CardCode") as string;
		if (cardCode === this.state().CardCode) return;
		// Busca do cliente anterior ainda a caminho: a resposta dela não pode encher /Pairs.
		this._requestId++;
		this.model().setProperty("/Busy", false);
		this.model().setProperty("/CardCode", cardCode);
		this.model().setProperty("/CardName", ctx.getProperty("CardName") as string);
		// Outro cliente: as entregas e o par do anterior não valem mais.
		this.clearPairs();
	}

	async onItemValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "ItemsSelectDialog", ["ItemCode", "ItemName"], []);
		if (!ctx) return;
		this.model().setProperty("/Search/ItemCode", ctx.getProperty("ItemCode") as string);
		this.model().setProperty("/Search/ItemName", ctx.getProperty("ItemName") as string);
	}

	/** Botão "Limpar produto" (não o ícone do Input, que com valueHelpOnly também abre o value help): código e nome. */
	onItemClear(): void {
		this.model().setProperty("/Search/ItemCode", "");
		this.model().setProperty("/Search/ItemName", "");
	}

	async onContractValueHelp(): Promise<void> {
		const help = adjustmentContractValueHelp(this.state().CardCode);
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "SalesContractsSelectDialog",
			["Code", "CardName"], help.filters, undefined, help.staticFilter);
		if (!ctx) return;
		this.model().setProperty("/Search/SalesContractKey", ctx.getProperty("Key") as string);
		this.model().setProperty("/Search/SalesContractCode", ctx.getProperty("Code") as string);
	}

	/** Botão "Limpar contrato": chave e código juntos (a busca não filtra por um contrato que não aparece). */
	onContractClear(): void {
		this.model().setProperty("/Search/SalesContractKey", "");
		this.model().setProperty("/Search/SalesContractCode", "");
	}

	/** "Buscar entregas": as definitivas com saldo do cliente, pelos filtros. A recusa do servidor fica na faixa. */
	async onSearch(): Promise<void> {
		const s = this.state();
		if (!s.CardCode) {
			MessageBox.warning("Escolha o cliente antes de buscar as entregas.");
			return;
		}
		const requestId = ++this._requestId;
		this.model().setProperty("/Busy", true);
		this.model().setProperty("/SearchError", "");
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsSearchDeliveries,
			accountingAdjustmentSearchBody(s.CardCode, s.Search));
		if (requestId !== this._requestId) return;
		this.model().setProperty("/Busy", false);
		this.clearPairs();
		if (!result.ok) {
			// Ex.: "Há entregas definitivas demais deste cliente para listar: ..." — os filtros seguem editáveis.
			this.model().setProperty("/SearchError", result.message);
			return;
		}
		const pairs = accountingAdjustmentPairs(normalizeCoverage({ Deliveries: odataCollection<unknown>(result.data) }).Deliveries);
		this.model().setProperty("/Pairs", pairs);
		if (pairs.length === 0) {
			this.model().setProperty("/SearchError", "Nenhuma entrega definitiva com saldo deste cliente com estes filtros.");
		}
	}

	/** Par escolhido: kg e R$ propostos pelo saldo dele; motivo e referência ficam. */
	onPairSelect(ev: ListBase$SelectionChangeEvent): void {
		const pair = ev.getParameter("listItem")?.getBindingContext(MODEL)?.getObject() as AccountingAdjustmentPair;
		if (!pair) return;
		this.applyPair(pair);
	}

	private applyPair(pair: FiscalCoverageDelivery): void {
		const s = this.state();
		const next = accountingAdjustmentStateFor(pair, { Reason: s.Reason, AccountingReference: s.AccountingReference });
		for (const [name, value] of Object.entries(next)) {
			this.model().setProperty(`/${name}`, value);
		}
	}

	private clearPairs(): void {
		this.model().setProperty("/Pairs", []);
		this.model().setProperty("/SearchError", "");
		this.applyPair(null);
		this.clearSelection();
	}

	/** A seleção do sap.m.Table é lembrada pelo caminho (/Pairs/0): resultado novo começa sem par escolhido. */
	private clearSelection(): void {
		(Fragment.byId(this.fragmentId(), TABLE_ID) as Table)?.removeSelections(true);
	}

	private baseState(mode: "search" | "pair"): DialogState {
		return {
			Mode: mode,
			...accountingAdjustmentStateFor(null, null),
			CardCode: "", CardName: "",
			Search: emptyAccountingAdjustmentSearch(),
			SearchError: "",
			Pairs: [],
			Busy: false,
		};
	}

	private state(): DialogState {
		return this.model().getData() as DialogState;
	}

	private model(): JSONModel {
		return this.host.view.getModel(MODEL) as JSONModel;
	}

	private fragmentId(): string {
		return `${this.host.view.getId()}--accountingAdjustment`;
	}

	private ensureDialog(): Promise<void> {
		if (this._dialog && !this._dialog.isDestroyed()) return Promise.resolve();
		this._dialogLoad ??= this.loadDialog().finally(() => {
			this._dialogLoad = null;
		});
		return this._dialogLoad;
	}

	private async loadDialog(): Promise<void> {
		this._dialog = await Fragment.load({
			id: this.fragmentId(),
			name: FRAGMENT,
			controller: this as unknown as Controller,
		}) as unknown as Dialog;
		this.host.view.addDependent(this._dialog);
		this._dialog.setEscapeHandler((handlers: { resolve: () => void; reject: () => void }) => {
			if (this._inFlight) handlers.reject();
			else handlers.resolve();
		});
	}
}
