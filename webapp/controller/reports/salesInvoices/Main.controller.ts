import InvoiceReportController from "../InvoiceReportController";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import JSONModel from "sap/ui/model/json/JSONModel";
import { salesInvoiceReportTypeOptions } from "siagrob1/helpers/FiscalAdjustmentHelpers";

/**
 * @namespace siagrob1.controller.reports.salesInvoices
 */
export default class Main extends InvoiceReportController {
	protected readonly routeName = "salesInvoicesReport";
	protected readonly formId = "salesInvoicesReportForm";
	protected readonly serverRoute = ServerRoutes.salesInvoicesByPeriodReport;

	onInit(): void {
		super.onInit();
		// "Tipo": nasce sem os tipos de SAPB1 (itens antes da chave); onModeResolved acrescenta Complemento e Devolução fiscal.
		this.getView().setModel(new JSONModel(salesInvoiceReportTypeOptions(false)), "invoiceTypes");
	}

	protected onModeResolved(sapMode: boolean): void {
		(this.getView().getModel("invoiceTypes") as JSONModel).setData(salesInvoiceReportTypeOptions(sapMode));
	}

	protected defaults() {
		return { InvoiceType: "" };
	}

	protected buildPayload() {
		const data = super.buildPayload();
		data.InvoiceType = data.InvoiceType == null ? null : Number(data.InvoiceType);
		return data;
	}
}
