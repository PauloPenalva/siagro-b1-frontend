import MessageToast from "sap/m/MessageToast";
import { Route$MatchedEvent } from "sap/ui/core/routing/Route";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import MessageBox from "sap/m/MessageBox";
import Input from "sap/m/Input";
import { branchCancellationDeadlineRefusal } from "siagrob1/helpers/SapIntegrationSettingsHelpers";
import JSONModel from "sap/ui/model/json/JSONModel";
import { odataValue, sendJson } from "siagrob1/helpers/FetchHelpers";
import { buildTransportSettingsPayload, shouldSaveTransport, TransportSettings } from "siagrob1/helpers/TransportHelpers";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { fetchBranchSapOptions, selectKeyToInt, selectKeyToText, withSavedBranchOptions } from "siagrob1/helpers/SapOptions";
import type { Select$ChangeEvent } from "sap/m/Select";
import type { InputBase$ChangeEvent } from "sap/m/InputBase";
import type V4Context from "sap/ui/model/odata/v4/Context";
import CommonController from "../common/CommonController";

/**
 * @namespace siagrob1.controller.branchs
 */
export default class Edit extends CommonController {

	onInit(): void {	
		this.getView().setModel(new JSONModel({}), "transport");
		this.getView().setModel(new JSONModel([]), "sapNfSequences");
		this.getView().setModel(new JSONModel([]), "sapWarehouses");
		this.getView().setModel(new JSONModel({ loaded: false }), "sapState");
		this.getRouter().getRoute("branchsEdit").attachPatternMatched((ev) => this.editRouteMatched(ev));
	}

	private editRouteMatched(ev: Route$MatchedEvent) {
		this.clearStates("formBranchs");
		const { id: branchId } = ev.getParameter("arguments") as { id: string };
		this.transport().setData({});
		this.transportLoaded = false;
		this._sapLoadSeq++;
		(this.getView().getModel("sapState") as JSONModel).setProperty("/loaded", false);
		(this.getView().getModel("sapNfSequences") as JSONModel).setData([]);
		(this.getView().getModel("sapWarehouses") as JSONModel).setData([]);
		void this.refreshStandaloneFlag().then(() => this.isStandalone() ? this.loadTransport(branchId) : this.loadSapOptions(branchId, false));
		this.setThirdPartyReturnUsageDescription("");
    
    const oModel = this.getView().getModel() as ODataModel;
		const oView = this.getView();

		if (oModel.hasPendingChanges(oModel.getUpdateGroupId())) {
			oModel.resetChanges(oModel.getUpdateGroupId())
		}

		const {id} = ev.getParameter("arguments") as {id: string};
		if (id != null) {
			const sPath = `/Branchs('${id}')`;
			oView.bindElement({
				path: sPath,
				events: {
					dataRequested: () => this.setBusy(true),
					dataReceived: () => {
						this.setBusy(false);
						const ctx = oView.getBindingContext();
						void this.loadThirdPartyReturnUsageDescription(ctx?.getProperty("ThirdPartyPurchaseReturnUsageCode") as number)
							.catch(() => this.setThirdPartyReturnUsageDescription(""));
					},
				}
			})
			return;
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
				oModel.resetChanges(oModel.getUpdateGroupId())
				// A filial já foi gravada; se a transportadora falhar, a tela fica aberta com a mensagem.
				if (shouldSaveTransport(this.isStandalone(), this.transportLoaded) && !(await this.saveTransport())) {
					return;
				}
				MessageToast.show("Dados atualizados com sucesso.", {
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
	 * `clearCodes`: o código da filial mudou, então sequência e depósito gravados deixam de valer (eram de outra
	 * filial) e são zerados já, antes da resposta; vale também se a recarga falhar.
	 * Resposta tardia de uma chamada anterior é descartada.
	 */
	private async loadSapOptions(branchCode: string, clearCodes: boolean): Promise<void> {
		const seq = ++this._sapLoadSeq;
		if (clearCodes) {
			this.clearSapCodes(true, true);
		}

		const fetched = await fetchBranchSapOptions(branchCode);
		if (seq !== this._sapLoadSeq) {
			return;
		}
		// Valor gravado que o SAP não lista mais continua aparecendo (lido depois do await: a view pode ter trocado).
		// Com o código trocado os dois foram zerados: nada a manter.
		const savedCtx = this.getView().getBindingContext() as V4Context;
		const [savedSequence, savedWarehouse] = savedCtx && !clearCodes
			? await Promise.all([
				savedCtx.requestProperty("SapNfSequenceCode") as Promise<number>,
				savedCtx.requestProperty("SapWarehouseCode") as Promise<string>,
			]).catch((): [number, string] => [null, null])
			: [null, null];
		if (seq !== this._sapLoadSeq) {
			return;
		}
		const result = withSavedBranchOptions(fetched, savedSequence, savedWarehouse);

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

	/** Código novo: sequências e depósitos dependem da filial. Só SAPB1. */
	onBranchCodeChange(ev: InputBase$ChangeEvent): void {
		if ((this.getModel("ui") as JSONModel).getProperty("/sapMode") === true) {
			void this.loadSapOptions(ev.getParameter("value").trim(), true);
		}
	}

	/** A leitura da transportadora deu certo; sem ela a gravação apagaria a configuração. */
	private transportLoaded = false;

	private transport(): JSONModel {
		return this.getView().getModel("transport") as JSONModel;
	}

	private isStandalone(): boolean {
		return (this.getModel("ui") as JSONModel)?.getProperty("/standalone") === true;
	}

	private branchCode(): string {
		return this.getView().getBindingContext()?.getProperty("Code") as string;
	}

	private async loadTransport(branchCode: string): Promise<void> {
		const result = await sendJson("GET", `${ServerRoutes.branchTransportSettingsGet}(BranchCode='${encodeURIComponent(branchCode)}')`);
		if (!result.ok) {
			MessageBox.error(result.message);
			return;
		}
		this.transport().setData({ ...odataValue<TransportSettings>(result.data), AverbaPassword: "" });
		this.transportLoaded = true;
	}

	private async saveTransport(): Promise<boolean> {
		const code = this.branchCode();
		const result = await sendJson("POST", ServerRoutes.branchTransportSettingsSave,
			buildTransportSettingsPayload(code, this.transport().getData() as TransportSettings));
		if (!result.ok) {
			MessageBox.error(`Filial gravada, mas a transportadora não: ${result.message}`);
			return false;
		}
		this.transport().setData({ ...odataValue<TransportSettings>(result.data), AverbaPassword: "" });
		return true;
	}

	/** Só o login na AT&M, com o que está na tela (senha vazia usa a gravada). Não grava nada. */
	async onTestAverba(): Promise<void> {
		const payload = buildTransportSettingsPayload(this.branchCode(), this.transport().getData() as TransportSettings);
		this.setBusy(true);
		try {
			const result = await sendJson("POST", ServerRoutes.branchTransportSettingsTestAverba, {
				BranchCode: payload.BranchCode,
				AverbaUser: payload.AverbaUser,
				AverbaPassword: payload.AverbaPassword,
				AverbaCode: payload.AverbaCode,
				AverbaEnvironment: payload.AverbaEnvironment,
			});
			if (!result.ok) {
				MessageBox.error(result.message);
				return;
			}
			const test = odataValue<{ Success: boolean; Message: string }>(result.data);
			if (test.Success) {
				MessageToast.show(test.Message);
			} else {
				MessageBox.error(test.Message);
			}
		} finally {
			this.setBusy(false);
		}
	}
}
