import { Route$MatchedEvent } from "sap/ui/core/routing/Route";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import Context from "sap/ui/model/odata/v4/Context";
import JSONModel from "sap/ui/model/json/JSONModel";
import { BaseController } from "./BaseController";
import { isFiscalOnlyInvoice } from "siagrob1/helpers/FiscalAdjustmentHelpers";

/**
 * @namespace siagrob1.controller.salesInvoices
 */
export default class Edit extends BaseController {

	onInit(): void  {	
		this.bindTransportGroupVisibility();
		this.getRouter().getRoute("salesInvoicesEdit").attachPatternMatched((ev) => this.editRouteMatched(ev));
	}

	private editRouteMatched(ev: Route$MatchedEvent) {
		// O saldo da fatura de armazenagem é só da inclusão (Faturar); aqui vale o vínculo gravado.
		(this.getModel("ui") as JSONModel).setProperty("/storageInvoice", null);
    this.resetDocNumberMode();
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/editable", true);

    uiModel.setProperty("/canPickContract", false);


		this.clearStates("formSalesInvoice");
    
    const oModel = this.getView().getModel() as ODataModel;
		
		if (oModel.hasPendingChanges(oModel.getUpdateGroupId())) {
			oModel.resetChanges(oModel.getUpdateGroupId())
		}

		const {id} = ev.getParameter("arguments") as {id: string };
		if (id != null) {
			const sPath = `/SalesInvoices(${id})`;
			this.bindElement(sPath);
			this.attachDocumentTotalRefresh();
			void this.refreshTaxLockFromContext();
			void this.refreshNfeHeaderFromContext();
			void this.refreshNfeReturnFromContext();
			void this.refreshIcmsComplementFromContext();
			void this.refuseFiscalOnlyEdit(id);
			return;
		}

	}

	/**
	 * Complemento e devolução fiscal (GAC-1226) não se editam (o servidor trava): quem chega pela URL direta volta ao
	 * detalhe, com o aviso.
	 */
	private async refuseFiscalOnlyEdit(id: string): Promise<void> {
		try {
			const type = await (this.getView().getBindingContext() as Context)?.requestProperty("InvoiceType") as string;
			if (!isFiscalOnlyInvoice(type)) return;

			MessageToast.show("Documento de ajuste fiscal não pode ser alterado.");
			this.navTo("salesInvoicesDetail", { id });
		} catch {
			// sem o tipo, vale o que o servidor decidir ao gravar
		}
	}

	async onSave() {
		if (!this.validateForm("formSalesInvoice")) {
      MessageBox.warning("Por favor, preencha corretamente todos os campos obrigatórios.");
      return;
    }
    
    const oModel = this.getView().getModel() as ODataModel;
		try {
			this.setBusy(true);
			await oModel.submitBatch(oModel.getUpdateGroupId());
			if (!oModel.hasPendingChanges(oModel.getUpdateGroupId())) {
				oModel.resetChanges(oModel.getUpdateGroupId())
				MessageToast.show("Documento alterado.", { closeOnBrowserNavigation: false });
				this.navToDetail();
			}
		} finally {
			this.setBusy(false);
		}
		
	}

	onCancel() {
	 	const oModel = this.getView().getModel() as ODataModel;

		if (oModel.hasPendingChanges(oModel.getUpdateGroupId())) {
			oModel.resetChanges(oModel.getUpdateGroupId());
		}

		this.onNavBack();
	}

  private navToDetail() {
    const oContext = this.getView().getBindingContext() as Context;
    if (oContext) {
      this.navTo("salesInvoicesDetail", {id: oContext.getProperty("Key") as string});
    }
  }
}
