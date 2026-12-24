import { RowActionItem$PressEvent } from "sap/ui/table/RowActionItem";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import JSONModel from "sap/ui/model/json/JSONModel";
import CommonController from "siagrob1/controller/common/CommonController";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { odataCollection, sendJson } from "siagrob1/helpers/FetchHelpers";
import MessageBox from "sap/m/MessageBox";
import CustomerReturnDialog, { customerReturnAllocateSeed } from "siagrob1/helpers/CustomerReturnDialog";
import AccountingAdjustmentDialog from "siagrob1/helpers/AccountingAdjustmentDialog";
import FiscalAdjustmentDialog from "siagrob1/helpers/FiscalAdjustmentDialog";
import {
	AdjustmentListRow, adjustmentContractValueHelp, adjustmentListBlockMessage, canAllocateAdjustment, normalizeAdjustmentRow,
} from "siagrob1/helpers/FiscalAdjustmentFormHelpers";
import { AdjustmentType, adjustmentListPayload } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import {
	COVERAGE_OFF, FiscalCoverageOptions, cachedFiscalCoverageOptions, normalizeCoverage, requestFiscalCoverageOptions,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import ServerRoutes from "siagrob1/model/ServerRoutes";

type ListRow = AdjustmentListRow & { CanAllocate: boolean };

type AdjustmentFilter = {
	CardCode: string;
	CardName: string;
	SalesContractKey: string;
	SalesContractCode: string;
	CustomerContractNumber: string;
	Status: string;
	DateFrom: string;
	DateTo: string;
	OnlyUnallocated: boolean;
};


/**
 * Ajustes fiscais de venda (GAC-1226 parte A, §9.2): lista Complementos e Devoluções fiscais com o saldo a ratear, emite
 * um novo citando uma NF e rateia depois. A lista exige FISCAL_ADJUSTMENT_MANAGE (ou ADMIN): sem ela, só a faixa com a
 * recusa. "Novo" exige também a chave "Ajustes fiscais" ligada; ratear depois, só a permissão.
 *
 * @namespace siagrob1.controller.salesFiscalAdjustments
 */
export default class Main extends CommonController {

	private _adjustment: FiscalAdjustmentDialog;
	/** Devolução do cliente (parte B): registrar e ratear com sinal. */
	private _customerReturn: CustomerReturnDialog;
	/** Ajuste contábil (parte B): vínculo sem documento numa entrega definitiva com saldo. */
	private _accountingAdjustment: AccountingAdjustmentDialog;
	/** Descarta a resposta de uma busca quando outra (ou outra entrada na rota) já começou. */
	private _searchId = 0;
	/** A leitura das opções falhou (diferente de "sem permissão"). */
	private _optionsFailed = false;

	onInit(): void {
		this.getView().setModel(new JSONModel(Main.emptyList()), "list");
		this.getView().setModel(new JSONModel({ ...COVERAGE_OFF }), "options");
		this.createFilterModel(Main.emptyFilter());
		this._adjustment = new FiscalAdjustmentDialog({
			controller: this,
			view: this.getView(),
			onCreated: key => this.navTo("salesInvoicesDetail", { id: key }),
			onAllocated: () => void this.onSearch(),
		});
		this._customerReturn = new CustomerReturnDialog({
			controller: this,
			view: this.getView(),
			onCreated: key => this.navTo("salesInvoicesDetail", { id: key }),
			onAllocated: () => void this.onSearch(),
		});
		this._accountingAdjustment = new AccountingAdjustmentDialog({
			controller: this,
			view: this.getView(),
			// A lista é de documentos (o ajuste contábil não tem): relida como depois das outras ações.
			onCreated: () => void this.onSearch(),
		});
		this.getRouter().getRoute("salesFiscalAdjustments").attachPatternMatched(() => void this.onRouteMatched());
	}

	private static emptyList(): { Rows: ListRow[]; Error: string; Busy: boolean } {
		return { Rows: [], Error: "", Busy: false };
	}

	private static emptyFilter(): AdjustmentFilter {
		return {
			CardCode: "", CardName: "", SalesContractKey: "", SalesContractCode: "", CustomerContractNumber: "", Status: "",
			DateFrom: "", DateTo: "", OnlyUnallocated: false,
		};
	}

	/** A view sobrevive ao clearControlAggregation: cada entrada relê as opções e a lista (filtros ficam). */
	private async onRouteMatched(): Promise<void> {
		this._searchId++;
		this.listModel().setData(Main.emptyList());
		const options = await requestFiscalCoverageOptions();
		// Falha não fica no cache (devolve tudo desligado): sem valor guardado, foi falha e não falta de permissão.
		this._optionsFailed = cachedFiscalCoverageOptions() === null;
		(this.getView().getModel("options") as JSONModel).setData({ ...options });
		await this.onSearch();
	}

	private options(): FiscalCoverageOptions {
		return (this.getView().getModel("options") as JSONModel).getData() as FiscalCoverageOptions;
	}

	private filter(): AdjustmentFilter {
		return (this.getView().getModel("filter") as JSONModel).getData() as AdjustmentFilter;
	}

	private listModel(): JSONModel {
		return this.getView().getModel("list") as JSONModel;
	}

	async onSearch(): Promise<void> {
		const options = this.options();
		// Falha de leitura, ajustes não ligados (STANDALONE ou cobertura desligada) ou sem permissão: a faixa diz qual,
		// sem ir ao servidor (que recusaria com 403).
		const block = adjustmentListBlockMessage(options, this._optionsFailed);
		if (block) {
			this.listModel().setData({ ...Main.emptyList(), Error: block });
			return;
		}
		const f = this.filter();
		if (f.DateFrom && f.DateTo && f.DateFrom > f.DateTo) {
			this._searchId++;
			this.listModel().setData({ ...Main.emptyList(), Error: "A data inicial deve ser menor ou igual à final." });
			return;
		}

		const searchId = ++this._searchId;
		this.listModel().setProperty("/Busy", true);
		const result = await sendJson("POST", ServerRoutes.fiscalAdjustmentsList, adjustmentListPayload({
			cardCode: f.CardCode,
			salesContractKey: f.SalesContractKey,
			customerContractNumber: f.CustomerContractNumber,
			status: f.Status,
			onlyUnallocated: f.OnlyUnallocated === true,
			dateFrom: f.DateFrom,
			dateTo: f.DateTo,
		}));
		if (searchId !== this._searchId) return;
		if (!result.ok) {
			this.listModel().setData({ ...Main.emptyList(), Error: result.message });
			return;
		}
		const rows = odataCollection<unknown>(result.data).map(raw => {
			const row = normalizeAdjustmentRow(raw);
			return { ...row, CanAllocate: canAllocateAdjustment(row, options.CanManageAdjustments) };
		});
		this.listModel().setData({ Rows: rows, Error: "", Busy: false });
	}

	onClearFilters(): void {
		this.createFilterModel(Main.emptyFilter());
	}

	async onCustomerValueHelp(): Promise<void> {
		const ctx = await DialogHelper.openTableSelectDialog(this, "CostumersSelectDialog",
			["CardCode", "CardName", "CardFName"], [new Filter("CardType", FilterOperator.EQ, "C")], undefined, undefined, true);
		if (!ctx) return;
		const model = this.getView().getModel("filter") as JSONModel;
		model.setProperty("/CardCode", ctx.getProperty("CardCode") as string);
		model.setProperty("/CardName", ctx.getProperty("CardName") as string);
	}

	/** Limpar o cliente (ícone do Input) limpa também o nome. */
	onCustomerChange(): void {
		if (!this.filter().CardCode) (this.getView().getModel("filter") as JSONModel).setProperty("/CardName", "");
	}

	async onContractValueHelp(): Promise<void> {
		// Aprovado ou encerrado; cliente limpo não herda o filtro da abertura anterior (adjustmentContractValueHelp).
		const help = adjustmentContractValueHelp(this.filter().CardCode);
		const ctx = await DialogHelper.openTableSelectDialog(this, "SalesContractsSelectDialog", ["Code", "CardName"],
			help.filters, undefined, help.staticFilter);
		if (!ctx) return;
		const model = this.getView().getModel("filter") as JSONModel;
		model.setProperty("/SalesContractKey", ctx.getProperty("Key") as string);
		model.setProperty("/SalesContractCode", ctx.getProperty("Code") as string);
	}

	onContractChange(): void {
		if (!this.filter().SalesContractCode) (this.getView().getModel("filter") as JSONModel).setProperty("/SalesContractKey", "");
	}

	onNewComplement(): void {
		void this.openNew("Complement");
	}

	onNewFiscalReturn(): void {
		void this.openNew("FiscalReturn");
	}

	private async openNew(type: AdjustmentType): Promise<void> {
		const f = this.filter();
		await this._adjustment.open({ type, cardCode: f.CardCode, cardName: f.CardName });
	}

	onRegisterCustomerReturn(): void {
		const f = this.filter();
		void this._customerReturn.open({ cardCode: f.CardCode, cardName: f.CardName });
	}

	onAccountingAdjustment(): void {
		const f = this.filter();
		void this._accountingAdjustment.open({ cardCode: f.CardCode, cardName: f.CardName });
	}

	onAllocate(ev: RowActionItem$PressEvent): void {
		const row = ev.getParameter("row")?.getBindingContext("list")?.getObject() as ListRow;
		if (!row?.CanAllocate) return;
		if (row.IssuedByCustomer) {
			void this.allocateCustomerReturn(row);
			return;
		}
		void this._adjustment.openAllocate({
			key: row.Key,
			type: row.Type as AdjustmentType,
			documentText: row.TaxDocumentNumber ? `NF ${row.TaxDocumentNumber}` : row.InvoiceNumber,
			cardCode: row.CardCode,
			cardName: row.CardName,
			remainingQuantity: row.RemainingQuantity,
			remainingAmount: row.RemainingAmount,
			valueOnly: row.ValueOnly,
		});
	}

	/**
	 * "Ratear" de uma devolução do cliente: a linha e o já rateado (com sinal) vêm do resumo do documento, que a lista não
	 * traz (ela só tem o "a ratear" em módulo).
	 */
	private async allocateCustomerReturn(row: ListRow): Promise<void> {
		this.listModel().setProperty("/Busy", true);
		const result = await sendJson("GET", ServerRoutes.fiscalCoverageForInvoice(row.Key));
		this.listModel().setProperty("/Busy", false);
		if (!result.ok) {
			MessageBox.error(result.message);
			return;
		}
		await this._customerReturn.openAllocate(customerReturnAllocateSeed(normalizeCoverage(result.data), {
			key: row.Key,
			documentText: row.TaxDocumentNumber ? `NF ${row.TaxDocumentNumber}` : row.InvoiceNumber,
			cardCode: row.CardCode,
			cardName: row.CardName,
		}));
	}

	onOpenDocument(ev: RowActionItem$PressEvent): void {
		const row = ev.getParameter("row")?.getBindingContext("list")?.getObject() as ListRow;
		if (row?.Key) this.navTo("salesInvoicesDetail", { id: row.Key });
	}
}
