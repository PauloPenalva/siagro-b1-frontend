import MessageToast from "sap/m/MessageToast";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import MessageBox from "sap/m/MessageBox";
import JSONModel from "sap/ui/model/json/JSONModel";
import type { Select$ChangeEvent } from "sap/m/Select";
import type { InputBase$ChangeEvent } from "sap/m/InputBase";
import type V4Context from "sap/ui/model/odata/v4/Context";
import { fillBranchSapModels, selectKeyToInt, selectKeyToText } from "siagrob1/helpers/SapOptions";
import CommonController from "../common/CommonController";

/**
 * @namespace siagrob1.controller.branchs
 */
export default class Add extends CommonController {

	onInit(): void {
		this.getView().setModel(new JSONModel([]), "sapNfSequences");
		this.getView().setModel(new JSONModel([]), "sapWarehouses");
		this.getRouter().getRoute("branchsNew").attachPatternMatched(() => this.newRouteMatched());
	}
	private newRouteMatched() {
		
    this.clearStates("formBranchs");
    (this.getView().getModel("sapNfSequences") as JSONModel).setData([]);
    (this.getView().getModel("sapWarehouses") as JSONModel).setData([]);
    // SAPB1: sequências já na abertura; depósitos só depois que o código da filial é digitado.
    void this.refreshStandaloneFlag().then(() => (this.getModel("ui") as JSONModel).getProperty("/sapMode") === true
      ? this.loadSapOptions(null, true) : undefined);
    this.setThirdPartyReturnUsageDescription("");
    
    const oView = this.getView();
		const oModel = this.getModel() as ODataModel;
		const oBinding = oModel.bindList("/Branchs")

		if (oModel.hasPendingChanges(oModel.getUpdateGroupId())) {
			oModel.resetChanges(oModel.getUpdateGroupId())
		}

		// StateCode precisa existir no cache da entidade transiente: propriedade ausente do
		// create() faz o value help estourar "Must not change a property before it has been read".
		const oContext = oBinding.create({
			StateCode: null, TaxRegime: null, PisCofinsRegime: "Cumulative", IssuesNfe: false, SapNfSequenceCode: null, SapWarehouseCode: null, ThirdPartyPurchaseReturnUsageCode: null, FreightServiceItemCode: null,
			LegalName: null, TradeName: null, StateRegistration: null, Street: null,
			StreetNumber: null, Complement: null, District: null, MunicipalityCode: null,
			ZipCode: null, Phone: null,
		}, false, false, false);

		oView.setBindingContext(oContext);
	}

	private async loadSapOptions(branchCode: string, withSequences: boolean): Promise<void> {
		const error = await fillBranchSapModels(
			withSequences ? this.getView().getModel("sapNfSequences") as JSONModel : null,
			this.getView().getModel("sapWarehouses") as JSONModel, branchCode);
		if (error) {
			MessageBox.error(error);
		}
	}

	onSapNfSequenceChange(ev: Select$ChangeEvent): void {
		// Int32 do EDM: número ou null, nunca a string da chave do Select.
		void (this.getView().getBindingContext() as V4Context).setProperty("SapNfSequenceCode", selectKeyToInt(ev.getParameter("selectedItem")?.getKey()));
	}

	onSapWarehouseChange(ev: Select$ChangeEvent): void {
		void (this.getView().getBindingContext() as V4Context).setProperty("SapWarehouseCode", selectKeyToText(ev.getParameter("selectedItem")?.getKey()));
	}

	/** Os depósitos do SAP dependem do código da filial: carrega quando ele é digitado. Só SAPB1. */
	onBranchCodeChange(ev: InputBase$ChangeEvent): void {
		if ((this.getModel("ui") as JSONModel).getProperty("/sapMode") === true) {
			void this.loadSapOptions(ev.getParameter("value").trim(), false);
		}
	}

	async onSave() {
		
    if (!this.validateForm("formBranchs")) {
      MessageBox.warning("Por favor, preencha corretamente todos os campos obrigatórios.");
      return;
    }
    
    const oModel = this.getView().getModel() as ODataModel;

		try {
			this.setBusy(true);
			await oModel.submitBatch(oModel.getUpdateGroupId());
			if (!oModel.hasPendingChanges(oModel.getUpdateGroupId())) {
				MessageToast.show("Dados salvos com sucesso.", {
					closeOnBrowserNavigation: false
				});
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

}
