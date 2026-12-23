import Log from "sap/base/Log";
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
	AdjustmentEditorRow, AdjustmentFormState, adjustmentAllocateRequest, adjustmentCreateRequest, allocateValueOnly,
	PaymentConditionChoice, adjustmentContractValueHelp, allocationSummary, editorRows, fillFromBalance, kgEditable, originInvoiceFilter, originStillQualifies,
	paymentConditionChoices, seededQuantity,
} from "siagrob1/helpers/FiscalAdjustmentFormHelpers";
import { AdjustmentType, KgComplement, ProposalCap, adjustmentTypeText, documentTotals, kgFactor, overBalanceWarning, proposalPlan } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import { FiscalCoverageDelivery, formatBrl, formatKg, normalizeCoverage, parseBrNumber } from "siagrob1/helpers/FiscalCoverageHelpers";
import { loadPaymentConditionOptions } from "siagrob1/helpers/SapOptions";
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
	/**
	 * Quantidade sugerida, SEMPRE em kg (ex.: o saldo da carga). Só vira a quantidade do documento se a linha citada for
	 * em KG; em outra unidade o campo fica vazio e uma nota mostra o kg (seededQuantity). O usuário digita na unidade
	 * da linha.
	 */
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
	/**
	 * Documento só de valor, quando quem abre sabe (o resumo do documento traz `LineBalances[].ValueOnly`). Ausente:
	 * complemento sem kg a ratear é tratado como só valor (allocateValueOnly).
	 */
	valueOnly?: boolean;
};

type OriginLine = { Key: string; ItemCode: string; Text: string; UnitOfMeasureCode: string; ItemText: string; UnitPrice: number };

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
	/** NF citada emitida pelo Siagro (esboço no SAP, não de terceiro); null = desconhecido (veio do seed). */
	OriginIssuedBySiagro: boolean;
	/** O kg do rateio é digitável (kgEditable). */
	KgEditable: boolean;
	/** kg sugerido pelo seed e o texto que ele pôs na quantidade (para saber se o usuário mexeu). */
	SeedQuantity: number;
	SeedQuantityText: string;
	/** A proposta de rateio ainda é a do seed (ninguém mexeu nas linhas): muda junto com o documento. */
	Proposing: boolean;
	/** Saldo da carga (kg e R$ em módulo) que a proposta não ultrapassa; null = sem saldo a limitar. */
	SeedBalanceQuantity: number;
	SeedBalanceAmount: number;
	/** Entregas do seed da carga: voltam às linhas quando a NF é escolhida no value help (carga com várias NFs). */
	SeedDeliveries: FiscalCoverageDelivery[];
	SeedRestore: boolean;
	/** Nota ao lado da quantidade (seed em kg com linha em outra unidade). */
	QuantityNote: string;
	Lines: OriginLine[];
	LineText: string;
	UsageName: string;
	/** Itens do Select da condição (SAP), o vazio primeiro ("a da NF citada"). Carregados antes de abrir. */
	PaymentConditionOptions: PaymentConditionChoice[];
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
	/** Leituras em andamento (linhas da NF, busca de entregas): o "ocupado" segue o conjunto, não a última. */
	private readonly _pending = new Set<number>();

	constructor(private readonly host: FiscalAdjustmentDialogHost) {
		host.view.setModel(new JSONModel({}), MODEL);
	}

	/** Emitir: complemento ou devolução fiscal citando uma NF. */
	async open(seed: FiscalAdjustmentSeed): Promise<void> {
		const type = seed.type;
		// Itens do Select antes da chave: a lista entra no mesmo setData, já pronta (senão o Select renderiza vazio).
		const paymentConditions = type === "Complement" ? await this.paymentConditionItems() : paymentConditionChoices(null);
		this.resetRequests();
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
			KgEditable: kgEditable(type, valueOnly),
			QuantityText: valueOnly ? "" : numberText(seed.quantity, 3),
			SeedQuantity: seed.quantity > 0 ? seed.quantity : null,
			SeedQuantityText: numberText(seed.quantity, 3),
			AmountText: type === "Complement" ? numberText(seed.amount, 2) : "",
			PaymentConditionOptions: paymentConditions,
			Rows: rows,
			Proposing: seed.propose === true,
			SeedBalanceQuantity: seed.propose && typeof seed.quantity === "number" ? seed.quantity : null,
			SeedBalanceAmount: seed.propose && typeof seed.amount === "number" ? seed.amount : null,
			SeedDeliveries: seed.propose ? seed.deliveries ?? [] : [],
			// Carga com várias NFs: as linhas voltam (e a proposta se refaz) quando a NF é escolhida.
			SeedRestore: seed.propose === true && !!seed.originFilter && !seed.originInvoiceKey,
		});
		this.refreshProposal();
		await this.ensureDialog();
		this.refreshFooter();
		this._dialog.open();
		if (seed.originInvoiceKey) await this.loadOriginLines(seed.originInvoiceKey, seed.originItemKey);
	}

	/** Ratear depois: o teto é o que o documento ainda tem a ratear. */
	async openAllocate(seed: FiscalAdjustmentAllocateSeed): Promise<void> {
		this.resetRequests();
		const valueOnly = allocateValueOnly(seed.type, seed.valueOnly, seed.remainingQuantity);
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
			ValueOnly: valueOnly,
			KgEditable: kgEditable(seed.type, valueOnly),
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

	/** Não fecha enquanto emite/rateia: o resultado ainda vai chegar (Esc também, pelo escapeHandler). */
	onCancel(): void {
		if (this._inFlight) return;
		this._dialog?.close();
	}

	onAfterClose(): void {
		this.resetRequests();
	}

	/**
	 * Troca o tipo do documento a emitir (para quem hospeda e oferece a troca). A NF citada que não serve ao tipo novo
	 * (devolução fiscal exige NF emitida pelo Siagro) é largada; o value help seguinte já filtra pelo tipo novo.
	 */
	changeType(type: AdjustmentType): void {
		const s = this.state();
		if (s.Mode !== "create" || s.Type === type) return;
		const valueOnly = type === "Complement" && s.ValueOnly === true;
		this.model().setProperty("/Type", type);
		this.model().setProperty("/TypeText", adjustmentTypeText(type));
		this.model().setProperty("/Title", type === "Complement" ? "Novo complemento" : "Nova devolução fiscal");
		this.model().setProperty("/ValueOnly", valueOnly);
		this.model().setProperty("/KgEditable", kgEditable(type, valueOnly));
		if (s.OriginInvoiceKey && !s.OriginLocked && !originStillQualifies(type, s.OriginIssuedBySiagro)) {
			this.clearOrigin();
			this.model().setProperty("/Rows", []);
		} else {
			this.model().setProperty("/CommentsPlaceholder", this.commentsPlaceholder(type, ""));
		}
		// As linhas foram calculadas para o sinal do tipo anterior: não se propõe de novo, o usuário busca as entregas.
		this.model().setProperty("/Proposing", false);
		this.model().setProperty("/SeedRestore", false);
		this.model().setProperty("/Rows", []);
		this.refreshFooter();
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
		const filter = originInvoiceFilter(s.Type, s.CardCode, s.OriginFilter);
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "FiscalAdjustmentOriginInvoicesSelectDialog",
			["InvoiceNumber", "TaxDocumentNumber"], [], undefined, filter);
		if (!ctx) return;
		const key = ctx.getProperty("Key") as string;
		const tax = ctx.getProperty("TaxDocumentNumber") as string;
		const number = ctx.getProperty("InvoiceNumber") as string;
		this.clearOrigin();
		this.model().setProperty("/OriginInvoiceKey", key);
		this.model().setProperty("/OriginText", tax ? `NF ${tax} (documento ${number})` : number);
		this.model().setProperty("/OriginIssuedBySiagro",
			ctx.getProperty("SapDraftEntry") !== null && ctx.getProperty("SapDraftEntry") !== undefined
			&& ctx.getProperty("TaxDocumentIssuedByThirdParty") !== true);
		this.model().setProperty("/CommentsPlaceholder", this.commentsPlaceholder(this.state().Type, tax || number));
		// As entregas buscadas eram da NF anterior (a busca é por linha da NF citada): recomeça o rateio. Carga com
		// várias NFs: as entregas do seed voltam e a proposta se refaz quando a linha for aplicada.
		const restore = s.SeedRestore === true;
		this.model().setProperty("/Rows", restore ? editorRows([], s.SeedDeliveries ?? [], s.Type) : []);
		this.model().setProperty("/Proposing", restore);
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

	/** Condições já lidas do SAP nesta instância; falha não fica guardada (a próxima abertura tenta de novo). */
	private _paymentConditions: PaymentConditionChoice[] = null;

	/**
	 * Condições de pagamento do SAP (o diálogo só existe em SAPB1, onde `/PaymentConditions` responde 400): a mesma
	 * function do complemento fiscal do contrato. Falhou: só "a da NF citada" e um aviso no log; emitir não fica preso.
	 */
	private async paymentConditionItems(): Promise<PaymentConditionChoice[]> {
		if (this._paymentConditions) return this._paymentConditions;
		const loaded = await loadPaymentConditionOptions();
		if (!loaded.ok) {
			Log.warning(`Condições de pagamento do SAP não lidas: ${loaded.message}`, undefined, "siagrob1.helpers.FiscalAdjustmentDialog");
			return paymentConditionChoices(null);
		}
		this._paymentConditions = paymentConditionChoices(loaded.options);
		return this._paymentConditions;
	}

	async onContractValueHelp(): Promise<void> {
		// Aprovado ou encerrado; cliente vazio não herda o filtro da abertura anterior (adjustmentContractValueHelp).
		const help = adjustmentContractValueHelp(this.state().CardCode);
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "SalesContractsSelectDialog",
			["Code", "CardName"], help.filters, undefined, help.staticFilter);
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

		this.model().setProperty("/Proposing", false);
		const requestId = this.beginRequest();
		this.model().setProperty("/SearchError", "");
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsSearchDeliveries, body);
		this.endRequest(requestId);
		if (requestId !== this._requestId) return;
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
		this.model().setProperty("/Rows", fillFromBalance(s.Rows, !kgEditable(s.Type, s.ValueOnly), this.currentPlan().cap));
		this.refreshFooter();
	}

	onClearRows(): void {
		this.model().setProperty("/Proposing", false);
		this.model().setProperty("/Rows", (this.state().Rows ?? []).map(r => ({ ...r, Quantity: "", Amount: "" })));
		this.refreshFooter();
	}

	onRemoveRow(ev: Button$PressEvent): void {
		const row = ev.getSource().getBindingContext(MODEL)?.getObject() as AdjustmentEditorRow;
		if (!row) return;
		this.model().setProperty("/Proposing", false);
		this.model().setProperty("/Rows", (this.state().Rows ?? []).filter(r => r !== row));
		this.refreshFooter();
	}

	/** Só valor: o kg do rateio some (o servidor recusa kg em documento só de valor). */
	onValueOnlyChange(): void {
		const s = this.state();
		this.model().setProperty("/KgEditable", kgEditable(s.Type, s.ValueOnly));
		if (s.ValueOnly === true) {
			this.model().setProperty("/QuantityText", "");
			this.model().setProperty("/Rows", (s.Rows ?? []).map(r => ({ ...r, Quantity: "" })));
		}
		this.refreshProposal();
		this.refreshFooter();
	}

	/** Edição de uma linha do rateio: a proposta deixa de ser do sistema e não se refaz mais. */
	onRowsChange(): void {
		this.model().setProperty("/Proposing", false);
		this.refreshFooter();
	}

	/** Quantidade ou valor do documento mudou: a proposta (se ainda for a do sistema) se refaz dentro do novo teto. */
	onDocumentChange(): void {
		this.refreshProposal();
		this.refreshFooter();
	}

	/** Decisão pura (proposalPlan) com o que o formulário descreve agora: teto vigente e se a proposta se refaz. */
	private currentPlan(): { cap: ProposalCap; recompute: boolean } {
		const s = this.state();
		const line = (s.Lines ?? []).find(l => l.Key === s.OriginItemKey);
		const quantity = parseBrNumber(s.QuantityText);
		const amount = parseBrNumber(s.AmountText);
		return proposalPlan({
			mode: s.Mode,
			proposing: s.Proposing === true,
			type: s.Type,
			valueOnly: !kgEditable(s.Type, s.ValueOnly),
			quantity: Number.isFinite(quantity) ? quantity : undefined,
			amount: Number.isFinite(amount) ? amount : undefined,
			unitPrice: line?.UnitPrice,
			kgFactor: s.KgFactor ?? undefined,
			balanceQuantity: s.SeedBalanceQuantity ?? undefined,
			balanceAmount: s.SeedBalanceAmount ?? undefined,
			remainingQuantity: s.RemainingQuantity,
			remainingAmount: s.RemainingAmount,
		});
	}

	/** Refaz a proposta do seed pelo documento atual (tipo, linha citada, quantidade, valor, unidade). */
	private refreshProposal(): void {
		const s = this.state();
		const plan = this.currentPlan();
		if (!plan.recompute) return;
		const cleared = (s.Rows ?? []).map(r => ({ ...r, Quantity: "", Amount: "" }));
		this.model().setProperty("/Rows", fillFromBalance(cleared, !kgEditable(s.Type, s.ValueOnly), plan.cap));
	}

	/** Complementos de produto já lidos (item → complemento): o fator de kg da UM comercial não muda durante o diálogo. */
	private readonly _complements = new Map<string, KgComplement>();
	/** Identifica a linha citada vigente: a leitura do fator de uma linha superada é descartada. */
	private _lineToken = 0;

	/** kg por unidade da linha: já certo para KG/vazio e para item lido; senão lê o complemento do produto (uma vez). */
	private applyKgFactor(line: OriginLine): void {
		const token = ++this._lineToken;
		const known = kgFactor(line?.UnitOfMeasureCode, this._complements.get(line?.ItemCode));
		this.model().setProperty("/KgFactor", known ?? null);
		if (!line || known !== undefined || this._complements.has(line.ItemCode)) return;
		void this.loadKgFactor(line, token);
	}

	private async loadKgFactor(line: OriginLine, token: number): Promise<void> {
		let complement: KgComplement = null;
		try {
			const func = (this.host.view.getModel() as ODataModel).bindContext(ServerRoutes.itemsGetComplement);
			func.setParameter("ItemCode", line.ItemCode);
			await func.invoke();
			complement = (func.getBoundContext().getObject() as KgComplement) ?? null;
		} catch {
			return; // fator desconhecido: a proposta não limita o kg e o servidor julga
		}
		this._complements.set(line.ItemCode, complement ?? {});
		if (token !== this._lineToken) return;
		this.model().setProperty("/KgFactor", kgFactor(line.UnitOfMeasureCode, complement) ?? null);
		this.refreshProposal();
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
		const requestId = this.beginRequest();
		let lines: OriginLine[] = [];
		// Binding só de leitura: destruído depois de ler, para não ficar preso ao modelo a cada NF escolhida.
		const binding = (this.host.view.getModel() as ODataModel)
			.bindList(`/SalesInvoices(${invoiceKey})/Items`, undefined, undefined, undefined, {
				$select: "Key,ItemCode,ItemName,Quantity,UnitOfMeasureCode,UnitPrice",
			});
		try {
			const contexts = await binding.requestContexts(0, 100);
			lines = contexts.map(ctx => {
				const o = ctx.getObject() as { Key: string; ItemCode: string; ItemName: string; Quantity: number | string; UnitOfMeasureCode: string; UnitPrice: number | string };
				const itemText = `${o.ItemCode} - ${o.ItemName ?? ""}`;
				return {
					Key: o.Key,
					ItemCode: o.ItemCode,
					UnitOfMeasureCode: o.UnitOfMeasureCode,
					UnitPrice: Number(o.UnitPrice),
					ItemText: itemText,
					Text: `${itemText} (${formatKg(Number(o.Quantity))} ${o.UnitOfMeasureCode})`,
				};
			});
		} catch {
			// O handler global de mensagens do OData mostra a falha; a NF fica sem linha (o servidor recusa ao emitir).
		} finally {
			binding.destroy();
			this.endRequest(requestId);
		}
		if (requestId !== this._requestId) return;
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
		this.model().setProperty("/UnitPrice", line && Number.isFinite(line.UnitPrice) ? line.UnitPrice : null);
		this.applyKgFactor(line);
		if (s.Mode === "create") {
			// O seed vem em kg: só fica na quantidade se a linha for KG (veja seededQuantity).
			const seeded = seededQuantity(s.SeedQuantity, s.SeedQuantityText, line?.UnitOfMeasureCode ?? "", s.QuantityText);
			this.model().setProperty("/QuantityText", seeded.quantityText);
			this.model().setProperty("/QuantityNote", seeded.note);
		}
		this.refreshProposal();
		this.refreshFooter();
	}

	private clearOrigin(): void {
		this.model().setProperty("/OriginInvoiceKey", "");
		this.model().setProperty("/OriginText", "");
		this.model().setProperty("/OriginIssuedBySiagro", null);
		this.model().setProperty("/OriginItemKey", "");
		this.model().setProperty("/Lines", []);
		this.model().setProperty("/LineCount", 0);
		this.model().setProperty("/LineText", "");
		this.model().setProperty("/QuantityNote", "");
		this.model().setProperty("/UnitOfMeasureCode", "");
		this.model().setProperty("/UnitPrice", null);
		this.model().setProperty("/KgFactor", null);
		this._lineToken++;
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
			const typedQuantity = parseBrNumber(s.QuantityText);
			const typedAmount = parseBrNumber(s.AmountText);
			// Mesmo documento da validação antes de Emitir; teto desconhecido (sem preço/fator, número ilegível) sai do rodapé.
			const totals = documentTotals({
				type: s.Type, valueOnly: !kgEditable(s.Type, s.ValueOnly),
				quantity: Number.isFinite(typedQuantity) ? typedQuantity : undefined,
				amount: Number.isFinite(typedAmount) ? typedAmount : undefined,
				unitPrice: s.UnitPrice, kgFactor: s.KgFactor ?? undefined,
			});
			quantity = totals.quantity;
			amount = totals.amount;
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
			OriginIssuedBySiagro: null, KgEditable: type !== "Complement",
			SeedQuantity: null, SeedQuantityText: "", QuantityNote: "",
			Proposing: false, SeedBalanceQuantity: null, SeedBalanceAmount: null, SeedDeliveries: [], SeedRestore: false, UnitPrice: null, KgFactor: null,
			OriginItemKey: "", Lines: [], LineCount: 0, LineText: "", UnitOfMeasureCode: "",
			UsageCode: "", UsageName: "", ValueOnly: type === "Complement", QuantityText: "", AmountText: "",
			PaymentConditionCode: "", PaymentConditionOptions: [], TaxPayerComments: "",
			CommentsPlaceholder: this.commentsPlaceholder(type, ""), ShipmentLoadKey: "",
			DocumentKey: "", DocumentText: "", RemainingQuantity: 0, RemainingAmount: 0, RemainingText: "",
			Search: emptySearch(), SearchError: "", Rows: [], Summary: "", Warning: "", Busy: false,
		};
	}

	/** Nova leitura: entra no conjunto e liga o "ocupado". */
	private beginRequest(): number {
		const id = ++this._requestId;
		this._pending.add(id);
		this.model().setProperty("/Busy", true);
		return id;
	}

	/** Fim de leitura (também da superada): sai do conjunto; o "ocupado" só desliga quando não sobra nenhuma. */
	private endRequest(id: number): void {
		this._pending.delete(id);
		if (this._pending.size === 0) this.model().setProperty("/Busy", false);
	}

	/** Reabrir/fechar: respostas pendentes passam a ser descartadas e não mexem mais no "ocupado". */
	private resetRequests(): void {
		this._requestId++;
		this._pending.clear();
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
		// Esc não fecha enquanto emite/rateia (o botão Cancelar também respeita a trava).
		this._dialog.setEscapeHandler((handlers: { resolve: () => void; reject: () => void }) => {
			if (this._inFlight) handlers.reject();
			else handlers.resolve();
		});
	}
}
