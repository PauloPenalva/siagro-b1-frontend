import MessageToast from "sap/m/MessageToast";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import MessageBox from "sap/m/MessageBox";
import Input from "sap/m/Input";
import { branchCancellationDeadlineRefusal } from "siagrob1/helpers/SapIntegrationSettingsHelpers";
import JSONModel from "sap/ui/model/json/JSONModel";
import type { Select$ChangeEvent } from "sap/m/Select";
import type { InputBase$ChangeEvent } from "sap/m/InputBase";
import type V4Context from "sap/ui/model/odata/v4/Context";
import { fetchBranchSapOptions, selectKeyToInt, selectKeyToText } from "siagrob1/helpers/SapOptions";
import CommonController from "../common/CommonController";

/**
 * @namespace siagrob1.controller.branchs
 */
export default class Add extends CommonController {

	onInit(): void {
		this.getView().setModel(new JSONModel([]), "sapNfSequences");
		this.getView().setModel(new JSONModel([]), "sapWarehouses");
		this.getView().setModel(new JSONModel({ loaded: false }), "sapState");
		this.getRouter().getRoute("branchsNew").attachPatternMatched(() => this.newRouteMatched());
	}
	private newRouteMatched() {
		
    this.clearStates("formBranchs");
    this._sapLoadSeq++;
    (this.getView().getModel("sapState") as JSONModel).setProperty("/loaded", false);
    (this.getView().getModel("sapNfSequences") as JSONModel).setData([]);
    (this.getView().getModel("sapWarehouses") as JSONModel).setData([]);
    // SAPB1: a seção aparece já na abertura, com as listas vazias; sequências e depósitos dependem do código da
    // filial e só vêm depois que ele é digitado.
    void this.refreshStandaloneFlag().then(() => (this.getModel("ui") as JSONModel).getProperty("/sapMode") === true
      ? this.loadSapOptions("", false) : undefined);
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
			StateCode: null, TaxRegime: null, PisCofinsRegime: "Cumulative", IssuesNfe: false, SapNfSequenceCode: null, SapWarehouseCode: null, IssuesProducerCounterNote: false, NfeCancellationDeadlineHours: null, ThirdPartyPurchaseReturnUsageCode: null, FreightServiceItemCode: null,
			LegalName: null, TradeName: null, StateRegistration: null, Street: null,
			StreetNumber: null, Complement: null, District: null, MunicipalityCode: null,
			ZipCode: null, Phone: null,
		}, false, false, false);

		oView.setBindingContext(oContext);
	}

	onSapNfSequenceChange(ev: Select$ChangeEvent): void {
		// Int32 do EDM: número ou null, nunca a string da chave do Select.
		const ctx = this.getView().getBindingContext() as V4Context;
		if (ctx) {
			void ctx.setProperty("SapNfSequenceCode", selectKeyToInt(ev.getParameter("selectedItem")?.getKey()));
		}
	}

	onSapWarehouseChange(ev: Select$ChangeEvent): void {
		const ctx = this.getView().getBindingContext() as V4Context;
		if (ctx) {
			void ctx.setProperty("SapWarehouseCode", selectKeyToText(ev.getParameter("selectedItem")?.getKey()));
		}
	}

	/**
	 * Carrega sequências de NF e depósitos da filial no SAP (SAPB1) e só então libera a seção (`sapState>/loaded`).
	 * `clearCodes`: o código da filial mudou, então sequência e depósito escolhidos deixam de valer (eram de outra
	 * filial) e são zerados já, antes da resposta; vale também se a recarga falhar.
	 * Resposta tardia de uma chamada anterior é descartada.
	 */
	private async loadSapOptions(branchCode: string, clearCodes: boolean): Promise<void> {
		const seq = ++this._sapLoadSeq;
		if (clearCodes) {
			this.clearSapCodes(true, true);
		}

		const result = await fetchBranchSapOptions(branchCode);
		if (seq !== this._sapLoadSeq) {
			return;
		}

		(this.getView().getModel("sapNfSequences") as JSONModel).setData(result.sequences);
		(this.getView().getModel("sapWarehouses") as JSONModel).setData(result.warehouses);
		// Só zera se o usuário trocou o código: na carga inicial, falhar não pode apagar o valor gravado.
		if (clearCodes) {
			this.clearSapCodes(result.sequencesFailed, result.warehousesFailed);
		}
		(this.getView().getModel("sapState") as JSONModel).setProperty("/loaded", true);

		if (result.error) {
			MessageBox.error(result.error);
		}
	}

	/** O contexto é lido na hora (depois de um await a view pode estar ligada a outro registro). */
	private clearSapCodes(sequence: boolean, warehouse: boolean): void {
		const ctx = this.getView().getBindingContext() as V4Context;
		if (!ctx) return;
		if (sequence) void ctx.setProperty("SapNfSequenceCode", null);
		if (warehouse) void ctx.setProperty("SapWarehouseCode", null);
	}

	private _sapLoadSeq = 0;

	/** Sequências e depósitos do SAP dependem do código da filial: carrega quando ele é digitado. Só SAPB1. */
	onBranchCodeChange(ev: InputBase$ChangeEvent): void {
		if ((this.getModel("ui") as JSONModel).getProperty("/sapMode") === true) {
			void this.loadSapOptions(ev.getParameter("value").trim(), true);
		}
	}

	async onSave() {
		
    if (!this.validateForm("formBranchs")) {
      MessageBox.warning("Por favor, preencha corretamente todos os campos obrigatórios.");
      return;
    }

    // GAC-1226: o prazo da filial é vazio (vale o da Integração SAP) ou inteiro a partir de 1. Lê o texto digitado:
    // o tipo Int32 recusa "1,5" sem gravar, e o modelo ficaria com o valor anterior.
    const deadlineRefusal = branchCancellationDeadlineRefusal(
      (this.byId("branchNfeCancellationDeadlineHours") as Input)?.getValue());
    if (deadlineRefusal) {
      MessageBox.warning(deadlineRefusal);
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
