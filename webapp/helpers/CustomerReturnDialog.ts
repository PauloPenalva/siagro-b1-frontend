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
	CustomerReturnFormState, SignedAllocationRow, customerReturnCreateBody, customerReturnRemaining, invertingDeliveries,
	signedAllocationPayload, signedAllocationTotals, validateCustomerReturnAllocation, validateCustomerReturnForm,
} from "siagrob1/helpers/CustomerReturnHelpers";
import { adjustmentContractValueHelp, originInvoiceFilter, typedDocument } from "siagrob1/helpers/FiscalAdjustmentFormHelpers";
import { KgComplement, documentKg, lineKgFactor, localDateText, roundAmount, roundQuantity } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import {
	FiscalCoverageDelivery, FiscalCoverageSummary, formatBrl, formatKg, normalizeCoverage,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import RequestModel from "siagrob1/model/RequestModel";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { BranchInfo } from "siagrob1/types/BranchInfo";

/* ------------------------------------------------------------------ */
/* Lógica pura (testada em CustomerReturnDialog.qunit.ts)              */
/* ------------------------------------------------------------------ */

type Pair = { quantity: number; amount: number };

/** Linha do rateio com sinal + o que a tabela mostra. */
export interface CustomerReturnRow extends SignedAllocationRow {
	DocumentText: string;
	ContractCode: string;
	LoadCode: string;
}

/** Abertura de "Ratear" de uma devolução do cliente já registrada. */
export type CustomerReturnAllocateSeed = {
	key: string;
	/** Número da NF do cliente (ou do documento), para o título. */
	documentText: string;
	cardCode: string;
	cardName: string;
	/** kg e R$ da NF do cliente, em módulo: o rateio com sinal fecha em [−linha, 0]. */
	line: Pair;
	/** O que o documento já tem rateado (vínculos vigentes), COM sinal. */
	linked: Pair;
};

/**
 * Semente do "Ratear" de uma devolução do cliente, pelo resumo do documento (`FiscalCoverageForInvoice`): a linha da NF
 * em módulo (o resumo manda a devolução negativa) e o já rateado com o sinal do servidor, somados nas linhas. Sem resumo,
 * zeros (o servidor recusa o que não couber).
 */
export function customerReturnAllocateSeed(
	summary: FiscalCoverageSummary, doc: { key: string; documentText: string; cardCode: string; cardName: string },
): CustomerReturnAllocateSeed {
	const lines = summary?.LineBalances ?? [];
	const sum = (pick: (l: typeof lines[number]) => number) => lines.reduce((total, l) => total + (Number(pick(l)) || 0), 0);
	return {
		key: doc.key,
		documentText: doc.documentText ?? "",
		cardCode: doc.cardCode ?? "",
		cardName: doc.cardName ?? "",
		line: {
			quantity: roundQuantity(sum(l => Math.abs(l.LineQuantity))),
			amount: roundAmount(sum(l => Math.abs(l.LineAmount))),
		},
		linked: {
			quantity: roundQuantity(sum(l => l.LinkedQuantity)),
			amount: roundAmount(sum(l => l.LinkedAmount)),
		},
	};
}

function hasTyped(r: { Quantity: string; Amount: string }): boolean {
	return !!(r.Quantity ?? "").trim() || !!(r.Amount ?? "").trim();
}

function rowKey(r: { DeliveryItemKey: string; SalesContractKey: string }): string {
	return `${r.DeliveryItemKey}|${r.SalesContractKey}`;
}

/**
 * Linhas do rateio depois de "Buscar entregas": uma por (entrega, contrato), com o saldo COM sinal (Real − Fiscal); as
 * já digitadas ficam na frente, as vazias dão lugar ao resultado novo, e entrega × contrato não se repete.
 */
export function customerReturnRows(current: CustomerReturnRow[], deliveries: FiscalCoverageDelivery[]): CustomerReturnRow[] {
	const kept = (current ?? []).filter(hasTyped);
	const seen = new Set(kept.map(rowKey));
	const added: CustomerReturnRow[] = [];
	for (const d of deliveries ?? []) {
		if (seen.has(rowKey(d))) continue;
		seen.add(rowKey(d));
		const documentText = d.TaxDocumentNumber || d.InvoiceNumber || "";
		added.push({
			DeliveryItemKey: d.DeliveryItemKey,
			SalesContractKey: d.SalesContractKey,
			Label: [documentText && `NF ${documentText}`, d.ContractCode].filter(Boolean).join(" / ") || d.DeliveryItemKey,
			SignedBalanceQuantity: typeof d.BalanceQuantity === "number" ? d.BalanceQuantity : null,
			SignedBalanceAmount: typeof d.BalanceAmount === "number" ? d.BalanceAmount : null,
			Quantity: "",
			Amount: "",
			DocumentText: documentText,
			ContractCode: d.ContractCode ?? "",
			LoadCode: d.LoadCode ?? "",
		});
	}
	return [...kept, ...added];
}

/**
 * A linha da NF do cliente digitada, em kg e R$, para o rodapé e a conferência antes de registrar: sem NF citada
 * (`cited` falso) a quantidade já é kg; com ela, quantidade (3 casas) × fator de kg da unidade da linha, 3 casas meio
 * para o par como o servidor (`documentKg`); fator desconhecido = kg `null` (desconhecido, não zero). Ilegível, vazio
 * ou negativo = 0.
 */
export function customerReturnLineKg(
	quantityText: string, amountText: string, cited: boolean, factor: number,
): { quantity: number; amount: number } {
	const typed = typedDocument(quantityText, amountText);
	const quantity = typed.quantity > 0 ? typed.quantity : 0;
	const kg = cited ? documentKg(quantity, factor ?? undefined) : quantity;
	return { quantity: typeof kg === "number" ? kg : null, amount: typed.amount > 0 ? typed.amount : 0 };
}

/**
 * Linha para a conferência do rateio antes de registrar: kg desconhecido não limita — o limite em kg passa a ser o
 * próprio rateio (o servidor confere com o fator dele); R$ continua o digitado.
 */
export function customerReturnValidationLine(
	line: { quantity: number; amount: number }, rows: SignedAllocationRow[],
): Pair {
	if (line.quantity !== null) return line as Pair;
	const added = signedAllocationTotals(rows ?? []);
	return { quantity: Math.max(0, -added.quantity), amount: line.amount };
}

/** Texto "A ratear" do rodapé; sem kg conhecido avisa o porquê em vez de mostrar zero. */
export function customerReturnRemainingText(remaining: Pair, kgKnown: boolean): string {
	return `A ratear: ${kgKnown ? `${formatKg(remaining.quantity)} kg` : "kg desconhecido (sem fator de kg da unidade)"} · ${formatBrl(remaining.amount)}`;
}

/** Chave de acesso colada da DANFE (espaços, pontos, traços): só os dígitos. */
export function accessKeyDigits(value: string): string {
	return (value ?? "").replace(/\D/g, "");
}

/** O aviso de inversão (`invertingDeliveries`), uma frase por linha, para a confirmação. "" sem nenhuma. */
export function invertingLines(rows: SignedAllocationRow[]): string {
	return (rows ?? []).map(r => invertingDeliveries([r])).filter(Boolean).join("\n");
}

/* ------------------------------------------------------------------ */
/* Diálogo                                                             */
/* ------------------------------------------------------------------ */

export type CustomerReturnDialogHost = {
	controller: Controller;
	view: View;
	/** Registrada: a chave do documento criado. */
	onCreated?(key: string): void;
	/** Rateio gravado. */
	onAllocated?(key: string): void;
};

/** Abertura para registrar: só pré-preenche o cliente (o filtro da lista). */
export type CustomerReturnSeed = { cardCode?: string; cardName?: string };

type OriginLine = {
	Key: string; ItemCode: string; ItemText: string; Text: string; UnitOfMeasureCode: string; UsageCode: string; UsageName: string;
};

type SearchState = {
	SalesContractKey: string;
	SalesContractCode: string;
	CustomerContractNumber: string;
	TaxDocumentNumber: string;
	InvoiceNumber: string;
	LoadCode: string;
};

type DialogState = Omit<CustomerReturnFormState, "Rows"> & {
	Mode: "create" | "allocate";
	Title: string;
	CardName: string;
	BranchName: string;
	OriginText: string;
	Lines: OriginLine[];
	LineCount: number;
	/** Produto da linha citada (só leitura) ou o escolhido. */
	ItemName: string;
	UsageName: string;
	UnitOfMeasureCode: string;
	/** kg por unidade da linha citada; null = desconhecido (sem NF citada a quantidade já é kg). */
	KgFactor: number;
	MaxIssueDate: Date;
	DocumentKey: string;
	DocumentText: string;
	/** Ratear depois: a linha da NF (módulo) e o já rateado (com sinal), da semente. */
	LineQuantity: number;
	LineAmount: number;
	LinkedQuantity: number;
	LinkedAmount: number;
	LineText: string;
	Search: SearchState;
	SearchError: string;
	Rows: CustomerReturnRow[];
	TotalText: string;
	RemainingText: string;
	/** Rateio ilegível ou fora da NF: o rodapé mostra a recusa. */
	FooterError: string;
	Busy: boolean;
};

const FRAGMENT = "siagrob1.view.salesFiscalAdjustments.fragments.CustomerReturnDialog";
const MODEL = "customerReturn";
const ZERO: Pair = { quantity: 0, amount: 0 };

function emptySearch(): SearchState {
	return { SalesContractKey: "", SalesContractCode: "", CustomerContractNumber: "", TaxDocumentNumber: "", InvoiceNumber: "", LoadCode: "" };
}

function odataText(value: string): string {
	return `'${(value ?? "").replace(/'/g, "''")}'`;
}

/**
 * Devolução do cliente (GAC-1226 parte B, §5.1/§5.2): registra a NF de devolução que o CLIENTE emitiu (dados digitados,
 * NF de venda citada opcional) e rateia COM SINAL pelas entregas: negativo reduz o Fiscal da entrega, positivo devolve;
 * a soma fica entre −linha e 0. Também rateia depois uma devolução do cliente já registrada. No molde do
 * FiscalAdjustmentDialog: a tela dona cria uma instância com o host, chama `open()` / `openAllocate(seed)` e recebe
 * `onCreated(key)` / `onAllocated(key)`. O controlador do fragmento é esta classe; o modelo "customerReturn" fica na view.
 */
export default class CustomerReturnDialog {

	private _dialog: Dialog;
	private _inFlight = false;
	private _requestId = 0;
	private readonly _pending = new Set<number>();
	private readonly _complements = new Map<string, KgComplement>();
	private _lineToken = 0;
	private _dialogLoad: Promise<void> = null;

	constructor(private readonly host: CustomerReturnDialogHost) {
		host.view.setModel(new JSONModel({}), MODEL);
	}

	/** Registrar a NF de devolução do cliente. */
	async open(seed: CustomerReturnSeed = {}): Promise<void> {
		this.resetRequests();
		this.setState({
			...this.baseState("create"),
			Title: "Registrar devolução do cliente",
			CardCode: seed.cardCode ?? "",
			CardName: seed.cardName ?? "",
			IssueDate: localDateText(new Date()),
		});
		await this.ensureDialog();
		this.refreshFooter();
		this._dialog.open();
		await this.loadSessionBranch();
	}

	/** Ratear depois uma devolução do cliente: cabeçalho só leitura, entregas buscadas pelo documento. */
	async openAllocate(seed: CustomerReturnAllocateSeed): Promise<void> {
		this.resetRequests();
		this.setState({
			...this.baseState("allocate"),
			Title: `Ratear devolução do cliente ${seed.documentText ?? ""}`.trim(),
			CardCode: seed.cardCode ?? "",
			CardName: seed.cardName ?? "",
			DocumentKey: seed.key,
			DocumentText: seed.documentText ?? "",
			LineQuantity: seed.line.quantity,
			LineAmount: seed.line.amount,
			LinkedQuantity: seed.linked.quantity,
			LinkedAmount: seed.linked.amount,
			LineText: `${formatKg(seed.line.quantity)} kg · ${formatBrl(seed.line.amount)}`,
		});
		await this.ensureDialog();
		this.refreshFooter();
		this._dialog.open();
		await this.onSearch();
	}

	async onSave(): Promise<void> {
		if (this._inFlight) return;
		this._inFlight = true;
		try {
			if (this.state().Mode === "allocate") await this.allocate();
			else await this.create();
		} finally {
			this._inFlight = false;
		}
	}

	onCancel(): void {
		if (this._inFlight) return;
		this._dialog?.close();
	}

	onAfterClose(): void {
		this.resetRequests();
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
		// Outro cliente: NF citada, produto e o rateio do anterior não valem mais.
		this.clearOrigin();
		this.clearProduct();
		this.clearRows();
	}

	async onBranchValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "BranchsSelectDialog",
			["Code", "BranchName", "ShortName", "TaxId"]);
		if (!ctx) return;
		const code = ctx.getProperty("Code") as string;
		if (code === this.state().BranchCode) return;
		this.model().setProperty("/BranchCode", code);
		this.model().setProperty("/BranchName", ctx.getProperty("BranchName") as string);
		// A NF citada tem de ser da filial: escolhida em outra, sai (com o que veio dela).
		if (this.state().OriginInvoiceKey) {
			this._requestId++;
			this.clearOrigin();
			this.clearProduct();
			this.clearRows();
		}
	}

	async onOriginValueHelp(): Promise<void> {
		const s = this.state();
		if (!s.CardCode || !s.BranchCode) {
			MessageBox.warning("Escolha o cliente e a filial antes da NF citada.");
			return;
		}
		// Regras de NF citada do complemento (Normal, confirmada, com nota no SAP), do cliente e da filial.
		const filter = originInvoiceFilter("Complement", s.CardCode, `BranchCode eq ${odataText(s.BranchCode)}`);
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "FiscalAdjustmentOriginInvoicesSelectDialog",
			["InvoiceNumber", "TaxDocumentNumber"], [], undefined, filter);
		if (!ctx) return;
		const key = ctx.getProperty("Key") as string;
		const tax = ctx.getProperty("TaxDocumentNumber") as string;
		const number = ctx.getProperty("InvoiceNumber") as string;
		this.clearOrigin();
		this.clearProduct();
		this.clearRows();
		this.model().setProperty("/OriginInvoiceKey", key);
		this.model().setProperty("/OriginText", tax ? `NF ${tax} (documento ${number})` : number);
		await this.loadOriginLines(key);
	}

	/** Botão "Não citar NF": a NF, a linha e o que veio dela saem; volta a escolher produto e utilização. */
	onOriginClear(): void {
		this._requestId++;
		this.clearOrigin();
		this.clearProduct();
		this.clearRows();
	}

	onLineChange(): void {
		this.clearRows();
		this.applyLine();
	}

	async onItemValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "ItemsSelectDialog", ["ItemCode", "ItemName"], []);
		if (!ctx) return;
		const itemCode = ctx.getProperty("ItemCode") as string;
		if (itemCode === this.state().ItemCode) return;
		this.model().setProperty("/ItemCode", itemCode);
		this.model().setProperty("/ItemName", ctx.getProperty("ItemName") as string);
		// A busca sem NF citada é por cliente e produto: as entregas do produto anterior saem.
		this.clearRows();
	}

	async onUsageValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this.host.controller, "UsagesSelectDialog", ["Name"], []);
		if (!ctx) return;
		this.model().setProperty("/UsageCode", String(ctx.getProperty("Code")));
		this.model().setProperty("/UsageName", ctx.getProperty("Name") as string);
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

	/** "Buscar entregas": pelo documento (ratear depois), pela linha da NF citada, ou pelo cliente (+ produto). */
	async onSearch(): Promise<void> {
		const s = this.state();
		const body: Record<string, unknown> = {};
		if (s.Mode === "allocate") {
			body.Key = s.DocumentKey;
		} else if (s.OriginInvoiceKey) {
			if (!s.OriginItemKey) {
				MessageBox.warning("Escolha a linha da NF citada antes de buscar as entregas.");
				return;
			}
			body.OriginItemKey = s.OriginItemKey;
		} else if (s.CardCode) {
			body.CardCode = s.CardCode;
			if (s.ItemCode) body.ItemCode = s.ItemCode;
		} else {
			MessageBox.warning("Escolha o cliente antes de buscar as entregas.");
			return;
		}
		const search = s.Search ?? emptySearch();
		if (search.SalesContractKey) body.SalesContractKey = search.SalesContractKey;
		for (const name of ["CustomerContractNumber", "TaxDocumentNumber", "InvoiceNumber", "LoadCode"] as const) {
			const value = (search[name] ?? "").trim();
			if (value) body[name] = value;
		}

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
		this.model().setProperty("/Rows", customerReturnRows(this.state().Rows, deliveries));
		if (deliveries.length === 0) {
			this.model().setProperty("/SearchError", "Nenhuma entrega deste cliente com estes filtros.");
		}
		this.refreshFooter();
	}

	onClearRows(): void {
		this.model().setProperty("/Rows", (this.state().Rows ?? []).map(r => ({ ...r, Quantity: "", Amount: "" })));
		this.refreshFooter();
	}

	onRemoveRow(ev: Button$PressEvent): void {
		const row = ev.getSource().getBindingContext(MODEL)?.getObject() as CustomerReturnRow;
		if (!row) return;
		this.model().setProperty("/Rows", (this.state().Rows ?? []).filter(r => r !== row));
		this.refreshFooter();
	}

	/** kg/R$ de uma linha do rateio, ou quantidade/valor da NF: o rodapé se refaz. */
	onRowsChange(): void {
		this.refreshFooter();
	}

	private async create(): Promise<void> {
		const s = this.state();
		if (!s.CardCode) {
			MessageBox.warning("Escolha o cliente.");
			return;
		}
		if (!s.BranchCode) {
			MessageBox.warning("Escolha a filial.");
			return;
		}
		if (s.OriginInvoiceKey) {
			if (!s.OriginItemKey) {
				MessageBox.warning("Escolha a linha da NF citada.");
				return;
			}
			if (!s.UsageCode) {
				MessageBox.warning("A linha da NF citada não tem utilização: registre a devolução sem citar a NF.");
				return;
			}
		}
		const form = this.formState();
		// O formulário sem as linhas: a conferência do rateio é a de baixo, com a linha em kg (a NF citada pode ser em
		// outra unidade, e o helper compara a quantidade digitada direto com o kg do rateio).
		const formMessage = validateCustomerReturnForm({ ...form, Rows: [] });
		if (formMessage) {
			MessageBox.warning(formMessage);
			return;
		}
		const allocationMessage = validateCustomerReturnAllocation(this.lineForValidation(), ZERO, s.Rows ?? []);
		if (allocationMessage) {
			MessageBox.warning(allocationMessage);
			return;
		}
		if (!await this.confirmInverting(s.Rows)) return;

		this.model().setProperty("/Busy", true);
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsRegisterCustomerReturn, customerReturnCreateBody(form));
		this.model().setProperty("/Busy", false);
		if (!result.ok) {
			MessageBox.error(result.message);
			return;
		}
		const key = odataValue<string>(result.data);
		this._dialog.close();
		MessageToast.show("Devolução do cliente registrada.");
		this.host.onCreated?.(key);
	}

	private async allocate(): Promise<void> {
		const s = this.state();
		const rows = s.Rows ?? [];
		const message = validateCustomerReturnAllocation(this.seedLine(), this.seedLinked(), rows);
		if (message) {
			MessageBox.warning(message);
			return;
		}
		const payload = signedAllocationPayload(rows);
		if (payload.DeliveryItemKeys.length === 0) {
			MessageBox.warning("Informe kg ou R$ em ao menos uma entrega.");
			return;
		}
		if (!await this.confirmInverting(rows)) return;

		this.model().setProperty("/Busy", true);
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsAllocate, { Key: s.DocumentKey, ...payload });
		this.model().setProperty("/Busy", false);
		if (!result.ok) {
			MessageBox.error(result.message);
			return;
		}
		this._dialog.close();
		MessageToast.show("Rateio gravado.");
		this.host.onAllocated?.(s.DocumentKey);
	}

	/** Aviso de inversão de saldo: pergunta antes de gravar (uma frase por entrega). */
	private async confirmInverting(rows: SignedAllocationRow[]): Promise<boolean> {
		const lines = invertingLines(rows);
		if (!lines) return true;
		return confirmDialog(`${lines}\n\nGravar mesmo assim?`, this.state().Title);
	}

	/** O estado do formulário no formato dos helpers; chave só com dígitos. */
	private formState(): CustomerReturnFormState {
		const s = this.state();
		return {
			CardCode: s.CardCode, BranchCode: s.BranchCode, AccessKey: accessKeyDigits(s.AccessKey), Number: s.Number,
			Series: s.Series, IssueDate: s.IssueDate, OriginInvoiceKey: s.OriginInvoiceKey, OriginItemKey: s.OriginItemKey,
			ItemCode: s.ItemCode, UsageCode: s.UsageCode, Quantity: s.Quantity, Amount: s.Amount,
			TaxPayerComments: s.TaxPayerComments, Rows: s.Rows ?? [],
		};
	}

	/**
	 * A linha da NF digitada, em kg e R$, para o rodapé: sem NF citada a quantidade já é kg; com ela, quantidade × fator de
	 * kg da linha (null = fator desconhecido). Ilegível ou vazio = 0.
	 */
	private typedLine(): { quantity: number; amount: number } {
		const s = this.state();
		return customerReturnLineKg(s.Quantity, s.Amount, !!s.OriginInvoiceKey, s.KgFactor);
	}

	/** Linha para a conferência antes de registrar: kg desconhecido não limita (o servidor confere). */
	private lineForValidation(): Pair {
		return customerReturnValidationLine(this.typedLine(), this.state().Rows ?? []);
	}

	private seedLine(): Pair {
		const s = this.state();
		return { quantity: s.LineQuantity ?? 0, amount: s.LineAmount ?? 0 };
	}

	private seedLinked(): Pair {
		const s = this.state();
		return { quantity: s.LinkedQuantity ?? 0, amount: s.LinkedAmount ?? 0 };
	}

	/** Rodapé: total com sinal e o "a ratear" (customerReturnRemaining), recalculados a cada tecla. */
	private refreshFooter(): void {
		const s = this.state();
		const rows = s.Rows ?? [];
		// Só a leitura dos números (os limites, a recusa do Gravar mostra): "Quantidade inválida no rateio (...)".
		let unreadable = "";
		try {
			signedAllocationPayload(rows);
		} catch (e) {
			unreadable = (e as Error).message;
		}
		const total = signedAllocationTotals(rows);
		this.model().setProperty("/TotalText", `Total rateado: ${formatKg(total.quantity)} kg · ${formatBrl(total.amount)}`);

		let line: Pair;
		let linked: Pair;
		if (s.Mode === "allocate") {
			line = this.seedLine();
			linked = this.seedLinked();
		} else {
			const typed = this.typedLine();
			line = { quantity: typed.quantity ?? 0, amount: typed.amount };
			linked = ZERO;
		}
		const remaining = customerReturnRemaining(line, linked, rows);
		const kgKnown = s.Mode === "allocate" || this.typedLine().quantity !== null;
		this.model().setProperty("/RemainingText", customerReturnRemainingText(remaining, kgKnown));
		this.model().setProperty("/FooterError", unreadable);
	}

	/** Filial da sessão como padrão (editável). Falha: fica vazia e o usuário escolhe. */
	private async loadSessionBranch(): Promise<void> {
		const requestId = this._requestId;
		try {
			const info = await new RequestModel().get<BranchInfo>(ServerRoutes.getBranchInfo);
			if (requestId !== this._requestId || this.state().BranchCode || !info?.code) return;
			this.model().setProperty("/BranchCode", info.code);
			this.model().setProperty("/BranchName", info.branchName ?? "");
		} catch {
			// sem filial padrão
		}
	}

	/** Linhas da NF citada (OData, só o que o diálogo usa). Uma linha só: já fica escolhida. */
	private async loadOriginLines(invoiceKey: string): Promise<void> {
		const requestId = this.beginRequest();
		let lines: OriginLine[] = [];
		const binding = (this.host.view.getModel() as ODataModel)
			.bindList(`/SalesInvoices(${invoiceKey})/Items`, undefined, undefined, undefined, {
				$select: "Key,ItemCode,ItemName,Quantity,UnitOfMeasureCode,UsageCode,UsageName",
			});
		try {
			const contexts = await binding.requestContexts(0, 100);
			lines = contexts.map(ctx => {
				const o = ctx.getObject() as {
					Key: string; ItemCode: string; ItemName: string; Quantity: number | string; UnitOfMeasureCode: string;
					UsageCode: number; UsageName: string;
				};
				const itemText = `${o.ItemCode} - ${o.ItemName ?? ""}`;
				return {
					Key: o.Key,
					ItemCode: o.ItemCode,
					ItemText: itemText,
					UnitOfMeasureCode: o.UnitOfMeasureCode ?? "",
					UsageCode: typeof o.UsageCode === "number" ? String(o.UsageCode) : "",
					UsageName: o.UsageName ?? "",
					Text: `${itemText} (${formatKg(Number(o.Quantity))} ${o.UnitOfMeasureCode ?? ""})`,
				};
			});
		} catch {
			// O handler global do OData mostra a falha; sem linha, o Gravar pede a linha.
		} finally {
			binding.destroy();
			this.endRequest(requestId);
		}
		if (requestId !== this._requestId) return;
		// Itens antes da chave: o Select precisa dos itens para mostrar a escolhida.
		this.model().setProperty("/Lines", lines);
		this.model().setProperty("/LineCount", lines.length);
		this.model().setProperty("/OriginItemKey", lines.length === 1 ? lines[0].Key : "");
		this.applyLine();
	}

	/** Linha citada escolhida: produto, unidade e utilização vêm dela (só leitura). */
	private applyLine(): void {
		const s = this.state();
		const line = (s.Lines ?? []).find(l => l.Key === s.OriginItemKey);
		this.model().setProperty("/ItemCode", line?.ItemCode ?? "");
		this.model().setProperty("/ItemName", line?.ItemText ?? "");
		this.model().setProperty("/UnitOfMeasureCode", line?.UnitOfMeasureCode ?? "");
		this.model().setProperty("/UsageCode", line?.UsageCode ?? "");
		this.model().setProperty("/UsageName", line?.UsageName ?? "");
		this.applyKgFactor(line);
		this.refreshFooter();
	}

	private applyKgFactor(line: OriginLine): void {
		const token = ++this._lineToken;
		const known = lineKgFactor(line, this._complements.get(line?.ItemCode));
		this.model().setProperty("/KgFactor", known ?? null);
		if (!line || known !== undefined || this._complements.has(line.ItemCode)) return;
		void this.loadKgFactor(line, token);
	}

	private async loadKgFactor(line: OriginLine, token: number): Promise<void> {
		let complement: KgComplement = null;
		const func = (this.host.view.getModel() as ODataModel).bindContext(ServerRoutes.itemsGetComplement);
		try {
			func.setParameter("ItemCode", line.ItemCode);
			await func.invoke();
			const read = func.getBoundContext().getObject() as KgComplement;
			complement = read ? { ...read } : null;
		} catch {
			return; // fator desconhecido: o kg não limita aqui e o servidor julga
		} finally {
			func.destroy();
		}
		this._complements.set(line.ItemCode, complement ?? {});
		if (token !== this._lineToken) return;
		this.model().setProperty("/KgFactor", lineKgFactor(line, complement) ?? null);
		this.refreshFooter();
	}

	private clearOrigin(): void {
		this.model().setProperty("/OriginInvoiceKey", "");
		this.model().setProperty("/OriginText", "");
		this.model().setProperty("/OriginItemKey", "");
		this.model().setProperty("/Lines", []);
		this.model().setProperty("/LineCount", 0);
		this.model().setProperty("/KgFactor", null);
		this._lineToken++;
	}

	private clearProduct(): void {
		this.model().setProperty("/ItemCode", "");
		this.model().setProperty("/ItemName", "");
		this.model().setProperty("/UnitOfMeasureCode", "");
		this.model().setProperty("/UsageCode", "");
		this.model().setProperty("/UsageName", "");
	}

	private clearRows(): void {
		this.model().setProperty("/Rows", []);
		this.model().setProperty("/SearchError", "");
		this.refreshFooter();
	}

	private baseState(mode: "create" | "allocate"): DialogState {
		return {
			Mode: mode, Title: "",
			CardCode: "", CardName: "", BranchCode: "", BranchName: "", AccessKey: "", Number: "", Series: "", IssueDate: "",
			MaxIssueDate: new Date(),
			OriginInvoiceKey: "", OriginItemKey: "", OriginText: "", Lines: [], LineCount: 0,
			ItemCode: "", ItemName: "", UsageCode: "", UsageName: "", UnitOfMeasureCode: "", KgFactor: null,
			Quantity: "", Amount: "", TaxPayerComments: "",
			DocumentKey: "", DocumentText: "", LineQuantity: 0, LineAmount: 0, LinkedQuantity: 0, LinkedAmount: 0, LineText: "",
			Search: emptySearch(), SearchError: "", Rows: [], TotalText: "", RemainingText: "", FooterError: "", Busy: false,
		};
	}

	private beginRequest(): number {
		const id = ++this._requestId;
		this._pending.add(id);
		this.model().setProperty("/Busy", true);
		return id;
	}

	private endRequest(id: number): void {
		this._pending.delete(id);
		if (this._pending.size === 0) this.model().setProperty("/Busy", false);
	}

	private resetRequests(): void {
		this._requestId++;
		this._lineToken++;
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

	private ensureDialog(): Promise<void> {
		if (this._dialog && !this._dialog.isDestroyed()) return Promise.resolve();
		this._dialogLoad ??= this.loadDialog().finally(() => {
			this._dialogLoad = null;
		});
		return this._dialogLoad;
	}

	private async loadDialog(): Promise<void> {
		this._dialog = await Fragment.load({
			id: `${this.host.view.getId()}--customerReturn`,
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
