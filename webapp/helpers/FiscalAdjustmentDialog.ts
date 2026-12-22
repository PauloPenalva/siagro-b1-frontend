import { Button$PressEvent } from "sap/m/Button";
import Dialog from "sap/m/Dialog";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import Fragment from "sap/ui/core/Fragment";
import Controller from "sap/ui/core/mvc/Controller";
import View from "sap/ui/core/mvc/View";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import JSONModel from "sap/ui/model/json/JSONModel";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import { odataCollection, odataValue, sendJson } from "siagrob1/helpers/FetchHelpers";
import {
	AdjustmentEditorRow, AdjustmentFormState, adjustmentAllocateRequest, adjustmentCreateRequest, allocationSummary,
	editorRows, fillFromBalance,
} from "siagrob1/helpers/FiscalAdjustmentFormHelpers";
import { AdjustmentType, adjustmentTypeText, overBalanceWarning } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import { FiscalCoverageDelivery, formatBrl, formatKg, normalizeCoverage, parseBrNumber } from "siagrob1/helpers/FiscalCoverageHelpers";
import ServerRoutes from "siagrob1/model/ServerRoutes";

/** Quem hospeda o diálogo: a tela avulsa, a carga (Tarefa 14) ou o detalhe do documento (Tarefa 15). */
export type FiscalAdjustmentDialogHost = {
	/** Dono dos value helps (TableSelectDialog por view). */
	controller: Controller;
	view: View;
	/** Emitido com sucesso: a chave do documento de saída criado (o detalhe dele transmite a NF-e). */
	onCreated?(key: string): void;
	/** Rateio gravado com sucesso. */
	onAllocated?(key: string): void;
};

/**
 * Abertura para emitir. Só `type` é obrigatório; o resto pré-preenche (a carga manda NF, quantidade, valor e as
 * entregas dela com saldo).
 */
export type FiscalAdjustmentSeed = {
	type: AdjustmentType;
	cardCode?: string;
	cardName?: string;
	originInvoiceKey?: string;
	/** Texto da NF citada no campo (número fiscal ou do documento). */
	originText?: string;
	/** Cliente e NF fixos (a carga escolhe a NF entre as dela). */
	lockOrigin?: boolean;
	originItemKey?: string;
	/** $filter extra do value help da NF citada (ex.: `ShipmentLoadKey eq <guid>`). */
	originFilter?: string;
	/** Emitir pela carga: vai no pedido (o servidor dispensa a permissão de ajustes). */
	shipmentLoadKey?: string;
	quantity?: number;
	amount?: number;
	valueOnly?: boolean;
	usageCode?: number;
	usageName?: string;
	/** Entregas já conhecidas (as da carga): viram as linhas do rateio. */
	deliveries?: FiscalCoverageDelivery[];
	/** Preencher as linhas com o saldo do tipo ao abrir. */
	propose?: boolean;
};

/** Abertura para ratear depois um documento já emitido. */
export type FiscalAdjustmentAllocateSeed = {
	key: string;
	type: AdjustmentType;
	/** Número do documento/NF, para o título. */
	documentText: string;
	cardCode?: string;
	cardName?: string;
	remainingQuantity: number;
	remainingAmount: number;
};

type OriginLine = { Key: string; Text: string; UnitOfMeasureCode: string; ItemText: string };

type SearchState = {
	SalesContractKey: string;
	SalesContractCode: string;
	CustomerContractNumber: string;
	TaxDocumentNumber: string;
	InvoiceNumber: string;
	LoadCode: string;
};

type DialogState = AdjustmentFormState & {
	Mode: "create" | "allocate";
	Title: string;
	TypeText: string;
	CardCode: string;
	CardName: string;
	OriginText: string;
	OriginLocked: boolean;
	OriginFilter: string;
	Lines: OriginLine[];
	LineText: string;
	UsageName: string;
	PaymentConditionName: string;
	CommentsPlaceholder: string;
	DocumentKey: string;
	DocumentText: string;
	RemainingQuantity: number;
	RemainingAmount: number;
	RemainingText: string;
	Search: SearchState;
	SearchError: string;
	Rows: AdjustmentEditorRow[];
	Summary: string;
	Warning: string;
	Busy: boolean;
};

const FRAGMENT = "siagrob1.view.salesFiscalAdjustments.fragments.AdjustmentDialog";
const MODEL = "adjustment";

function emptySearch(): SearchState {
	return { SalesContractKey: "", SalesContractCode: "", CustomerContractNumber: "", TaxDocumentNumber: "", InvoiceNumber: "", LoadCode: "" };
}

function numberText(value: number, decimals: number): string {
	return typeof value === "number" && value > 0
		? value.toLocaleString("pt-BR", { minimumFractionDigits: decimals === 2 ? 2 : 0, maximumFractionDigits: decimals })
		: "";
}

function quote(value: string): string {
	return `'${(value ?? "").replace(/'/g, "''")}'`;
}

/**
 * Diálogo de ajuste fiscal de venda (GAC-1226 parte A, §9): emite Complemento ou Devolução fiscal citando uma NF de
 * venda e rateia em kg e R$ pelas entregas; ou rateia depois um documento já emitido. No molde do
 * ShipmentBillingDialog: a tela dona cria uma instância com o host, chama `open(seed)` / `openAllocate(seed)` e recebe
 * `onCreated(key)` / `onAllocated(key)`. O controlador do fragmento é esta classe (handlers `.onX` do XML); o modelo
 * "adjustment" fica na view dona.
 */
export default class FiscalAdjustmentDialog {

	private _dialog: Dialog;
	/** Trava de reentrância de emitir/ratear: setada antes do primeiro await. */
	private _inFlight = false;
	/** Descarta resposta atrasada (linhas da NF, busca de entregas) depois de outra escolha ou de reabrir. */
	private _requestId = 0;

	constructor(private readonly host: FiscalAdjustmentDialogHost) {
		host.view.setModel(new JSONModel({}), MODEL);
	}

	/** Emitir: complemento ou devolução fiscal citando uma NF. */
	async open(seed: FiscalAdjustmentSeed): Promise<void> {
		this._requestId++;
		const type = seed.type;
		const valueOnly = type === "Complement" && (seed.valueOnly ?? !(seed.quantity > 0));
		const rows = editorRows([], seed.deliveries ?? [], type);
		this.setState({
			...this.baseState("create", type),
			Title: type === "Complement" ? "Novo complemento" : "Nova devolução fiscal",
			CardCode: seed.cardCode ?? "",
			CardName: seed.cardName ?? "",
			OriginInvoiceKey: seed.originInvoiceKey ?? "",
			OriginText: seed.originText ?? "",
			OriginLocked: seed.lockOrigin === true,
			OriginFilter: seed.originFilter ?? "",
			OriginItemKey: seed.originItemKey ?? "",
			ShipmentLoadKey: seed.shipmentLoadKey ?? "",
			UsageCode: typeof seed.usageCode === "number" ? String(seed.usageCode) : "",
			UsageName: seed.usageName ?? "",
			ValueOnly: valueOnly,
			QuantityText: valueOnly ? "" : numberText(seed.quantity, 3),
			AmountText: type === "Complement" ? numberText(seed.amount, 2) : "",
			Rows: seed.propose ? fillFromBalance(rows, valueOnly) : rows,
		});
		await this.ensureDialog();
		this.refreshFooter();
		this._dialog.open();
		if (seed.originInvoiceKey) await this.loadOriginLines(seed.originInvoiceKey, seed.originItemKey);
	}

	/** Ratear depois: o teto é o que o documento ainda tem a ratear. */
	async openAllocate(seed: FiscalAdjustmentAllocateSeed): Promise<void> {
		this._requestId++;
		this.setState({
			...this.baseState("allocate", seed.type),
			Title: `Ratear ${adjustmentTypeText(seed.type).toLowerCase()} ${seed.documentText ?? ""}`.trim(),
			CardCode: seed.cardCode ?? "",
			CardName: seed.cardName ?? "",
			DocumentKey: seed.key,
			DocumentText: seed.documentText ?? "",
			RemainingQuantity: seed.remainingQuantity,
			RemainingAmount: seed.remainingAmount,
			RemainingText: `${formatKg(seed.remainingQuantity)} kg · ${formatBrl(seed.remainingAmount)}`,
		});
		await this.ensureDialog();
		this.refreshFooter();
		this._dialog.open();
		await this.onSearch();
	}

	/** Emite ou rateia, conforme o modo. */
	async onSave(): Promise<void> {
		if (this._inFlight) return;
		this._inFlight = true;
		try {
			if (this.state().Mode === "allocate") {
				await this.allocate();
			} else {
				await this.create();
			}
		} finally {
			this._inFlight = false;
		}
	}

	onCancel(): void {
		this._dialog?.close();
	}

	onAfterClose(): void {
		this._requestId++;
	}

	async onCustomerValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "CostumersSelectDialog",
			["CardCode", "CardName", "CardFName"], [new Filter("CardType", FilterOperator.EQ, "C")]);
		if (!ctx) return;
		const cardCode = ctx.getProperty("CardCode") as string;
		if (cardCode === this.state().CardCode) return;
		this._requestId++;
		this.model().setProperty("/CardCode", cardCode);
		this.model().setProperty("/CardName", ctx.getProperty("CardName") as string);
		// Outro cliente: a NF, a linha e as entregas do anterior não valem mais.
		this.clearOrigin();
		this.model().setProperty("/Rows", []);
		this.model().setProperty("/Search", emptySearch());
		this.refreshFooter();
	}

	async onOriginValueHelp(): Promise<void> {
		const s = this.state();
		if (!s.CardCode) {
			MessageBox.warning("Escolha o cliente antes da NF citada.");
			return;
		}
		const filter = [
			"InvoiceType eq 'Normal'",
			"InvoiceStatus ne 'Cancelled'",
			"SapDocEntry ne null",
			`CardCode eq ${quote(s.CardCode)}`,
			s.OriginFilter ? `(${s.OriginFilter})` : "",
		].filter(Boolean).join(" and ");
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "FiscalAdjustmentOriginInvoicesSelectDialog",
			["InvoiceNumber", "TaxDocumentNumber"], [], undefined, filter);
		if (!ctx) return;
		const key = ctx.getProperty("Key") as string;
		const tax = ctx.getProperty("TaxDocumentNumber") as string;
		const number = ctx.getProperty("InvoiceNumber") as string;
		this.clearOrigin();
		this.model().setProperty("/OriginInvoiceKey", key);
		this.model().setProperty("/OriginText", tax ? `NF ${tax} (documento ${number})` : number);
		this.model().setProperty("/CommentsPlaceholder", this.commentsPlaceholder(this.state().Type, tax || number));
		// As entregas buscadas eram da NF anterior (a busca é por linha da NF citada): recomeça o rateio.
		this.model().setProperty("/Rows", []);
		await this.loadOriginLines(key);
	}

	onLineChange(): void {
		this.applyLine();
	}

	async onUsageValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "UsagesSelectDialog", ["Name"], []);
		if (!ctx) return;
		this.model().setProperty("/UsageCode", String(ctx.getProperty("Code")));
		this.model().setProperty("/UsageName", ctx.getProperty("Name") as string);
	}

	async onPaymentConditionValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "PaymentConditionsSelectDialog", ["Name"], []);
		if (!ctx) return;
		this.model().setProperty("/PaymentConditionCode", String(ctx.getProperty("Code")));
		this.model().setProperty("/PaymentConditionName", ctx.getProperty("Name") as string);
	}

	/** Limpar (ícone do Input) volta à condição da NF citada. */
	onPaymentConditionChange(): void {
		if (!this.state().PaymentConditionCode) this.model().setProperty("/PaymentConditionName", "");
	}

	async onContractValueHelp(): Promise<void> {
		const cardCode = this.state().CardCode;
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "SalesContractsSelectDialog",
			["Code", "CardName"], cardCode ? [new Filter("CardCode", FilterOperator.EQ, cardCode)] : []);
		if (!ctx) return;
		this.model().setProperty("/Search/SalesContractKey", ctx.getProperty("Key") as string);
		this.model().setProperty("/Search/SalesContractCode", ctx.getProperty("Code") as string);
	}

	/** Limpar o contrato (ícone do Input) tira o filtro. */
	onContractChange(): void {
		if (!this.state().Search?.SalesContractCode) this.model().setProperty("/Search/SalesContractKey", "");
	}

	/** "Buscar entregas": do documento (ratear depois) ou da linha da NF citada (emitir). */
	async onSearch(): Promise<void> {
		const s = this.state();
		const body: Record<string, unknown> = {};
		if (s.Mode === "allocate") {
			body.Key = s.DocumentKey;
		} else if (s.OriginItemKey) {
			body.OriginItemKey = s.OriginItemKey;
		} else {
			MessageBox.warning("Escolha a NF citada (e a linha) antes de buscar as entregas.");
			return;
		}
		const search = s.Search ?? emptySearch();
		if (search.SalesContractKey) body.SalesContractKey = search.SalesContractKey;
		for (const name of ["CustomerContractNumber", "TaxDocumentNumber", "InvoiceNumber", "LoadCode"] as const) {
			const value = (search[name] ?? "").trim();
			if (value) body[name] = value;
		}

		const requestId = ++this._requestId;
		this.model().setProperty("/Busy", true);
		this.model().setProperty("/SearchError", "");
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsSearchDeliveries, body);
		if (requestId !== this._requestId) return;
		this.model().setProperty("/Busy", false);
		if (!result.ok) {
			this.model().setProperty("/SearchError", result.message);
			return;
		}
		const deliveries = normalizeCoverage({ Deliveries: odataCollection<unknown>(result.data) }).Deliveries;
		this.model().setProperty("/Rows", editorRows(this.state().Rows, deliveries, s.Type));
		if (deliveries.length === 0) {
			this.model().setProperty("/SearchError", "Nenhuma entrega deste cliente com estes filtros.");
		}
		this.refreshFooter();
	}

	onFillFromBalance(): void {
		const s = this.state();
		this.model().setProperty("/Rows", fillFromBalance(s.Rows, s.Type === "Complement" && s.ValueOnly === true));
		this.refreshFooter();
	}

	onClearRows(): void {
		this.model().setProperty("/Rows", (this.state().Rows ?? []).map(r => ({ ...r, Quantity: "", Amount: "" })));
		this.refreshFooter();
	}

	onRemoveRow(ev: Button$PressEvent): void {
		const row = ev.getSource().getBindingContext(MODEL)?.getObject() as AdjustmentEditorRow;
		if (!row) return;
		this.model().setProperty("/Rows", (this.state().Rows ?? []).filter(r => r !== row));
		this.refreshFooter();
	}

	/** Só valor: o kg do rateio some (o servidor recusa kg em documento só de valor). */
	onValueOnlyChange(): void {
		const s = this.state();
		if (s.ValueOnly === true) {
			this.model().setProperty("/QuantityText", "");
			this.model().setProperty("/Rows", (s.Rows ?? []).map(r => ({ ...r, Quantity: "" })));
		}
		this.refreshFooter();
	}

	onRowsChange(): void {
		this.refreshFooter();
	}

	private async create(): Promise<void> {
		const s = this.state();
		const request = adjustmentCreateRequest(s);
		if (request.message) {
			MessageBox.warning(request.message);
			return;
		}
		const typeText = adjustmentTypeText(s.Type).toLowerCase();
		const allocated = Array.isArray(request.body.DeliveryItemKeys);
		const ok = await confirmDialog(
			`Emitir ${typeText} citando ${s.OriginText}? O documento é criado já confirmado e vai ao SAP como esboço; `
			+ "a NF-e se transmite no detalhe do documento."
			+ (allocated ? "" : " Sem rateio: rateie depois em \"Ajustes fiscais de venda\"."),
			s.Title);
		if (!ok) return;

		this.model().setProperty("/Busy", true);
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsCreate, request.body);
		this.model().setProperty("/Busy", false);
		if (!result.ok) {
			MessageBox.error(result.message);
			return;
		}
		const key = odataValue<string>(result.data);
		this._dialog.close();
		MessageToast.show(s.Type === "Complement" ? "Complemento emitido." : "Devolução fiscal emitida.");
		this.host.onCreated?.(key);
	}

	private async allocate(): Promise<void> {
		const s = this.state();
		const request = adjustmentAllocateRequest(s.DocumentKey, s.Type, s.RemainingQuantity, s.RemainingAmount, s.Rows);
		if (request.message) {
			MessageBox.warning(request.message);
			return;
		}
		this.model().setProperty("/Busy", true);
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsAllocate, request.body);
		this.model().setProperty("/Busy", false);
		if (!result.ok) {
			MessageBox.error(result.message);
			return;
		}
		this._dialog.close();
		MessageToast.show("Rateio gravado.");
		this.host.onAllocated?.(s.DocumentKey);
	}

	/** Linhas da NF citada (OData, só o que o diálogo usa). Uma linha só: já fica escolhida. */
	private async loadOriginLines(invoiceKey: string, preferredItemKey?: string): Promise<void> {
		const requestId = ++this._requestId;
		this.model().setProperty("/Busy", true);
		let lines: OriginLine[] = [];
		try {
			const contexts = await (this.host.view.getModel() as ODataModel)
				.bindList(`/SalesInvoices(${invoiceKey})/Items`, undefined, undefined, undefined, {
					$select: "Key,ItemCode,ItemName,Quantity,UnitOfMeasureCode",
				})
				.requestContexts(0, 100);
			lines = contexts.map(ctx => {
				const o = ctx.getObject() as { Key: string; ItemCode: string; ItemName: string; Quantity: number | string; UnitOfMeasureCode: string };
				const itemText = `${o.ItemCode} - ${o.ItemName ?? ""}`;
				return {
					Key: o.Key,
					UnitOfMeasureCode: o.UnitOfMeasureCode,
					ItemText: itemText,
					Text: `${itemText} (${formatKg(Number(o.Quantity))} ${o.UnitOfMeasureCode})`,
				};
			});
		} catch {
			// O handler global de mensagens do OData mostra a falha; a NF fica sem linha (o servidor recusa ao emitir).
		}
		if (requestId !== this._requestId) return;
		this.model().setProperty("/Busy", false);
		// Itens antes da chave: o Select precisa dos itens para mostrar a escolhida.
		this.model().setProperty("/Lines", lines);
		this.model().setProperty("/LineCount", lines.length);
		const chosen = lines.find(l => l.Key === preferredItemKey) ?? (lines.length === 1 ? lines[0] : null);
		this.model().setProperty("/OriginItemKey", chosen?.Key ?? "");
		this.applyLine();
	}

	private applyLine(): void {
		const s = this.state();
		const line = (s.Lines ?? []).find(l => l.Key === s.OriginItemKey);
		this.model().setProperty("/UnitOfMeasureCode", line?.UnitOfMeasureCode ?? "");
		this.model().setProperty("/LineText", line?.Text ?? "");
		this.refreshFooter();
	}

	private clearOrigin(): void {
		this.model().setProperty("/OriginInvoiceKey", "");
		this.model().setProperty("/OriginText", "");
		this.model().setProperty("/OriginItemKey", "");
		this.model().setProperty("/Lines", []);
		this.model().setProperty("/LineCount", 0);
		this.model().setProperty("/LineText", "");
		this.model().setProperty("/UnitOfMeasureCode", "");
		this.model().setProperty("/CommentsPlaceholder", this.commentsPlaceholder(this.state().Type, ""));
	}

	/** Rodapé: total rateado × documento (ou × o que falta ratear) e o aviso de saldo invertido. */
	private refreshFooter(): void {
		const s = this.state();
		let quantity: number;
		let amount: number;
		if (s.Mode === "allocate") {
			quantity = s.RemainingQuantity;
			amount = s.RemainingAmount;
		} else {
			const valueOnly = s.Type === "Complement" && s.ValueOnly === true;
			const typedQuantity = parseBrNumber(s.QuantityText) ?? 0;
			const typedAmount = parseBrNumber(s.AmountText) ?? 0;
			const kg = (s.UnitOfMeasureCode ?? "").trim().toUpperCase() === "KG";
			// Teto desconhecido (outra unidade, número ilegível) sai do rodapé: quem confere é o servidor.
			quantity = valueOnly ? 0 : kg && Number.isFinite(typedQuantity) ? typedQuantity : undefined;
			amount = s.Type === "Complement" && Number.isFinite(typedAmount) ? typedAmount : undefined;
		}
		this.model().setProperty("/Summary", allocationSummary(s.Rows ?? [], quantity, amount));
		let warning: string = null;
		try {
			warning = overBalanceWarning(s.Rows ?? []);
		} catch {
			warning = null;
		}
		this.model().setProperty("/Warning", warning ?? "");
	}

	private commentsPlaceholder(type: AdjustmentType, number: string): string {
		const n = number || "…";
		return type === "Complement"
			? `Vazio = COMPLEMENTO PARA PAGAMENTO REFERENTE A NOTA FISCAL Nº ${n}`
			: `Vazio = DEVOLUÇÃO SIMBÓLICA REFERENTE A NOTA FISCAL Nº ${n}`;
	}

	private baseState(mode: "create" | "allocate", type: AdjustmentType): DialogState {
		return {
			Mode: mode, Title: "", Type: type, TypeText: adjustmentTypeText(type),
			CardCode: "", CardName: "", OriginInvoiceKey: "", OriginText: "", OriginLocked: false, OriginFilter: "",
			OriginItemKey: "", Lines: [], LineCount: 0, LineText: "", UnitOfMeasureCode: "",
			UsageCode: "", UsageName: "", ValueOnly: type === "Complement", QuantityText: "", AmountText: "",
			PaymentConditionCode: "", PaymentConditionName: "", TaxPayerComments: "",
			CommentsPlaceholder: this.commentsPlaceholder(type, ""), ShipmentLoadKey: "",
			DocumentKey: "", DocumentText: "", RemainingQuantity: 0, RemainingAmount: 0, RemainingText: "",
			Search: emptySearch(), SearchError: "", Rows: [], Summary: "", Warning: "", Busy: false,
		};
	}

	private setState(state: DialogState): void {
		this.model().setData(state);
	}

	private state(): DialogState {
		return this.model().getData() as DialogState;
	}

	private model(): JSONModel {
		return this.host.view.getModel(MODEL) as JSONModel;
	}

	private async ensureDialog(): Promise<void> {
		if (this._dialog && !this._dialog.isDestroyed()) return;
		this._dialog = await Fragment.load({
			id: `${this.host.view.getId()}--fiscalAdjustment`,
			name: FRAGMENT,
			controller: this as unknown as Controller,
		}) as unknown as Dialog;
		this.host.view.addDependent(this._dialog);
	}
}
