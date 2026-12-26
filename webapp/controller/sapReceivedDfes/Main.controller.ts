import Table from "sap/ui/table/Table";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import { Link$PressEvent } from "sap/m/Link";
import JSONModel from "sap/ui/model/json/JSONModel";
import Sorter from "sap/ui/model/Sorter";
import Context from "sap/ui/model/odata/v4/Context";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import Spreadsheet from "sap/ui/export/Spreadsheet";
import { Column as ExportColumn, EdmType } from "sap/ui/export/library";
import CommonController from "siagrob1/controller/common/CommonController";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import { odataValue, readErrorMessage, sendJson } from "siagrob1/helpers/FetchHelpers";
import { cachedFiscalCoverageOptions, requestFiscalCoverageOptions } from "siagrob1/helpers/FiscalCoverageHelpers";
import {
  canEnter, coverageGate, coverageSituationState, coverageSituationText, isIgnoredSapReceivedDfeNumber, sapPostingText,
  sapEntryStep, sapReceivedDfeExportRows, sapReceivedDfeListFilter, SapReceivedDfeFilter, SAP_RECEIVED_DFE_LIST_SELECT,
  syncError, syncStatusView,
} from "siagrob1/helpers/SapReceivedDfeHelpers";
import formatter from "siagrob1/model/formatter";

type SapReceivedDfeRow = {
  Id: number;
  Situation: string;
  PurchaseInvoiceDocEntry: number;
};

/**
 * Caixa "NF-e recebidas" do SAPB1 (GAC-1226): as NF-e que o add-on fiscal do SAP recebeu e confirmou, com a
 * situação do lançamento no SAP e do vínculo fiscal.
 *
 * @namespace siagrob1.controller.sapReceivedDfes
 */
export default class Main extends CommonController {
  formatter = { ...formatter };

  sapPostingText = sapPostingText;

  coverageText = coverageSituationText;

  coverageState = coverageSituationState;

  cancelledHighlight = (situation: string): string => (situation === "Cancelled" ? "Error" : "None");

  cancelledText = (situation: string): string => (situation === "Cancelled" ? "Cancelada" : "");

  private canManage = false;

  /** "Dar entrada" em andamento (inclusive com a pergunta aberta): não começa outro. */
  private entering = false;

  onInit(): void {
    this.createFilterModel({
      BranchCode: "", DateFrom: "", DateTo: "", Issuer: "", Number: "", AccessKey: "",
      CoverageSituations: [] as string[], Posted: "", IncludeCancelled: false,
    });
    this.getView().setModel(new JSONModel({
      enabled: false, disabled: false, readFailed: false, hasSelection: false, canEnter: false, status: "", unmapped: "",
    }), "view");

    this.getRouter().getRoute("sapReceivedDfes").attachPatternMatched(() => void this.routeMatched());
  }

  private viewModel(): JSONModel {
    return this.getModel("view") as JSONModel;
  }

  private table(): Table {
    return this.byId("sapReceivedDfesTable") as Table;
  }

  private itemsBinding(): ODataListBinding {
    return this.table().getBinding("rows") as ODataListBinding;
  }

  private async routeMatched(): Promise<void> {
    const options = await requestFiscalCoverageOptions();
    this.canManage = options.CanManage;
    // Falha na leitura não guarda as opções: é o que a separa de "desligada".
    const gate = coverageGate(options.PurchaseEnabled, !!cachedFiscalCoverageOptions());
    this.viewModel().setProperty("/enabled", gate.enabled);
    this.viewModel().setProperty("/disabled", gate.disabled);
    this.viewModel().setProperty("/readFailed", gate.readFailed);

    if (!gate.enabled) {
      this.table().unbindRows();
      this.table().clearSelection();
      this.viewModel().setProperty("/status", "");
      this.viewModel().setProperty("/unmapped", "");
      this.refreshFlags();
      return;
    }

    await this.fillDefaultBranch();
    this.loadRows();
    await this.loadStatus();
  }

  /** Filial da sessão como padrão, sem sobrescrever a que o usuário já escolheu. */
  private async fillDefaultBranch(): Promise<void> {
    const filterModel = this.getModel("filter") as JSONModel;
    if (filterModel.getProperty("/BranchCode")) {
      return;
    }
    try {
      const branch = await this.getBranchInfo();
      filterModel.setProperty("/BranchCode", branch?.code ?? "");
    } catch {
      // sem filial da sessão: o usuário escolhe pelo filtro
    }
  }

  /**
   * (Re)liga a tabela com o filtro atual. Ligar de novo sempre relê o servidor, inclusive quando o filtro não
   * mudou (volta à rota, "Pesquisar", depois do "Atualizar agora").
   */
  private loadRows(): void {
    if (!this.viewModel().getProperty("/enabled")) {
      return;
    }

    const data = (this.getModel("filter") as JSONModel).getData() as SapReceivedDfeFilter;
    if (isIgnoredSapReceivedDfeNumber(data.Number)) {
      MessageToast.show("O número deve ter apenas dígitos; o filtro de número foi ignorado.");
    }

    // A seleção é por índice: não vale para a lista nova.
    this.table().clearSelection();
    this.table().bindRows({
      path: "/SapReceivedDfes",
      parameters: { $count: true, $select: SAP_RECEIVED_DFE_LIST_SELECT, $filter: sapReceivedDfeListFilter(data) },
      sorter: new Sorter("IssueDate", true),
    });
    this.refreshFlags();
  }

  private async loadStatus(): Promise<void> {
    const result = await sendJson("GET", this.api.sapReceivedDfesSyncStatus);
    const view = result.ok
      ? syncStatusView(odataValue<unknown>(result.data))
      : { status: result.message, unmapped: "" };
    this.viewModel().setProperty("/status", view.status);
    this.viewModel().setProperty("/unmapped", view.unmapped);
  }

  onSearch(): void {
    this.loadRows();
  }

  onClearFilters(): void {
    this.clearFilters();
    void this.fillDefaultBranch().then(() => this.loadRows());
  }

  async onSyncNow(): Promise<void> {
    this.setBusy(true);
    try {
      const result = await sendJson("POST", this.api.sapReceivedDfesSyncNow);
      const error = result.ok ? syncError(odataValue<unknown>(result.data)) : result.message;
      if (error) {
        MessageBox.error(error);
      } else {
        MessageToast.show("Atualização concluída.");
      }
    } finally {
      this.loadRows();
      await this.loadStatus();
      this.setBusy(false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Seleção e habilitação dos botões                                    */
  /* ------------------------------------------------------------------ */

  private selectedRow(): SapReceivedDfeRow {
    const table = this.table();
    const index = table.getSelectedIndices()[0];
    const context = index === undefined ? null : table.getContextByIndex(index) as Context;
    return context ? context.getObject() as SapReceivedDfeRow : null;
  }

  onSelectionChange(): void {
    this.refreshFlags();
  }

  private refreshFlags(): void {
    const row = this.selectedRow();
    this.viewModel().setProperty("/hasSelection", !!row);
    this.viewModel().setProperty("/canEnter", canEnter(row, this.canManage));
  }

  /* ------------------------------------------------------------------ */
  /* XML, entrada, documento vinculado e Excel                           */
  /* ------------------------------------------------------------------ */

  async onDownloadXml(): Promise<void> {
    const row = this.selectedRow();
    if (!row) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("GET", `${this.api.receivedDfesXml}(Id=${row.Id})`);
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }

      const data = (odataValue<unknown>(result.data) ?? {}) as Record<string, string>;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([data.XmlContent ?? data.xmlContent], { type: "application/xml" }));
      link.download = data.FileName || data.fileName || `${row.Id}.xml`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch (error) {
      MessageBox.error((error as Error)?.message || "Falha ao baixar o XML.");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * "Dar entrada": a prévia do servidor decide. Nota já lançada no SAP é adotada (com confirmação); não lançada abre a
   * inclusão do documento de entrada a partir do XML; o resto só mostra o motivo.
   */
  async onEnter(): Promise<void> {
    const row = this.selectedRow();
    if (!row || this.entering) {
      return;
    }

    this.entering = true;
    try {
      await this.enter(row.Id);
    } finally {
      this.entering = false;
    }
  }

  private async enter(id: number): Promise<void> {
    const preview = await this.busyRequest("GET", `${this.api.receivedDfesEntryPreview}(Id=${id})`);
    if (!preview.ok) {
      this.refuseEntry(preview.message);
      return;
    }

    const step = sapEntryStep(odataValue<unknown>(preview.data));
    if (step.kind === "blocked") {
      this.refuseEntry(step.message);
      return;
    }

    if (step.kind === "form") {
      if (step.warning && !await confirmDialog(step.warning, "Dar entrada")) {
        return;
      }
      this.navTo("purchaseInvoicesAdd", { "?query": { dfe: id, from: "sap" } });
      return;
    }

    if (!await confirmDialog(step.question, "Dar entrada")) {
      return;
    }

    const adopted = await this.busyRequest("POST", this.api.receivedDfesAdopt, { Id: id });
    if (!adopted.ok) {
      this.refuseEntry(adopted.message);
      return;
    }

    this.navTo("purchaseInvoicesDetail", { id: odataValue<string>(adopted.data) });
  }

  private async busyRequest(method: "GET" | "POST", url: string, payload?: object) {
    this.setBusy(true);
    try {
      return await sendJson(method, url, payload);
    } finally {
      this.setBusy(false);
    }
  }

  /** Recusa: mostra o motivo e relê a lista (a prévia pode ter atualizado a linha). */
  private refuseEntry(message: string): void {
    MessageBox.error(message);
    this.loadRows();
  }

  /** `PurchaseInvoiceDocEntry` guarda o RowId do documento; a rota de detalhe usa a chave Guid. */
  async onOpenEntry(ev: Link$PressEvent): Promise<void> {
    const docEntry = (ev.getSource().getBindingContext() as Context).getProperty("PurchaseInvoiceDocEntry") as number;

    this.setBusy(true);
    try {
      const response = await fetch(`${this.api.purchaseInvoicesLookup}?$filter=RowId eq ${docEntry}&$select=Key`);
      if (!response.ok) {
        MessageBox.error(await readErrorMessage(response) || "Não foi possível localizar o Documento de Entrada.");
        return;
      }

      const key = ((await response.json()) as { value: { Key?: string; key?: string }[] }).value?.[0];
      const id = key?.Key ?? key?.key;
      if (!id) {
        MessageBox.warning("O Documento de Entrada vinculado não foi encontrado.");
        return;
      }
      this.navTo("purchaseInvoicesDetail", { id });
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Exporta a lista como está na tela (mesmo filtro e ordem). As linhas passam por um mapeamento porque
   * "Lançada no SAP" e "Situação do vínculo" são calculadas, e o export direto do binding não as calcula.
   */
  async onExcel(): Promise<void> {
    const binding = this.itemsBinding();
    if (!binding) {
      return;
    }

    const columns: ExportColumn[] = [
      { label: "Emissão", property: "IssueDate", type: EdmType.Date, format: "dd/mm/yyyy" },
      { label: "CNPJ", property: "IssuerTaxId", type: EdmType.String },
      { label: "Emitente", property: "IssuerName", type: EdmType.String },
      { label: "Número", property: "Number", type: EdmType.Number },
      { label: "Série", property: "Series", type: EdmType.String },
      { label: "Valor", property: "TotalValue", type: EdmType.Number, scale: 2, delimiter: true },
      { label: "CFOP", property: "Cfop", type: EdmType.String },
      { label: "Lançada no SAP", property: "SapPosting", type: EdmType.String },
      { label: "Situação do vínculo", property: "CoverageText", type: EdmType.String },
      { label: "Situação da NF-e", property: "SituationText", type: EdmType.String },
      { label: "Chave de acesso", property: "AccessKey", type: EdmType.String },
    ];

    this.setBusy(true);
    try {
      const contexts = await binding.requestContexts(0, Infinity);
      const sheet = new Spreadsheet({
        dataSource: sapReceivedDfeExportRows(contexts.map(c => c.getObject() as Record<string, unknown>)),
        fileName: "NF-e recebidas.xlsx",
        workbook: { columns, context: { sheetName: "NF-e" } },
      });
      await sheet.build().finally(() => sheet.destroy());
    } catch (error) {
      MessageBox.error((error as Error)?.message || "Falha ao exportar.");
    } finally {
      this.setBusy(false);
    }
  }
}
