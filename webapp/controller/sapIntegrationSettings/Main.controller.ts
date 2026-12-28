import CommonController from "../common/CommonController";
import JSONModel from "sap/ui/model/json/JSONModel";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import { Switch$ChangeEvent } from "sap/m/Switch";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import SessionService from "siagrob1/services/SessionService";
import { sendJson, odataValue, odataCollection } from "siagrob1/helpers/FetchHelpers";
import {
  INVALID_INTERVAL_MESSAGE, SapIntegrationSettings, formatLastRunText, groupCodesToKeys, isValidSyncInterval,
  applyCoverageSwitch, buildSapIntegrationSettingsBody, normalizeSapIntegrationSettings, validateCoverageSettings,
} from "siagrob1/helpers/SapIntegrationSettingsHelpers";
import { invalidateFiscalCoverageOptions } from "siagrob1/helpers/FiscalCoverageHelpers";
import { requestUsageName, usageDisplayText } from "siagrob1/helpers/PurchaseFutureDeliveryHelpers";
import { purchaseUsageDirectionFilter } from "siagrob1/helpers/PurchaseInvoiceNfeHelpers";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";

/** Estado da tela: a configuração do servidor mais a flag que desabilita tudo fora do SAPB1. */
type ScreenState = SapIntegrationSettings & {
  SapMode: boolean; LastRunText: string; RuralProducerGroupKeys: string[]; SupplierGroups: { Code: string; Name: string }[];
  /** "código - nome" das utilizações da entrega futura; o que vale é o código do estado. */
  MotherUsageText: string; RemittanceUsageText: string;
};

/** Papel da entrega futura na compra que tem utilização padrão. */
type UsageRole = "Mother" | "Remittance";

/**
 * Integração SAP da empresa (só SAPB1; o servidor exige ADMIN): liga/desliga e intervalo da
 * sincronização de cancelamentos das NFs vinculadas, e disparo manual.
 *
 * @namespace siagrob1.controller.sapIntegrationSettings
 */
export default class Main extends CommonController {
  onInit(): void {
    this.getView().setModel(new JSONModel(this.buildState(false)), "sap");
    this.getRouter().getRoute("sapIntegrationSettings").attachPatternMatched(() => void this.load());
  }

  private model(): JSONModel {
    return this.getView().getModel("sap") as JSONModel;
  }

  private buildState(sapMode: boolean, raw?: unknown): ScreenState {
    const settings = normalizeSapIntegrationSettings(raw);
    return {
      ...settings, SapMode: sapMode, LastRunText: formatLastRunText(settings.InvoiceSyncLastRunAt),
      RuralProducerGroupKeys: groupCodesToKeys(settings.RuralProducerGroupCodes), SupplierGroups: [],
      MotherUsageText: usageDisplayText(settings.FutureDeliveryMotherUsageCode, ""),
      RemittanceUsageText: usageDisplayText(settings.FutureDeliveryRemittanceUsageCode, ""),
    };
  }

  private async load(): Promise<void> {
    const sapMode = SessionService.isSapMode();
    this.model().setData(this.buildState(sapMode));

    // O menu só lista o item em SAPB1 (MenuService); por URL direta, fora do SAPB1 a tela só avisa e não chama o
    // servidor (ele recusaria com 400).
    if (!sapMode) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("GET", ServerRoutes.sapIntegrationSettingsGet);
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }
      this.model().setData(this.buildState(true, odataValue<unknown>(result.data)));
      await Promise.all([this.loadSupplierGroups(), this.loadUsageNames()]);
    } finally {
      this.setBusy(false);
    }
  }

  /** Grupos de fornecedor do SAP (OCRG). Falha não bloqueia a tela: o campo fica sem opções e o erro é mostrado. */
  private async loadSupplierGroups(): Promise<void> {
    const groups = await sendJson("GET", ServerRoutes.sapSupplierGroups);
    if (!groups.ok) {
      MessageBox.error(groups.message);
      return;
    }
    this.model().setProperty("/SupplierGroups", odataCollection<{ Code: string; Name: string }>(groups.data));
  }

  /** Nome das utilizações gravadas (o servidor só devolve o código). Falha não bloqueia: o campo fica com o código. */
  private async loadUsageNames(): Promise<void> {
    await Promise.all((["Mother", "Remittance"] as UsageRole[]).map(async (role) => {
      const path = `/FutureDelivery${role}UsageCode`;
      const code = this.model().getProperty(path) as number;
      const name = code ? await requestUsageName(code) : "";
      if (name && this.model().getProperty(path) === code) {
        this.setUsage(role, code, name);
      }
    }));
  }

  private setUsage(role: UsageRole, code: number, name: string): void {
    this.model().setProperty(`/FutureDelivery${role}UsageCode`, code);
    this.model().setProperty(`/${role}UsageText`, usageDisplayText(code, name));
  }

  /** O mesmo value help de utilização da linha do documento de entrada em SAPB1 (sem direção; busca também pelo código). */
  private async pickUsage(role: UsageRole): Promise<void> {
    const selected = await DialogHelper.openTableSelectDialog(
      this, "UsagesSelectDialog", ["Name", "Description"], [new Filter("Inactive", FilterOperator.EQ, false)],
      undefined, purchaseUsageDirectionFilter(true), false, ["Code"]);
    if (selected) {
      this.setUsage(role, selected.getProperty("Code") as number, selected.getProperty("Name") as string);
    }
  }

  onPickMotherUsage(): void {
    void this.pickUsage("Mother");
  }

  onPickRemittanceUsage(): void {
    void this.pickUsage("Remittance");
  }

  onClearMotherUsage(): void {
    this.setUsage("Mother", null, "");
  }

  onClearRemittanceUsage(): void {
    this.setUsage("Remittance", null, "");
  }

  /** Desligar a cobertura desliga os ajustes fiscais (a chave deles fica desabilitada sem ela). */
  onCoverageSwitchChange(ev: Switch$ChangeEvent): void {
    const next = applyCoverageSwitch(this.model().getData() as ScreenState, ev.getParameter("state") === true);
    this.model().setProperty("/FiscalCoverageEnabled", next.FiscalCoverageEnabled);
    this.model().setProperty("/FiscalAdjustmentsEnabled", next.FiscalAdjustmentsEnabled);
    this.model().setProperty("/PurchaseCoverageEnabled", next.PurchaseCoverageEnabled);
  }

  async onSave(): Promise<void> {
    const state = this.model().getData() as ScreenState;
    if (!isValidSyncInterval(state.InvoiceSyncIntervalMinutes)) {
      MessageBox.warning(INVALID_INTERVAL_MESSAGE);
      return;
    }

    const coverageRefusal = validateCoverageSettings(state);
    if (coverageRefusal) {
      MessageBox.warning(coverageRefusal);
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.sapIntegrationSettingsSave, buildSapIntegrationSettingsBody(state));
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }
      // GAC-1226: as telas releem as opções da cobertura (ligada, desligada, NF antecipada) sem recarregar a página.
      invalidateFiscalCoverageOptions();
      const groups = state.SupplierGroups;
      this.model().setData(this.buildState(true, odataValue<unknown>(result.data)));
      this.model().setProperty("/SupplierGroups", groups);
      await this.loadUsageNames();
      MessageToast.show("Configuração salva.");
    } finally {
      this.setBusy(false);
    }
  }

  async onRunNow(): Promise<void> {
    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.sapInvoiceSyncRunNow);
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }
      // Atualiza só a última execução: o que o usuário digitou e ainda não salvou não é sobrescrito.
      const updated = normalizeSapIntegrationSettings(odataValue<unknown>(result.data));
      this.model().setProperty("/InvoiceSyncLastRunAt", updated.InvoiceSyncLastRunAt);
      this.model().setProperty("/LastRunText", formatLastRunText(updated.InvoiceSyncLastRunAt));
      MessageToast.show("Sincronização executada.");
    } finally {
      this.setBusy(false);
    }
  }
}
