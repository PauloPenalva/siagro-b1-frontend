import MessageBox from "sap/m/MessageBox";
import JSONModel from "sap/ui/model/json/JSONModel";
import Spreadsheet from "sap/ui/export/Spreadsheet";
import CommonController from "siagrob1/controller/common/CommonController";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { openPdfReport } from "siagrob1/helpers/PdfReportHelpers";
import { sendJson } from "siagrob1/helpers/FetchHelpers";
import { monthRange } from "siagrob1/helpers/FinancialAccountMovementHelpers";
import {
	PendingTaxDocumentParams, pendingTaxDocumentRequest, pendingTaxDocumentExcelColumns, pendingTaxDocumentExcelRows,
	PENDING_TAX_DOCUMENT_EXCEL_FILE,
} from "siagrob1/helpers/SalesReturnsPendingTaxDocumentHelpers";

/**
 * Devoluções com nota pendente (GAC-1226, spec 2026-11-30 §6.7): devoluções confirmadas que ainda esperam a nota
 * (NF-e própria ou nota do cliente), com os dias em aberto. "Incluir já resolvidas" mostra também como e quando a
 * nota foi resolvida. PDF pelo Reports; Excel montado aqui a partir de `/rows`, com as colunas do PDF.
 * @namespace siagrob1.controller.reports.salesReturnsPendingTaxDocument
 */
export default class Main extends CommonController {

	onInit(): void {
		this.getView().setModel(new JSONModel(), "params");
		this.getRouter().getRoute("salesReturnsPendingTaxDocumentReport").attachPatternMatched(() => {
			const params = this.getModel("params") as JSONModel;
			if (params.getProperty("/DateFrom")) return; // mantém o que o usuário já escolheu
			const { from, to } = monthRange(new Date());
			params.setData({
				DateFrom: from, DateTo: to, BranchCode: "", BranchName: "", CardCode: "", CardName: "", IncludeResolved: false,
			});
		});
	}

	/** Corpo do pedido, ou null (já avisando o usuário) quando o período está incompleto ou invertido. */
	private request() {
		const built = pendingTaxDocumentRequest((this.getModel("params") as JSONModel).getData() as PendingTaxDocumentParams);
		if (built.ok === false) {
			MessageBox.warning(built.message);
			return null;
		}
		return built.body;
	}

	async onPrintReport(): Promise<void> {
		const body = this.request();
		if (!body) return;
		try {
			this.setBusy(true);
			await openPdfReport(ServerRoutes.salesReturnsPendingTaxDocumentReport, body);
		} catch (error) {
			MessageBox.error((error as Error).message);
		} finally {
			this.setBusy(false);
		}
	}

	async onExportExcel(): Promise<void> {
		const body = this.request();
		if (!body) return;
		this.setBusy(true);
		try {
			const result = await sendJson("POST", ServerRoutes.salesReturnsPendingTaxDocumentReportRows, body);
			if (!result.ok) {
				MessageBox.error(result.message);
				return;
			}
			const rows = pendingTaxDocumentExcelRows(result.data as Record<string, unknown>[]);
			if (rows.length === 0) {
				MessageBox.information("Nenhuma devolução encontrada no período.");
				return;
			}
			const sheet = new Spreadsheet({
				dataSource: rows,
				fileName: PENDING_TAX_DOCUMENT_EXCEL_FILE,
				workbook: { context: { sheetName: "Devoluções" }, columns: pendingTaxDocumentExcelColumns() },
			});
			void sheet.build().finally(() => sheet.destroy());
		} finally {
			this.setBusy(false);
		}
	}
}
