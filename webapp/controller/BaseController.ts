/* eslint-disable @typescript-eslint/no-explicit-any */
import Controller from "sap/ui/core/mvc/Controller";
import UIComponent from "sap/ui/core/UIComponent";
import AppComponent from "../Component";
import Model from "sap/ui/model/Model";
import ResourceModel from "sap/ui/model/resource/ResourceModel";
import ResourceBundle from "sap/base/i18n/ResourceBundle";
import Router from "sap/ui/core/routing/Router";
import History from "sap/ui/core/routing/History";
import JSONModel from "sap/ui/model/json/JSONModel";
import SimpleForm from "sap/ui/layout/form/SimpleForm";
import Input, { Input$LiveChangeEvent } from "sap/m/Input";
import { ValueState } from "sap/ui/core/library";
import Select, { Select$ChangeEvent } from "sap/m/Select";
import ComboBox from "sap/m/ComboBox";
import DatePicker from "sap/m/DatePicker";
import Table from "sap/ui/table/Table";
import Context from "sap/ui/model/odata/v4/Context";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import RequestModel from "siagrob1/model/RequestModel";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { BranchInfo } from "siagrob1/types/BranchInfo";
import { SystemSetup } from "siagrob1/types/SystemSetup";
import { SystemInfo } from "siagrob1/types/SystemInfo";
import { SYSTEM_SETUP_KEY } from "siagrob1/services/SessionService";
import TableLayoutService from "siagrob1/services/TableLayoutService";
import ManagedObject from "sap/ui/base/ManagedObject";

/**
 * @namespace siagrob1.controller
 */
export default abstract class BaseController extends Controller {
  /**
   * Restaura a largura e a ordem das colunas que o usuário salvou (GAC-1163), em toda
   * `sap.ui.table.Table` da view. O registro é idempotente e roda uma vez por instância de view.
   *
   * `onBeforeRendering` e NÃO `onAfterRendering`: aqui as colunas já existem mas a tabela ainda não
   * pintou, então a primeira pintura já sai no layout do usuário. Em `onAfterRendering` a tabela
   * apareceria no padrão e saltaria - visível numa tabela de 19 colunas.
   *
   * ⚠️ Quem sobrescrever `onBeforeRendering` num controller PRECISA chamar
   * `super.onBeforeRendering()`, senão a persistência morre naquela tela.
   */
  onBeforeRendering(): void {
    TableLayoutService.registerTables(this.getView());
  }

  /**
   * Rede de segurança para o caso de alguém sobrescrever `onBeforeRendering` sem `super`. Idempotente
   * - quando o caminho normal funcionou, esta chamada não faz nada.
   */
  onAfterRendering(): void {
    TableLayoutService.registerTables(this.getView());
  }

  /**
   * Registra as tabelas de um diálogo. Um `Dialog` renderiza por conta própria e não passa pelo
   * ciclo de render da view, então quem o carrega precisa avisar.
   */
  public registerTableLayouts(oRoot: ManagedObject): void {
    TableLayoutService.registerTables(oRoot);
  }

  /**
   * Põe as colunas do export para Excel na mesma ordem em que a tabela está na tela.
   *
   * Sem isto o usuário reordena as colunas, exporta e recebe a planilha na ordem antiga. É só uma
   * permutação - nenhuma coluna entra ou sai da planilha.
   */
  public orderExportColumns<T extends { property?: string | string[] }>(
    oTable: Table, aColumns: T[]
  ): T[] {
    return TableLayoutService.orderExportColumns(oTable, aColumns);
  }

  /**
   * Convenience method for accessing the component of the controller's view.
   * @returns The component of the controller's view
   */
  public getOwnerComponent(): AppComponent {
    return super.getOwnerComponent() as AppComponent;
  }

  /**
   * Convenience method to get the components' router instance.
   * @returns The router instance
   */
  public getRouter(): Router {
    return UIComponent.getRouterFor(this);
  }

  /**
   * Convenience method for getting the i18n resource bundle of the component.
   * @returns {Promise<sap.base.i18n.ResourceBundle>} The i18n resource bundle of the component
   */
  public getResourceBundle(): Promise<ResourceBundle> {
    const oModel = this.getOwnerComponent().getModel("i18n") as ResourceModel;
    return oModel.getResourceBundle() as Promise<ResourceBundle>;
  }

  /**
   * Convenience method for getting the view model by name in every controller of the application.
   * @param [sName] The model name
   * @returns The model instance
   */
  public getModel(sName?: string): Model {
    return this.getView().getModel(sName);
  }

  /**
   * Convenience method for setting the view model in every controller of the application.
   * @param oModel The model instance
   * @param [sName] The model name
   * @returns The current base controller instance
   */
  public setModel(oModel: Model, sName?: string): BaseController {
    this.getView().setModel(oModel, sName);
    return this;
  }

  /**
   * Convenience method for triggering the navigation to a specific target.
   * @public
   * @param sName Target name
   * @param [oParameters] Navigation parameters
   * @param [bReplace] Defines if the hash should be replaced (no browser history entry) or set (browser history entry)
   */
  public navTo(sName: string, oParameters?: object, bReplace?: boolean): void {
    this.getRouter().navTo(sName, oParameters, undefined, bReplace);
  }

  /**
   * Convenience event handler for navigating back.
   * It there is a history entry we go one step back in the browser history
   * If not, it will replace the current entry of the browser history with the main route.
   */
  public onNavBack(): void {
    
    this.resetModelChanges();

    const sPreviousHash = History.getInstance().getPreviousHash();
    if (sPreviousHash !== undefined) {
      window.history.go(-1);
    } else {
      this.getRouter().navTo("main", {}, undefined, true);
    }
  }

  public setBusy(isBusy: boolean) {
    // No primeiro `patternMatched` de uma rota a view ainda não recebeu os modelos do Component,
    // e `getModel("ui")` volta indefinido - daí o fallback. Sem ele, qualquer controller que
    // marque busy já no route matched estoura antes de carregar a tela.
    const uiModel = (this.getView()?.getModel("ui") ??
      this.getOwnerComponent()?.getModel("ui")) as JSONModel;

    if (!uiModel) {
      return;
    }

    uiModel.setProperty("/isBusy", isBusy);
    uiModel.setProperty("/busy", isBusy);
  }

  public validateForm(sFormId?: string) {
    const oView = this.getView();
    const oForm = <SimpleForm>oView.byId(sFormId);
    let bValid = true;

    // Percorre todos os controles dentro do SimpleForm
    oForm.getContent().forEach((oControl) => {
      // Verifica se é um Input com propriedade "required"
      if (oControl instanceof Input && oControl.getRequired()) {
        const sValue = oControl.getValue().trim();

        if (!sValue) {
          oControl.setValueState(ValueState.Error);
          oControl.setValueStateText("Campo obrigatório");
          bValid = false;
        } else {
          oControl.setValueState(ValueState.None);
        }
      }

      if (oControl instanceof Select && oControl.getRequired()) {
        const sKey = oControl.getSelectedKey();
        if (!sKey) {
          oControl.setValueState(ValueState.Error);
          oControl.setValueStateText("Campo obrigatório");
          bValid = false;
        } else {
          oControl.setValueState(ValueState.None);
        }
      }

      if (oControl instanceof ComboBox && oControl.getRequired()) {
        const sValue = oControl.getValue().trim();

        if (!sValue) {
          oControl.setValueState(ValueState.Error);
          oControl.setValueStateText("Campo obrigatório");
          bValid = false;
        } else {
          oControl.setValueState(ValueState.None);
        }
      }

      if (oControl instanceof DatePicker && oControl.getRequired()) {
        const sValue = oControl.getDateValue();

        if (!sValue) {
          oControl.setValueState(ValueState.Error);
          oControl.setValueStateText("Campo obrigatório");
          bValid = false;
        } else {
          oControl.setValueState(ValueState.None);
        }
      }

    });

    return bValid;
  }

  validateField(ev: Input$LiveChangeEvent ) {
    const oControl = ev.getSource();
    if (oControl instanceof Input && oControl.getRequired()){
      const sValue = oControl.getValue().trim();
      if (!sValue) {
        oControl.setValueState(ValueState.Error);
        oControl.setValueStateText("Campo obrigatório.");
      } else {
        oControl.setValueState(ValueState.None);
      }
    }

    if (oControl instanceof Select && oControl.getRequired()) {
      const sKey = oControl.getSelectedKey();
      if (!sKey) {
        oControl.setValueState(ValueState.Error);
        oControl.setValueStateText("Campo obrigatório.");
      } else {
        oControl.setValueState(ValueState.None);
      }
    }

    if (oControl instanceof ComboBox && oControl.getRequired()){
      const sValue = oControl.getValue().trim();
      if (!sValue) {
        oControl.setValueState(ValueState.Error);
        oControl.setValueStateText("Campo obrigatório.");
      } else {
        oControl.setValueState(ValueState.None);
      }
    }

    // if (oControl instanceof DatePicker && oControl.getRequired()){
    //   const sValue = oControl.getLastValue();
    //   console.log(sValue);
    //   if (!sValue) {
    //     oControl.setValueState(ValueState.Error);
    //     oControl.setValueStateText("Campo obrigatório.");
    //   } else {
    //     oControl.setValueState(ValueState.None);
    //   }
    // }
  }
    
  public clearStates(sFormId: string) {
    const oView = this.getView();
    const oForm = <SimpleForm>oView.byId(sFormId);
    // Percorre todos os controles dentro do SimpleForm
    oForm.getContent().forEach((oControl) => {
      if (oControl instanceof Input) {
        oControl.setValueState(ValueState.None);
      }
    });
  }


  getSelectRowContext(oTable: Table): Context {
    const iRowSelected = oTable.getSelectedIndex();
		if (iRowSelected < 0)  {
			return;
		}

    return oTable.getContextByIndex(iRowSelected) as Context;
  }

  setViewModelProperty(name: string, value: any){
    (this.getModel("viewModel") as JSONModel)
      .setProperty(name, value)
  }

  resetModelChanges(){
    const oModel = this.getView().getModel() as ODataModel;

		if (oModel.hasPendingChanges(oModel.getUpdateGroupId())) {
			oModel.resetChanges(oModel.getUpdateGroupId());
		}
  }

  /**
   * Publica `ui>/standalone` (modo diferente de SAPB1) para as telas esconderem os campos da NF-e
   * STANDALONE. Começa em false para o campo não piscar na tela antes da resposta do servidor.
   */
  protected async refreshStandaloneFlag(): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/standalone", false);

    const systemInfo = await this.getSystemInfo();
    uiModel.setProperty("/standalone", systemInfo?.erp !== "SAPB1");
    // Só depois da resposta (nunca pisca true antes): seções SAPB1-only dependem disto, e o binding
    // as mostra quando a resposta chega.
    uiModel.setProperty("/sapMode", systemInfo?.erp === "SAPB1");
  }

  async getSystemInfo(): Promise<SystemInfo> {
    const requestModel = new RequestModel();
    return await requestModel.get<SystemInfo>(ServerRoutes.systemInfo);
  }

  async getBranchInfo(): Promise<BranchInfo> {
    const requestModel = new RequestModel();
    return await requestModel.get<BranchInfo>(ServerRoutes.getBranchInfo);
  }

  async getUserInfo() {
     const requestModel = new RequestModel();
     return await requestModel.get<{ authenticated?: boolean }>(ServerRoutes.userInfo);
  }

  async getUserMenu() {
     const requestModel = new RequestModel();
     return await requestModel.get<object>(ServerRoutes.userMenu);
  }

  async setSystemSetup() {
    const model = this.getModel() as ODataModel;
    const func = model.bindContext("/SystemSetupGetActive(...)");
    
    await func.invoke();
    const boundContext = func.getBoundContext();
    
    localStorage.setItem(SYSTEM_SETUP_KEY, JSON.stringify(boundContext.getObject()))
  }

  getSystemSetup(): SystemSetup {
    return (JSON.parse(localStorage.getItem(SYSTEM_SETUP_KEY)) ?? {}) as SystemSetup
  }

  /**
   * Select anulável ligado ao OData v4: a opção vazia grava `null`, não "" (o OData recusa "" num enum).
   */
  onNullableSelectChange(ev: Select$ChangeEvent): void {
    const select = ev.getSource();
    const context = select.getBindingContext() as Context;
    const path = select.getBinding("selectedKey")?.getPath();

    if (context && path && !select.getSelectedKey()) {
      void context.setProperty(path, null);
    }
  }
}
