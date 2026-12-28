import { Route$MatchedEvent } from "sap/ui/core/routing/Route";
import Context from "sap/ui/model/odata/v4/Context";
import JSONModel from "sap/ui/model/json/JSONModel";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import MessageToast from "sap/m/MessageToast";
import MessageBox from "sap/m/MessageBox";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import Dialog from "sap/m/Dialog";
import Input from "sap/m/Input";
import { ValueState } from "sap/ui/core/library";
import Table from "sap/ui/table/Table";
import SapTable from "sap/m/Table";
import Fragment from "sap/ui/core/Fragment";
import Event from "sap/ui/base/Event";
import Control from "sap/ui/core/Control";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import { openNfeIssueDialog } from "siagrob1/dialogs/NfeIssueDialog";
import formatter from "siagrob1/model/formatter";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { sendJson, odataProp, odataValue, odataCollection, readErrorMessage } from "siagrob1/helpers/FetchHelpers";
import { nfeOutcomeMessage, NfeOutcome, canCancelNfe, canSendNfeCorrection, pickNfeCorrectionPrefill, FailedNfeCorrection } from "siagrob1/helpers/NfeHelpers";
import { openNfeCancelDialog } from "siagrob1/dialogs/NfeCancelDialog";
import { runNfeVoidNumber } from "siagrob1/dialogs/NfeVoidNumberAction";
import { summarizeInvoiceCharges } from "siagrob1/helpers/InvoiceChargeTotalsHelpers";
import { ReturnableRow, prefillNfeReturnRows, hasReturnableBalance, buildNfeReturnPayload } from "siagrob1/helpers/NfeReturnHelpers";
import {
  PURCHASE_ITEM_SELECT, PurchaseNfeState, buildPurchaseItemNumbers, canCreateCounterNote, canIssuePurchaseNfe,
  allUsagesAllowCounterNote, canReturnPurchase, canReturnThirdPartyPurchase, counterNoteText, isValidCounterNote, PurchaseReturnItemRow,
  canConfirmWithCounterNote, canRefreshPurchaseSapStatus, hasSapPurchaseNote, isAdoptedSapNote, normalizePurchaseSapStatus, purchaseCancelledMessage,
  purchaseConfirmedMessage, purchaseConfirmQuestion, purchaseReversedMessage, purchaseSapRefreshMessage,
  sapPurchaseErrorText, sapPurchaseNoteText, sapPurchasePendingWarning, shouldReadPurchaseSapLastError, purchaseReverseQuestion,
  purchaseCancelQuestion, actionErrorMessageToShow, CounterNoteSapFields, canCreateSapCounterNote, canEditSapWithholding,
  canIssueSapCounterNote, canRefreshSapCounterNote, sapOwnNoteNfeBanner, isSapOwnNoteLocked, isSapOwnPurchaseNote, isSapPurchaseReturn,
  canReturnSapPurchase, parseSapWithholdingCodes, toSapWithholdingCodes,
} from "siagrob1/helpers/PurchaseInvoiceNfeHelpers";
import { cteIcmsWarning } from "siagrob1/helpers/TransportedDocumentsHelpers";
import NfeEmailHelper from "siagrob1/controller/common/NfeEmailHelper";
import { showCteFreights } from "siagrob1/helpers/CteFreightsBinding";
import { reconciliationDifference } from "siagrob1/helpers/StorageDepositHelpers";
import { openDanfeViewer, openSapDanfeViewer, openNfeCorrectionViewer } from "siagrob1/dialogs/DanfeViewer";
import { openNfeCorrectionDialog } from "siagrob1/dialogs/NfeCorrectionDialog";
import { Button$PressEvent } from "sap/m/Button";
import { Link$PressEvent } from "sap/m/Link";
import LatestRequest from "siagrob1/helpers/LatestRequest";
import FiscalCoverageSection from "siagrob1/helpers/FiscalCoverageSection";
import {
  CoverageLinkLimits, formatBrl, formatKg, parseBrNumber, proportionalLinkAmount, validateLink,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import {
  PurchaseCoverageDelivery, PurchaseCoverageInvoice, PurchaseCoverageLine, PurchaseCoverageLink, PurchaseCoverageView,
  normalizePurchaseCoverage, normalizePurchaseCoverageContractOptions, normalizePurchaseCoverageDeliveries,
  purchaseCoverageView, purchaseDistributionPayload, purchaseLinkLimits, purchaseLinkSeed, purchaseReverseDescription, remittanceContracts,
  validatePurchaseDistribution,
} from "siagrob1/helpers/PurchaseCoverageHelpers";
import { BaseController } from "./BaseController";

/** Linha do "Devolver" da entrada: o comprado no lugar do vendido. */
type PurchaseReturnRow = ReturnableRow & PurchaseReturnItemRow & {
  ItemName: string; PurchasedQuantity: number; ReturnedQuantity: number;
};

/** Link do vínculo da contra-nota no modelo `ui` (`/counterNote`, `/producerInvoice`); `key` vazio = sem link. */
type DocumentLink = { key: string; text: string };

const NO_LINK: DocumentLink = { key: "", text: "" };

/** Opção do MultiComboBox "Retenção (SAP)": `Label` já vem montado ("E008 — Funrural (1.5%)"). */
type SapWithholdingOption = { Code: string; Name: string; Rate: number; Label: string };

/** Romaneio do retorno de depósito: candidato ou já reconciliado com este documento. */
type StorageReturnRow = {
  Key: string; Code: string; TransactionDate: string; TruckCode: string; NetWeight: number;
  UnitOfMeasureCode: string; IsReconciled: boolean;
};

const formatWeight = (value: number): string =>
  value.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/**
 * Visualização do documento de entrada, com o ciclo de vida (confirmar, estornar, cancelar) e os
 * comentários.
 *
 * @namespace siagrob1.controller.purchaseInvoices
 */
export default class Detail extends BaseController {
  formatter = { ...formatter }

  private reconcileDialog?: Dialog;

  private nfeEmail: NfeEmailHelper;

  /** Chave do documento aberto: o filtro da seção "Títulos gerados" (a lista nasce suspensa). */
  private generatedTitlesInvoiceKey = "";

  /** Quantidade das linhas de retorno (as que apontam a remessa), base do cálculo da diferença no diálogo. */
  private returnQuantity = 0;

  /** Códigos de retenção do SAP, lidos uma vez por sessão da tela (só contra-nota do SAP precisa). */
  private sapWithholdingOptions?: SapWithholdingOption[];

  /** Cobertura fiscal da compra (GAC-1226): modelo `coverage`; ligada por `PurchaseEnabled`, desligada não faz leitura. */
  private _coverage: FiscalCoverageSection<PurchaseCoverageView, PurchaseCoverageInvoice>;
  private _coverageInFlight = false;
  /** Última leitura da cobertura: o "Confirmar e gerar contra-nota" depende de `Carrier` e `CanManage` dela. */
  private _coverageRead: Promise<unknown> = Promise.resolve();
  private _coverageLinkDialog?: Dialog;
  private _coverageDistributeDialog?: Dialog;
  private _coverageReverseDialog?: Dialog;
  /** Linha da NF do diálogo aberto e seus limites (kg e R$ não passam do saldo dela). */
  private _coverageLine?: PurchaseCoverageLine;
  private _coverageLimits?: CoverageLinkLimits;
  /** Carregamentos do diálogo (entregas): só a última resposta vale. */
  private readonly _coverageDeliveries = new LatestRequest();
  private readonly _coverageDistributeLoad = new LatestRequest();
  private _coverageDistributeLink?: PurchaseCoverageLink;
  private _coverageReverseKey = "";
  private _closeRemittancesDialog?: Dialog;
  /** Documento em que "Encerrar remessas" foi aberto: o diálogo sobrevive ao Voltar do navegador. */
  private _closeRemittancesKey: string;

  onInit(): void {
    this._coverage = new FiscalCoverageSection(this.getView(), ServerRoutes.purchaseCoverageForInvoice, purchaseCoverageView,
      "Não foi possível ler a cobertura fiscal do documento", normalizePurchaseCoverage,
      (options) => ({ ...options, Enabled: options.PurchaseEnabled }));
    this.getView().setModel(new JSONModel({}), "purchaseCoverageLink");
    this.getView().setModel(new JSONModel({}), "purchaseCoverageDistribute");
    this.getView().setModel(new JSONModel({}), "coverageReverse");
    this.getView().setModel(new JSONModel({}), "closeRemittances");
    this.nfeEmail = new NfeEmailHelper(this.getView(), 2, ServerRoutes.purchaseInvoicesSendNfeEmail);
    this.bindTransportGroupVisibility();
    this.getView().setModel(new JSONModel({
      visible: false, loadError: "", canReconcile: false, rows: [], candidates: [], reconciled: [],
      dialog: { selectedKeys: [], summaryText: "" },
    }), "storageReturn");
    this.getRouter().getRoute("purchaseInvoicesDetail")
      .attachPatternMatched((ev) => this.detailRouteMatched(ev));
  }

  private detailRouteMatched(ev: Route$MatchedEvent) {
    this._closeRemittancesDialog?.close();
    const { id } = ev.getParameter("arguments") as { id: string };

    if (id == null) {
      return;
    }

    this.resetDocNumberMode();
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/editable", false);
    uiModel.setProperty("/remittanceNumbers", {});
    uiModel.setProperty("/typeEditable", false);
    uiModel.setProperty("/canIssueNfe", false);
    uiModel.setProperty("/canReturn", false);
    uiModel.setProperty("/canCreateCounterNote", false);
    uiModel.setProperty("/canConfirmWithCounterNote", false);
    uiModel.setProperty("/withholdingsRecalculable", false);
    this.resetSapCounterNote();
    this.generatedTitlesInvoiceKey = id;
    this.suspendGeneratedTitles();
    this.suspendTransportedLists();
    uiModel.setProperty("/cteFreightCount", 0);
    uiModel.setProperty("/cteIcmsWarning", "");
    // Erro do SAP do documento anterior não pode aparecer neste (SAPB1, GAC-1226).
    uiModel.setProperty("/purchaseSapLastError", "");
    this.resetStorageReturn();
    uiModel.setProperty("/counterNote", { ...NO_LINK });
    uiModel.setProperty("/producerInvoice", { ...NO_LINK });
    // O quadro "Tributos" do documento anterior não pode aparecer enquanto as linhas deste não chegam.
    uiModel.setProperty("/taxTotals", { visible: false, rows: [] });
    uiModel.setProperty("/chargeTotals", summarizeInvoiceCharges([]));

    // $expand explícito: sem carregar SalesInvoiceItem a Quebra Apurada volta ZERO em silêncio e
    // toda linha de devolução parece divergente.
    //
    // O $select das linhas também é explícito, e AssessedShortage/Difference são o motivo. Suas
    // colunas só ficam visíveis quando o tipo é Devolução — informação que vem do CABEÇALHO e
    // ainda não chegou quando o UI5 monta o $select automático. Ficando de fora, ele vai buscar
    // cada uma depois por `Items({key})/AssessedShortage`, rota que o backend não expõe: 404 na
    // cara do usuário e as duas colunas em branco.
    this.bindElement(`/PurchaseInvoices(${id})`, {
      $expand:
        `Items($select=${PURCHASE_ITEM_SELECT};` +
        "$expand=SalesInvoiceItem($expand=SalesInvoice),PurchaseContract($select=Key,Code))",
    });

    // Soma quando as linhas CHEGAM à grade, não junto do bindElement: o bind é assíncrono e somar aqui
    // percorreria uma lista ainda vazia, deixando "Total dos itens" parado em 0,00 para sempre.
    this.attachDocumentTotalRefresh();

    this.nfeEmail.reset();
    void this.nfeEmail.loadHistory(id);
    void this.refreshDetailNfe();
    this._coverageRead = this._coverage.open(id);
  }

  /**
   * Modo NF-e e os dois botões que dependem do estado do documento (regras puras em PurchaseInvoiceNfeHelpers).
   * `reset = false` depois de uma ação no mesmo documento: a seção e os botões não piscam.
   */
  private async refreshDetailNfe(reset = true) {
    const oContext = this.getView().getBindingContext() as Context;
    await this.refreshNfeMode(reset);
    this.refreshGeneratedTitles();
    this.refreshTransportedDocuments();
    showCteFreights(this.byId("cteFreightsTable") as SapTable, "TransportedPurchaseInvoiceKey", this.generatedTitlesInvoiceKey);
    const uiModel = this.getModel("ui") as JSONModel;
    const state = oContext ? await oContext.requestObject() as PurchaseNfeState : undefined;

    // Outro documento foi aberto enquanto esperava: quem vale é a chamada dele.
    if (this.getView().getBindingContext() !== oContext) {
      return;
    }

    // `/sapMode` já foi resolvido pelo refreshNfeMode acima.
    void this.refreshSapLastError(oContext, state);

    const nfeMode = uiModel.getProperty("/nfeMode") === true;
    const taxLocked = uiModel.getProperty("/taxLocked") === true;
    const links = state ? await this.readCounterNoteLinks(oContext, state) : undefined;

    // De novo: a leitura dos vínculos também espera, e o documento pode ter sido trocado nela.
    if (this.getView().getBindingContext() !== oContext) {
      return;
    }

    await this.refreshCteIcmsWarning(oContext);
    if (this.getView().getBindingContext() !== oContext) {
      return;
    }

    uiModel.setProperty("/counterNote", links?.counterNote ?? { ...NO_LINK });
    uiModel.setProperty("/producerInvoice", links?.producerInvoice ?? { ...NO_LINK });
    const sapMode = this.readSapMode();
    const sapDoc = state as CounterNoteSapFields;
    const sapCounterNote = !!state && isSapOwnPurchaseNote(sapDoc, sapMode);

    uiModel.setProperty("/canIssueNfe", !!state && (sapCounterNote ? canIssueSapCounterNote(sapDoc, sapMode) :
      canIssuePurchaseNfe(state, nfeMode)));
    // SAPB1: "Devolver" só onde o servidor aceita (nota no SAP); STANDALONE segue pelas regras de sempre.
    uiModel.setProperty("/canReturn", !!state && (sapMode === true ? canReturnSapPurchase(sapDoc, sapMode) :
      (canReturnPurchase(state, nfeMode) || canReturnThirdPartyPurchase(state, taxLocked))));
    // SAPB1: o "Gerar contra-nota" tem regra própria (filial com a marca, sem passar pelas naturezas); STANDALONE segue igual.
    const hasValidNote = !!links?.counterNote.key;
    // A marca da filial só é lida quando o resto já permite (um GET por documento candidato, nunca no STANDALONE).
    const sapCanCreate = !!state && canCreateSapCounterNote(state, true, hasValidNote, sapMode) &&
      await this.readBranchEmitsCounterNote(oContext);
    if (this.getView().getBindingContext() !== oContext) {
      return;
    }
    uiModel.setProperty("/canCreateCounterNote", !!state && (sapMode === true ? sapCanCreate :
      canCreateCounterNote(state, taxLocked, hasValidNote, links?.allUsagesAllow === true)));
    await this.refreshSapCounterNote(oContext, sapDoc, sapMode);
    await this.refreshConfirmWithCounterNote(oContext, state, sapMode);

    if (oContext) {
      await this.loadStorageReturn(oContext);
    }
  }

  /**
   * "Confirmar e gerar contra-nota" (SAPB1, GAC-1226 A2). Quem sabe que a NF é de produtor rural é o servidor: a cobertura
   * fiscal dela responde `Carrier = Plan` (fica no Siagro e ainda não tem contra-nota). A marca da filial só é lida quando
   * o resto já permite.
   */
  private async refreshConfirmWithCounterNote(ctx: Context, state: PurchaseNfeState, sapMode: boolean): Promise<void> {
    await this._coverageRead;
    if (this.getView().getBindingContext() !== ctx) {
      return;
    }

    const coverage = this.coverageModel("coverage");
    const isProducer = coverage.getProperty("/Carrier") === "Plan";
    const canManage = coverage.getProperty("/CanManage") === true;
    const branchIssues = isProducer && await this.readBranchEmitsCounterNote(ctx);
    const allowed = canConfirmWithCounterNote(state, sapMode, branchIssues, isProducer, canManage);

    if (this.getView().getBindingContext() === ctx) {
      (this.getModel("ui") as JSONModel).setProperty("/canConfirmWithCounterNote", allowed);
    }
  }

  /**
   * Confirma o documento só no Siagro e gera a contra-nota na mesma ação. Contra-nota recusada depois da confirmação não a
   * desfaz: o servidor diz o motivo em `Message` e o documento é relido (inclusive no erro, que ele pode ter confirmado).
   */
  async onConfirmWithCounterNote(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    const uiModel = this.getModel("ui") as JSONModel;
    if (!ctx || uiModel.getProperty("/confirmingWithCounterNote") === true) {
      return;
    }

    uiModel.setProperty("/confirmingWithCounterNote", true);
    try {
      if (!await confirmDialog("Confirmar este documento e gerar a contra-nota ?", "Confirmar e gerar contra-nota")) {
        return;
      }

      this.setBusy(true);
      try {
        const result = await sendJson("POST", ServerRoutes.purchaseInvoicesConfirmWithCounterNote,
          { Key: ctx.getProperty("Key") as string });
        const data = result.ok ? odataValue<unknown>(result.data) : undefined;
        const counterNoteKey = odataProp<string>(data, "CounterNoteKey");

        if (counterNoteKey) {
          MessageToast.show("Contra-nota criada. Confira o transporte e os pesos e emita a NF-e.",
            { closeOnBrowserNavigation: false });
          this.navTo("purchaseInvoicesDetail", { id: counterNoteKey });
          return;
        }

        const message = odataProp<string>(data, "Message");
        if (!result.ok) {
          MessageBox.error(result.message);
        } else if (message) {
          MessageBox.warning(message);
        } else {
          MessageToast.show("Documento confirmado.");
        }
        await this.requestRefreshQuietly(ctx);
        void this.refreshDetailNfe(false);
      } finally {
        this.setBusy(false);
      }
    } finally {
      uiModel.setProperty("/confirmingWithCounterNote", false);
    }
  }

  isAdoptedNoteVisible(sapAdopted: boolean, sapDocEntry: number): boolean {
    return isAdoptedSapNote({ SapAdopted: sapAdopted, SapDocEntry: sapDocEntry });
  }

  /**
   * Aviso de ICMS do CT-e: o ICMS do XML (CteIcmsCst/CteIcmsValue) contra a única linha do CT-e, que a natureza calculou.
   * Falha na leitura = sem aviso (ele é informativo).
   */
  private async refreshCteIcmsWarning(ctx: Context): Promise<void> {
    let warning = "";
    try {
      if ((this.getModel("ui") as JSONModel).getProperty("/isCte") === true && ctx) {
        const cst = await ctx.requestProperty("CteIcmsCst") as string;
        if (cst) {
          const value = await ctx.requestProperty("CteIcmsValue") as number;
          const items = await ctx.requestObject("Items") as { CstIcms?: string; IcmsValue?: number }[];
          warning = cteIcmsWarning(cst, value, items?.[0]);
        }
      }
    } catch (e) {
      console.warn("Não foi possível conferir o ICMS do CT-e.", e);
    }
    (this.getModel("ui") as JSONModel).setProperty("/cteIcmsWarning", warning);
  }

  /** Documento novo: esvazia a lista de títulos do anterior até a leitura deste. */
  private suspendGeneratedTitles(): void {
    const binding = (this.byId("generatedTitlesTable") as SapTable | undefined)?.getBinding("items") as ODataListBinding;
    if (binding && !binding.isSuspended()) {
      binding.suspend();
    }
  }

  /**
   * Seção "Títulos gerados": os títulos do documento de outra compra. O filtro de enum é ESTÁTICO (string no $filter):
   * `sap.ui.model.Filter` não formata enum. Só STANDALONE com alguma natureza de outra compra cadastrada consulta;
   * fora disso a lista fica suspensa. Chamado ao abrir o documento e depois de confirmar/estornar/cancelar, quando os
   * títulos nascem ou são cancelados no servidor.
   */
  private refreshGeneratedTitles(): void {
    const binding = (this.byId("generatedTitlesTable") as SapTable | undefined)?.getBinding("items") as ODataListBinding;
    const map = (this.getModel("ui") as JSONModel).getProperty("/otherPurchaseUsages") as Record<string, boolean>;

    if (!binding || !this.generatedTitlesInvoiceKey || Object.keys(map ?? {}).length === 0) {
      return;
    }

    binding.changeParameters({
      $filter: `PurchaseInvoiceKey eq ${this.generatedTitlesInvoiceKey} and OriginType eq 'OtherPurchaseInvoice' and Status ne 'Canceled'`,
    });

    if (binding.isSuspended()) {
      binding.resume();
    } else {
      binding.refresh();
    }
  }

  onOpenGeneratedTitle(ev: Link$PressEvent): void {
    const key = (ev.getSource().getBindingContext() as Context)?.getProperty("Key") as string;
    if (key) {
      this.navTo("financialDocumentsDetail", { id: key });
    }
  }

  private resetStorageReturn(): void {
    const model = this.getView().getModel("storageReturn") as JSONModel;
    model.setProperty("/visible", false);
    model.setProperty("/loadError", "");
    model.setProperty("/canReconcile", false);
    model.setProperty("/rows", []);
    model.setProperty("/candidates", []);
    model.setProperty("/reconciled", []);
    this.returnQuantity = 0;
  }

  /**
   * Soma das quantidades das linhas que apontam uma linha de remessa (SalesInvoiceItemKey), fora da Devolução;
   * null quando o documento não é um retorno de depósito. Falha na leitura = não é retorno.
   */
  // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- strictNullChecks desligado; null = não é retorno
  private async remittanceQuantity(ctx: Context): Promise<number | null> {
    try {
      if (await ctx.requestProperty("InvoiceType") === "Return") return null;
      const items = await ctx.requestObject("Items") as { SalesInvoiceItemKey: string; Quantity: number | string }[];
      const lines = (items ?? []).filter((item) => !!item.SalesInvoiceItemKey);
      return lines.length === 0 ? null : lines.reduce((sum, item) => sum + Number(item.Quantity ?? 0), 0);
    } catch (e) {
      console.warn("Não foi possível ler as linhas para o retorno de depósito.", e);
      return null;
    }
  }

  /** Romaneios do retorno de depósito: candidatos e já reconciliados (spec backend 2026-10-10 §3.5). */
  private async loadStorageReturn(ctx: Context): Promise<void> {
    const model = this.getView().getModel("storageReturn") as JSONModel;
    const ui = this.getModel("ui") as JSONModel;
    const quantity = ui.getProperty("/storageDepositMode") === true ? await this.remittanceQuantity(ctx) : null;

    // Outro documento foi aberto enquanto esperava.
    if (this.getView().getBindingContext() !== ctx) return;

    if (quantity === null) {
      this.resetStorageReturn();
      return;
    }

    const result = await sendJson("GET", `${ServerRoutes.purchaseInvoicesStorageReturnTransactions}(Key=${ctx.getProperty("Key") as string})`);
    if (this.getView().getBindingContext() !== ctx) return;

    this.returnQuantity = quantity;
    model.setProperty("/visible", true);
    if (!result.ok) {
      // Falha não pode parecer "Nenhum romaneio reconciliado": a seção mostra o erro.
      model.setProperty("/loadError", result.message);
      model.setProperty("/rows", []);
      model.setProperty("/candidates", []);
      model.setProperty("/reconciled", []);
      model.setProperty("/canReconcile", false);
      return;
    }

    const rows = odataValue<StorageReturnRow[]>(result.data) ?? [];
    model.setProperty("/loadError", "");
    model.setProperty("/rows", rows);
    model.setProperty("/candidates", rows.filter((r) => !r.IsReconciled));
    model.setProperty("/reconciled", rows.filter((r) => r.IsReconciled));
    model.setProperty("/canReconcile",
      ctx.getProperty("InvoiceStatus") !== "Cancelled" && rows.some((r) => !r.IsReconciled));
  }

  async onOpenReconcileDialog(): Promise<void> {
    const model = this.getView().getModel("storageReturn") as JSONModel;
    model.setProperty("/dialog", { selectedKeys: [], summaryText: this.reconcileSummary([]) });
    if (!this.reconcileDialog) {
      this.reconcileDialog = await Fragment.load({
        id: this.getView().getId(),
        name: "siagrob1.view.purchaseInvoices.fragments.StorageReturnReconcileDialog",
        controller: this,
      }) as Dialog;
      this.getView().addDependent(this.reconcileDialog);
    }
    (this.byId("storageReturnCandidates") as SapTable)?.removeSelections(true);
    this.reconcileDialog.open();
  }

  private reconcileSummary(weights: number[]): string {
    const { selected, difference } = reconciliationDifference(this.returnQuantity, weights);
    return `Nota: ${formatWeight(this.returnQuantity)} · Romaneios: ${formatWeight(selected)} · Diferença: ${formatWeight(difference)}`;
  }

  onReconcileSelectionChange(ev: Event): void {
    const model = this.getView().getModel("storageReturn") as JSONModel;
    const table = ev.getSource<SapTable>();
    const rows = table.getSelectedItems()
      .map((item) => item.getBindingContext("storageReturn").getObject() as StorageReturnRow);
    model.setProperty("/dialog/selectedKeys", rows.map((r) => r.Key));
    model.setProperty("/dialog/summaryText", this.reconcileSummary(rows.map((r) => Number(r.NetWeight ?? 0))));
  }

  onCancelReconcile(): void {
    this.reconcileDialog?.close();
  }

  async onConfirmReconcile(): Promise<void> {
    const model = this.getView().getModel("storageReturn") as JSONModel;
    const keys = model.getProperty("/dialog/selectedKeys") as string[];
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx || keys.length === 0) return;

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.purchaseInvoicesReconcileStorageReturn,
        { Key: ctx.getProperty("Key") as string, TransactionKeys: keys });
      if (!result.ok) { MessageBox.error(result.message); return; }
      this.reconcileDialog?.close();
      MessageToast.show("Romaneios reconciliados.");
      await this.loadStorageReturn(ctx);
    } finally {
      this.setBusy(false);
    }
  }

  async onUndoReconciliation(ev: Event): Promise<void> {
    const row = ev.getSource<Control>().getBindingContext("storageReturn").getObject() as StorageReturnRow;
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx || !(await confirmDialog(`Desfazer a reconciliação do romaneio ${row.Code} ?`))) return;

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.purchaseInvoicesUndoStorageReturnReconciliation,
        { Key: ctx.getProperty("Key") as string, TransactionKey: row.Key });
      if (!result.ok) { MessageBox.error(result.message); return; }
      MessageToast.show("Reconciliação desfeita.");
      await this.loadStorageReturn(ctx);
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Vínculos da contra-nota (spec 2026-10-10 §9): na contra-nota, a escrituração de origem; na escrituração, a contra-nota
   * válida (que esconde o "Gerar contra-nota"). Sem contra-nota válida, também se toda linha está numa natureza que
   * "Permite contra-nota" (§5/§9). Só lê: quem escreve no `ui` é o refreshDetailNfe, depois de conferir que o documento
   * ainda é o mesmo. Falha na leitura = sem vínculo (o servidor ainda recusa a segunda contra-nota) e sem o botão.
   */
  private async readCounterNoteLinks(
    oContext: Context, state: PurchaseNfeState
  ): Promise<{ counterNote: DocumentLink; producerInvoice: DocumentLink; allUsagesAllow: boolean }> {
    const model = oContext.getModel() as ODataModel;
    const links = { counterNote: { ...NO_LINK }, producerInvoice: { ...NO_LINK }, allUsagesAllow: false };

    if (state.ProducerInvoiceKey) {
      const binding = model.bindContext(`/PurchaseInvoices(${state.ProducerInvoiceKey})`, undefined,
        { $select: "Key,TaxDocumentNumber,TaxDocumentSeries" });
      try {
        const producer = await binding.requestObject() as { TaxDocumentNumber: string; TaxDocumentSeries: string };
        links.producerInvoice = {
          key: state.ProducerInvoiceKey, text: `NF ${producer.TaxDocumentNumber} série ${producer.TaxDocumentSeries}`,
        };
      } catch {
        // sem a escrituração, a contra-nota fica sem o link
      } finally {
        binding.destroy();
      }
      return links;
    }

    if (state.IssuerType !== "ThirdParty") {
      return links;
    }

    const binding = model.bindList("/PurchaseInvoices", undefined, undefined,
      [new Filter("ProducerInvoiceKey", FilterOperator.EQ, oContext.getProperty("Key"))],
      { $select: "Key,InvoiceNumber,TaxDocumentNumber,InvoiceStatus,NfeStatus" });
    try {
      const notes = await binding.requestContexts(0, 50);
      const valid = notes.map((ctx) => ctx.getObject() as {
        Key: string; InvoiceNumber: string; TaxDocumentNumber: string; InvoiceStatus: string; NfeStatus: string;
      }).find((note) => isValidCounterNote(note));

      if (valid) {
        links.counterNote = { key: valid.Key, text: counterNoteText(valid) };
      }
    } catch {
      // sem a lista, a escrituração fica sem o link
    } finally {
      binding.destroy();
    }

    if (!links.counterNote.key) {
      links.allUsagesAllow = await this.readAllUsagesAllowCounterNote(oContext);
    }

    return links;
  }

  /**
   * As naturezas das linhas (já carregadas pelo $expand de Items) e a flag "Permite contra-nota" de cada uma.
   * Qualquer falha = false: o botão some e quem decide de verdade é o servidor.
   */
  private async readAllUsagesAllowCounterNote(oContext: Context): Promise<boolean> {
    let lineUsageCodes: number[];
    try {
      const items = await oContext.requestObject("Items") as { UsageCode: number }[];
      lineUsageCodes = (items ?? []).map((item) => item.UsageCode ?? null);
    } catch {
      return false;
    }

    const codes = [...new Set(lineUsageCodes.filter((code) => code != null))];
    // Linha sem natureza já basta para não oferecer: nem precisa ler as naturezas.
    if (codes.length === 0 || lineUsageCodes.includes(null)) {
      return false;
    }

    const binding = (oContext.getModel() as ODataModel).bindList("/Usages", undefined, undefined,
      [new Filter({ filters: codes.map((code) => new Filter("Code", FilterOperator.EQ, code)), and: false })],
      { $select: "Code,AllowsCounterNote" });
    try {
      const usages = (await binding.requestContexts(0, codes.length)).map((ctx) =>
        ctx.getObject() as { Code: number; AllowsCounterNote: boolean });
      return allUsagesAllowCounterNote(lineUsageCodes, usages);
    } catch {
      return false;
    } finally {
      binding.destroy();
    }
  }

  /** Zera o que a contra-nota do SAP escreve no `ui` (do componente): o documento anterior não pode aparecer neste. */
  private resetSapCounterNote(): void {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/sapCounterNote", false);
    uiModel.setProperty("/sapCounterLocked", false);
    uiModel.setProperty("/sapCounterRefresh", false);
    uiModel.setProperty("/canCancelSapNfe", false);
    uiModel.setProperty("/sapWithholding", { editable: false, selected: [], none: false, options: [] });
  }

  /** A filial do documento marca "Emite contra-nota de produtor"? Falha na leitura = não (o servidor ainda decide). */
  private async readBranchEmitsCounterNote(ctx: Context): Promise<boolean> {
    try {
      const branchCode = await ctx.requestProperty("BranchCode") as string;
      if (!branchCode) {
        return false;
      }
      const result = await sendJson("GET",
        `${ServerRoutes.branchs}('${encodeURIComponent(branchCode.replace(/'/g, "''"))}')?$select=IssuesProducerCounterNote`);
      return result.ok && (odataValue<{ IssuesProducerCounterNote?: boolean }>(result.data))?.IssuesProducerCounterNote === true;
    } catch {
      return false;
    }
  }

  /**
   * Contra-nota emitida pelo SAP (SAPB1): botões, trava e campo de retenção. Fora dela (STANDALONE, modo desconhecido
   * ou outro documento) tudo fica desligado e nada é consultado.
   */
  private async refreshSapCounterNote(ctx: Context, doc: CounterNoteSapFields, sapMode: boolean): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;
    // Contra-nota ou devolução de compra emitida pelo SAP (os nomes `sapCounterNote`/`sapCounterLocked` ficaram da fatia 4).
    const isNote = !!doc && isSapOwnPurchaseNote(doc, sapMode);

    uiModel.setProperty("/sapCounterNote", isNote);
    uiModel.setProperty("/sapCounterLocked", isNote && isSapOwnNoteLocked(doc, sapMode));
    uiModel.setProperty("/sapCounterRefresh", isNote && canRefreshSapCounterNote(doc, sapMode));
    uiModel.setProperty("/canCancelSapNfe", isNote && canCancelNfe(doc.NfeStatus, doc.InvoiceStatus));

    if (!isNote) {
      return;
    }

    const parsed = parseSapWithholdingCodes(doc.SapWithholdingCodes);
    const editable = canEditSapWithholding(doc, sapMode);
    // Só o Pendente sem nota escolhe: a lista de códigos do SAP é lida apenas então.
    const options = editable ? await this.loadSapWithholdingOptions() : [];

    if (this.getView().getBindingContext() !== ctx) {
      return;
    }
    uiModel.setProperty("/sapWithholding", { editable, selected: parsed.selected, none: parsed.none, options });
  }

  private async loadSapWithholdingOptions(): Promise<SapWithholdingOption[]> {
    if (!this.sapWithholdingOptions) {
      const result = await sendJson("GET", ServerRoutes.sapWithholdingCodes);
      if (!result.ok) {
        MessageBox.error(result.message);
        return [];
      }
      this.sapWithholdingOptions = odataCollection<Omit<SapWithholdingOption, "Label">>(result.data).map((o) => ({
        ...o, Label: `${o.Code} — ${o.Name} (${String(o.Rate).replace(".", ",")}%)`,
      }));
    }
    return this.sapWithholdingOptions;
  }

  /** Grava a escolha de retenção: PATCH direto (o Detail não deixa alteração pendente no update group). */
  async onSapWithholdingChange(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    const uiModel = this.getModel("ui") as JSONModel;
    if (!ctx) {
      return;
    }

    const none = uiModel.getProperty("/sapWithholding/none") === true;
    if (none) {
      uiModel.setProperty("/sapWithholding/selected", []);
    }
    const codes = toSapWithholdingCodes(uiModel.getProperty("/sapWithholding/selected") as string[], none);

    // Nada mudou (fechar a lista sem trocar a escolha): sem PATCH.
    const saved = parseSapWithholdingCodes(ctx.getProperty("SapWithholdingCodes") as string);
    if (codes === toSapWithholdingCodes(saved.selected, saved.none)) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("PATCH", ServerRoutes.purchaseInvoice(ctx.getProperty("Key") as string),
        { SapWithholdingCodes: codes || null });
      if (!result.ok) {
        MessageBox.error(result.message);
      }
    } finally {
      await this.requestRefreshQuietly(ctx);
      void this.refreshDetailNfe(false);
      this.setBusy(false);
    }
  }

  /** Faixa da NF-e da contra-nota (formatters do XML; regra em sapOwnNoteNfeBanner). */
  counterBannerText(issuerType: string, invoiceType: string, taxDocumentKind: string, producerInvoiceKey: string,
    nfeStatus: string, nfeStatusReason: string, isNfeReturn: boolean, sapMode?: boolean): string {
    return this.counterBanner(issuerType, invoiceType, taxDocumentKind, producerInvoiceKey, nfeStatus, nfeStatusReason, isNfeReturn, sapMode).text;
  }

  counterBannerType(issuerType: string, invoiceType: string, taxDocumentKind: string, producerInvoiceKey: string,
    nfeStatus: string, nfeStatusReason: string, isNfeReturn: boolean, sapMode?: boolean): string {
    const type = this.counterBanner(issuerType, invoiceType, taxDocumentKind, producerInvoiceKey, nfeStatus, nfeStatusReason, isNfeReturn, sapMode).type;
    return type === "None" ? "Information" : type;
  }

  isCounterBannerVisible(issuerType: string, invoiceType: string, taxDocumentKind: string, producerInvoiceKey: string,
    nfeStatus: string, nfeStatusReason: string, isNfeReturn: boolean, sapMode?: boolean): boolean {
    return this.counterBanner(issuerType, invoiceType, taxDocumentKind, producerInvoiceKey, nfeStatus, nfeStatusReason, isNfeReturn, sapMode).type !== "None";
  }

  private counterBanner(issuerType: string, invoiceType: string, taxDocumentKind: string, producerInvoiceKey: string,
    nfeStatus: string, nfeStatusReason: string, isNfeReturn: boolean, sapMode?: boolean) {
    return sapOwnNoteNfeBanner({
      IssuerType: issuerType, InvoiceType: invoiceType, TaxDocumentKind: taxDocumentKind, ProducerInvoiceKey: producerInvoiceKey,
      NfeStatus: nfeStatus, NfeStatusReason: nfeStatusReason, IsNfeReturn: isNfeReturn,
    }, sapMode);
  }

  /** Cria a contra-nota da escrituração e abre a tela dela, onde fica o "Emitir NF-e". */
  async onCreateCounterNote() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx || !(await confirmDialog(
      "Gerar a contra-nota desta escrituração ? Ela sai com a mesma natureza e os mesmos tributos, e referencia a chave da NF-e do produtor.",
      "Gerar contra-nota ?"))) {
      return;
    }

    this.setBusy(true);
    try {
      const action = (ctx.getModel() as ODataModel).bindContext(ServerRoutes.purchaseInvoicesCreateCounterNote);
      action.setParameter("Key", ctx.getProperty("Key"));
      await action.invoke();

      const key = action.getBoundContext().getProperty("value") as string;
      MessageToast.show("Contra-nota criada. Confira o transporte e os pesos e emita a NF-e.", { closeOnBrowserNavigation: false });
      this.navTo("purchaseInvoicesDetail", { id: key });
    } catch {
      // O handler global de mensagens do OData (Component) já mostrou o erro do servidor.
    } finally {
      this.setBusy(false);
    }
  }

  async onIssueNfe() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) return;

    // Contra-nota ou devolução do SAP: o SAP emite e escolhe a série; sem diálogo de série.
    if ((this.getModel("ui") as JSONModel).getProperty("/sapCounterNote") === true) {
      const question = isSapPurchaseReturn(this.sapFieldsOf(ctx), this.readSapMode()) ?
        "Emitir a NF-e desta devolução pelo SAP ?" : "Emitir a NF-e desta contra-nota pelo SAP ?";
      if (await confirmDialog(question)) {
        await this.runNfeAction(ServerRoutes.purchaseInvoicesIssueNfe, ctx);
      }
      return;
    }

    const series = await openNfeIssueDialog(this.getView(), {
      title: "Emitir NF-e", message: "Emitir a NF-e deste documento ?", confirmText: "Emitir NF-e",
      branchCode: ctx.getProperty("BranchCode") as string,
      documentSeries: ctx.getProperty("TaxDocumentSeries") as string,
      documentNumber: ctx.getProperty("TaxDocumentNumber") as string,
    });
    if (series === null) return;

    await this.runNfeAction(ServerRoutes.purchaseInvoicesIssueNfe, ctx, { Series: series });
  }

  async onConsultNfe() {
    const ctx = this.getView().getBindingContext() as Context;
    if (ctx) {
      await this.runNfeAction(ServerRoutes.purchaseInvoicesConsultNfe, ctx);
      this.refreshNfeCorrections();
    }
  }

  async onCompleteNfeConfirmation() {
    const ctx = this.getView().getBindingContext() as Context;
    if (ctx) {
      await this.runNfeAction(ServerRoutes.purchaseInvoicesCompleteNfeConfirmation, ctx);
    }
  }

  /**
   * Emitir/consultar/concluir: 400 traz a mensagem de pré-condição/prontidão; 200 traz o desfecho
   * (autorizada, rejeitada, denegada, em processamento). O documento é relido nos dois casos.
   */
  private async runNfeAction(url: string, ctx: Context, extra: Record<string, unknown> = {}) {
    this.setBusy(true);
    try {
      const result = await sendJson("POST", url, { Key: ctx.getProperty("Key") as string, ...extra });

      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }

      const message = nfeOutcomeMessage(odataValue<NfeOutcome>(result.data));
      if (message.type === "success") {
        MessageToast.show(message.text);
      } else if (message.type === "warning") {
        MessageBox.warning(message.text);
      } else {
        MessageBox.error(message.text);
      }
    } finally {
      await this.requestRefreshQuietly(ctx);
      void this.refreshDetailNfe(false);
      this.setBusy(false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Nota de entrada no SAP (SAPB1, GAC-1226)                            */
  /* ------------------------------------------------------------------ */

  /** Campos da nota no SAP do documento da view; todos ligados em algum controle da view (sem late property). */
  private sapFieldsOf(ctx: Context): CounterNoteSapFields {
    return {
      InvoiceStatus: ctx?.getProperty("InvoiceStatus") as string,
      IssuerType: ctx?.getProperty("IssuerType") as string,
      InvoiceType: ctx?.getProperty("InvoiceType") as string,
      TaxDocumentKind: ctx?.getProperty("TaxDocumentKind") as string,
      SapDocEntry: ctx?.getProperty("SapDocEntry") as number,
      SapDocNum: ctx?.getProperty("SapDocNum") as number,
      SapPendingReason: ctx?.getProperty("SapPendingReason") as string,
      SapAdopted: ctx?.getProperty("SapAdopted") as boolean,
      ProducerInvoiceKey: ctx?.getProperty("ProducerInvoiceKey") as string,
      IsNfeReturn: ctx?.getProperty("IsNfeReturn") as boolean,
      NfeStatus: ctx?.getProperty("NfeStatus") as string,
    };
  }

  /** `ui>/sapMode`: true = SAPB1, false = STANDALONE, undefined = ainda não lido. */
  private readSapMode(): boolean {
    return (this.getModel("ui") as JSONModel).getProperty("/sapMode") as boolean;
  }

  /**
   * Faixa de erro: último pedido do SAP recusado ou incerto. Só o documento acompanhado e não cancelado consulta (no
   * STANDALONE, fora do alcance ou cancelado a faixa fica vazia, sem chamada). Falha na leitura = sem faixa.
   */
  private async refreshSapLastError(ctx: Context, doc: CounterNoteSapFields): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;
    if (!ctx || !doc || !shouldReadPurchaseSapLastError(doc, this.readSapMode())) {
      uiModel.setProperty("/purchaseSapLastError", "");
      return;
    }

    let error = "";
    try {
      const result = await sendJson("GET", ServerRoutes.purchaseInvoicesSapLastError(ctx.getProperty("Key") as string));
      error = result.ok ? odataValue<string>(result.data) ?? "" : "";
    } catch {
      // sem resposta: sem faixa
    }
    // O usuário pode ter trocado de documento enquanto a resposta vinha.
    if (this.getView().getBindingContext() === ctx) {
      uiModel.setProperty("/purchaseSapLastError", error);
    }
  }

  /** Cabeçalho "Nota no SAP: n": regra em sapPurchaseNoteText. */
  sapNoteText(invoiceStatus: string, issuerType: string, invoiceType: string, taxDocumentKind: string,
    sapDocEntry: number, sapDocNum: number, producerInvoiceKey: string, isNfeReturn: boolean, sapMode?: boolean): string {
    return sapPurchaseNoteText({
      InvoiceStatus: invoiceStatus, IssuerType: issuerType, InvoiceType: invoiceType, TaxDocumentKind: taxDocumentKind,
      SapDocEntry: sapDocEntry, SapDocNum: sapDocNum, ProducerInvoiceKey: producerInvoiceKey, IsNfeReturn: isNfeReturn,
    }, sapMode);
  }

  isSapNoteVisible(invoiceStatus: string, issuerType: string, invoiceType: string, taxDocumentKind: string,
    sapDocEntry: number, sapDocNum: number, producerInvoiceKey: string, isNfeReturn: boolean, sapMode?: boolean): boolean {
    return this.sapNoteText(invoiceStatus, issuerType, invoiceType, taxDocumentKind, sapDocEntry, sapDocNum,
      producerInvoiceKey, isNfeReturn, sapMode) !== "";
  }

  /** Faixa de erro do SAP: regra em sapPurchaseErrorText (nunca no documento cancelado). */
  sapErrorText(lastError: string, sapMode?: boolean, invoiceStatus?: string): string {
    return sapPurchaseErrorText(lastError, sapMode, invoiceStatus);
  }

  isSapErrorVisible(lastError: string, sapMode?: boolean, invoiceStatus?: string): boolean {
    return sapPurchaseErrorText(lastError, sapMode, invoiceStatus) !== "";
  }

  /** Faixa de aviso (SapPendingReason, no Pendente e no Confirmado): regra em sapPurchasePendingWarning. */
  sapWarningText(sapPendingReason: string, sapMode?: boolean): string {
    return sapPurchasePendingWarning({ SapPendingReason: sapPendingReason }, sapMode);
  }

  isSapWarningVisible(sapPendingReason: string, sapMode?: boolean): boolean {
    return this.sapWarningText(sapPendingReason, sapMode) !== "";
  }

  /** "Atualizar situação": regra em canRefreshPurchaseSapStatus. */
  isSapRefreshVisible(invoiceStatus: string, issuerType: string, invoiceType: string, taxDocumentKind: string,
    sapDocEntry: number, sapPendingReason: string, lastError: string, sapMode?: boolean): boolean {
    return canRefreshPurchaseSapStatus({
      InvoiceStatus: invoiceStatus, IssuerType: issuerType, InvoiceType: invoiceType, TaxDocumentKind: taxDocumentKind,
      SapDocEntry: sapDocEntry, SapPendingReason: sapPendingReason,
    }, sapMode, lastError);
  }

  /**
   * "Atualizar situação" (SAPB1): adota a nota existente ou estorna o documento cuja nota foi cancelada no SAP; nunca
   * lança. 400 traz a mensagem do servidor; 200 traz a situação em que o documento ficou. Relê o documento e a faixa
   * de erro nos dois casos.
   */
  async onRefreshSapStatus() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.purchaseInvoicesRefreshSapStatus, { Key: ctx.getProperty("Key") as string });
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }

      const message = purchaseSapRefreshMessage(normalizePurchaseSapStatus(odataValue<unknown>(result.data)));
      if (message.type === "warning") {
        MessageBox.warning(message.text);
      } else {
        MessageToast.show(message.text);
      }
    } finally {
      // Também na recusa (400): o documento e as duas faixas são relidos.
      await this.requestRefreshQuietly(ctx);
      void this.refreshDetailNfe(false);
      this.setBusy(false);
    }
  }

  /** DANFE num diálogo, com Baixar no rodapé (DanfeViewer). */
  async onDanfe() {
    if ((this.getModel("ui") as JSONModel).getProperty("/sapCounterNote") === true) {
      await openSapDanfeViewer(ServerRoutes.purchaseInvoicesSapDanfe, this.getView().getBindingContext() as Context);
      return;
    }
    await openDanfeViewer(ServerRoutes.purchaseInvoicesDanfeReport, this.getView().getBindingContext() as Context);
  }

  /** E-mail da NF-e: destinatários do parceiro, edição e envio; o histórico recarrega ao final. */
  async onSendNfeEmail() {
    const key = this.getView().getBindingContext()?.getProperty("Key") as string;
    if (key) {
      await this.nfeEmail.send(key, (busy) => this.setBusy(busy));
    }
  }

  onRefreshNfeEmails() {
    const key = this.getView().getBindingContext()?.getProperty("Key") as string;
    if (key) {
      void this.nfeEmail.loadHistory(key);
    }
  }

  async onNfeXml() {
    const ctx = this.getView().getBindingContext() as Context;
    await this.downloadNfeXml(`${ServerRoutes.purchaseInvoicesNfeXml}(Key=${ctx.getProperty("Key") as string})`,
      `${ctx.getProperty("ChaveNFe") as string}-procNFe.xml`);
  }

  async onCompleteNfeCancellation() {
    const ctx = this.getView().getBindingContext() as Context;
    if (ctx) {
      await this.runNfeAction(ServerRoutes.purchaseInvoicesCompleteNfeCancellation, ctx);
    }
  }

  async onNfeCancellationXml() {
    const ctx = this.getView().getBindingContext() as Context;
    await this.downloadNfeXml(`${ServerRoutes.purchaseInvoicesNfeCancellationXml}(Key=${ctx.getProperty("Key") as string})`,
      `${ctx.getProperty("ChaveNFe") as string}-procEventoNFe.xml`);
  }

  async onVoidNfeNumber() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      return;
    }

    if (await runNfeVoidNumber(this.getView(), ServerRoutes.purchaseInvoicesVoidNfeNumber,
      ctx.getProperty("Key") as string, (busy) => this.setBusy(busy))) {
      try {
        await ctx.requestRefresh();
      } catch {
        // a releitura falhar não pode travar a tela
      }
    }
  }

  async onNfeVoidNumberXml() {
    const ctx = this.getView().getBindingContext() as Context;
    await this.downloadNfeXml(`${ServerRoutes.purchaseInvoicesNfeVoidNumberXml}(Key=${ctx.getProperty("Key") as string})`,
      `${ctx.getProperty("TaxDocumentSeries") as string}-${ctx.getProperty("TaxDocumentNumber") as string}-procInutNFe.xml`);
  }

  /** Último texto de CC-e recusado, por documento: reabre o diálogo com ele (limpo no sucesso). */
  private _failedNfeCorrection: FailedNfeCorrection;

  /** "Carta de Correção": diálogo pré-preenchido com a última carta; 200 traz a sequência registrada. */
  async onNfeCorrection() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx || !canSendNfeCorrection(ctx.getProperty("NfeStatus") as string, ctx.getProperty("InvoiceStatus") as string, ctx.getProperty("IssuerType") as string)) {
      return;
    }

    const key = ctx.getProperty("Key") as string;
    const last = await sendJson("GET",
      `${ServerRoutes.purchaseInvoicesNfeCorrections}?$filter=PurchaseInvoiceKey eq ${key}&$orderby=Sequence desc&$top=1&$select=Text`);
    const previous = last.ok ? (odataValue<{ Text: string }[]>(last.data) ?? [])[0]?.Text ?? "" : "";

    const text = await openNfeCorrectionDialog(this.getView(),
      pickNfeCorrectionPrefill(this._failedNfeCorrection, key, previous));
    if (text === null) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.purchaseInvoicesSendNfeCorrection, { Key: key, Text: text });
      if (!result.ok) {
        this._failedNfeCorrection = { key, text };
        MessageBox.error(result.message);
        return;
      }

      this._failedNfeCorrection = undefined;
      const outcome = odataValue<{ Sequence: number }>(result.data);
      MessageToast.show(`Carta de correção nº ${outcome.Sequence} registrada na SEFAZ.`);
    } finally {
      this.refreshNfeCorrections();
      this.setBusy(false);
    }
  }

  async onNfeCorrectionXml(event: Button$PressEvent) {
    const row = (event.getSource() as Control).getBindingContext() as Context;
    const ctx = this.getView().getBindingContext() as Context;
    const sequence = row.getProperty("Sequence") as number;
    await this.downloadNfeXml(
      `${ServerRoutes.purchaseInvoicesNfeCorrectionXml}(Key=${ctx.getProperty("Key") as string},Sequence=${sequence})`,
      `${ctx.getProperty("ChaveNFe") as string}-cce-${sequence}-procEventoNFe.xml`);
  }

  async onNfeCorrectionPdf(event: Button$PressEvent) {
    const row = (event.getSource() as Control).getBindingContext() as Context;
    await openNfeCorrectionViewer(ServerRoutes.purchaseInvoicesDanfeReport, this.getView().getBindingContext() as Context,
      row.getProperty("Sequence") as number);
  }

  private refreshNfeCorrections() {
    try {
      (this.byId("nfeCorrectionsTable") as Table)?.getBinding("rows")?.refresh();
    } catch {
      // tabela ainda não carregada: o próximo bind traz as cartas
    }
  }

  private async downloadNfeXml(url: string, fileName: string) {
    this.setBusy(true);
    try {
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(await readErrorMessage(response) || "Falha ao baixar o XML.");
      }

      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch (error) {
      MessageBox.error((error as Error)?.message || "Falha ao baixar o XML.");
    } finally {
      this.setBusy(false);
    }
  }

  private _nfeReturnDialog: Dialog;

  /** "Devolver": abre o diálogo com os itens da entrada e o saldo devolvível de cada um. */
  async onNfeReturn() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      return;
    }

    let rows: PurchaseReturnRow[] = [];
    this.setBusy(true);
    try {
      const result = await sendJson(
        "GET", `${ServerRoutes.purchaseInvoicesNfeReturnableItems}(Key=${ctx.getProperty("Key") as string})`);

      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }

      rows = odataValue<PurchaseReturnRow[]>(result.data) ?? [];
    } finally {
      this.setBusy(false);
    }

    if (!hasReturnableBalance(rows)) {
      MessageBox.information("Esta entrada não tem saldo a devolver.");
      return;
    }

    this.getView().setModel(new JSONModel({
      rows: prefillNfeReturnRows(rows).map((row) => ({ ...row, TypedItemNumber: null as number })),
      reason: "",
      busy: false,
      // A coluna "Item na NF" só existe na entrada de terceiro (a própria sempre tem o nItem da nossa emissão) e nunca
      // em SAPB1, onde o SAP monta a nota de crédito pelas linhas da nota de origem.
      thirdParty: ctx.getProperty("IssuerType") === "ThirdParty" && this.readSapMode() !== true,
    }), "nfeReturn");

    this._nfeReturnDialog ??= await DialogHelper.createDialog(
      this, "siagrob1.view.purchaseInvoices.fragments.NfeReturnDialog");
    this._nfeReturnDialog.open();
  }

  onCloseNfeReturn() {
    this._nfeReturnDialog?.close();
  }

  /** Cria a devolução própria e abre a tela dela, onde fica o "Emitir NF-e". */
  async onConfirmNfeReturn() {
    // Valor digitado que o tipo Float não leu deixa o número anterior no modelo: o Input fica em
    // Error e o que seria enviado não é o que está na tela.
    const invalidInput = this._nfeReturnDialog
      ?.findAggregatedObjects(true, (c) => c.isA("sap.m.Input") && (c as Input).getValueState() === ValueState.Error);

    if (invalidInput?.length) {
      MessageBox.warning("Corrija os campos marcados em vermelho.");
      return;
    }

    const ctx = this.getView().getBindingContext() as Context;
    const model = this.getView().getModel("nfeReturn") as JSONModel;
    const built = buildNfeReturnPayload(
      model.getProperty("/rows") as PurchaseReturnRow[], model.getProperty("/reason") as string);

    if (built.ok === false) {
      MessageBox.warning(built.message);
      return;
    }

    // SAPB1: sem `ItemNumbers` (o parâmetro é opcional no servidor); STANDALONE segue enviando.
    const sapMode = this.readSapMode() === true;
    const numbers = sapMode ? undefined : buildPurchaseItemNumbers(
      model.getProperty("/rows") as PurchaseReturnRow[], built.payload.OriginItemKeys,
      ctx.getProperty("IssuerType") === "ThirdParty");

    if (numbers?.ok === false) {
      MessageBox.warning(numbers.message);
      return;
    }

    model.setProperty("/busy", true);
    try {
      const action = (ctx.getModel() as ODataModel).bindContext(ServerRoutes.purchaseInvoicesCreateNfeReturn);
      action.setParameter("Key", ctx.getProperty("Key"));
      action.setParameter("OriginItemKeys", built.payload.OriginItemKeys);
      action.setParameter("Quantities", built.payload.Quantities);
      if (numbers?.ok === true) {
        // STANDALONE: sempre enviado, parâmetro declarado que falta faz a action chegar nula no servidor.
        action.setParameter("ItemNumbers", numbers.itemNumbers);
      }
      action.setParameter("Reason", built.payload.Reason);
      await action.invoke();

      const key = action.getBoundContext().getProperty("value") as string;
      this._nfeReturnDialog.close();
      MessageToast.show("Devolução criada. Confira os dados e emita a NF-e.", { closeOnBrowserNavigation: false });
      this.navTo("purchaseInvoicesDetail", { id: key });
    } catch {
      // O handler global de mensagens do OData (Component) já mostrou o erro do servidor.
    } finally {
      model.setProperty("/busy", false);
    }
  }

  onBack() {
    this.navTo("purchaseInvoices");
  }

  onEdit() {
    const oContext = this.getView().getBindingContext() as Context;

    if (oContext) {
      this.navTo("purchaseInvoicesEdit", { id: oContext.getProperty("Key") as string });
    }
  }

  async onConfirm() {
    const ctx = this.getView().getBindingContext() as Context;

    if (!ctx) {
      MessageBox.error("Documento não carregado.");
      return;
    }

    // SAPB1, documento acompanhado: a pergunta avisa (condicional) do lançamento no SAP; o número vem do documento relido.
    const sapMode = this.readSapMode();
    if (!await confirmDialog(purchaseConfirmQuestion(this.sapFieldsOf(ctx), sapMode), "Confirmar documento")) {
      return;
    }

    await this.invokeAction("/PurchaseInvoicesConfirm(...)", ctx, () => {
      const doc = this.sapFieldsOf(ctx);
      return purchaseConfirmedMessage(hasSapPurchaseNote(doc, sapMode) ? doc.SapDocNum : undefined);
    });
  }

  async onReverseConfirm() {
    const ctx = this.getView().getBindingContext() as Context;

    if (!ctx) {
      return;
    }

    // SAPB1: a pergunta diz que a nota será cancelada no SAP. A nota é lida ANTES da ação: depois do estorno os campos
    // do SAP vêm limpos.
    const doc = this.sapFieldsOf(ctx);
    const sapMode = this.readSapMode();
    if (!await confirmDialog(purchaseReverseQuestion(doc, sapMode), "Estornar confirmação")) {
      return;
    }

    const hadSapNote = hasSapPurchaseNote(doc, sapMode);
    await this.invokeAction("/PurchaseInvoicesReverseConfirm(...)", ctx, () => purchaseReversedMessage(hadSapNote));
  }

  async onCancelInvoice() {
    const ctx = this.getView().getBindingContext() as Context;

    if (!ctx) {
      return;
    }

    // NF-e própria autorizada: o cancelamento vai pela SEFAZ, com justificativa.
    if (canCancelNfe(ctx.getProperty("NfeStatus") as string, ctx.getProperty("InvoiceStatus") as string)) {
      const justification = await openNfeCancelDialog(this.getView());
      if (justification !== null) {
        await this.runNfeAction(ServerRoutes.purchaseInvoicesCancelNfe, ctx, { Justification: justification });
      }
      return;
    }

    // Mesma regra do estorno: a pergunta avisa do cancelamento no SAP e a nota é lida antes da ação.
    const doc = this.sapFieldsOf(ctx);
    const sapMode = this.readSapMode();
    if (!await confirmDialog(purchaseCancelQuestion(doc, sapMode), "Cancelar documento")) {
      return;
    }

    const hadSapNote = hasSapPurchaseNote(doc, sapMode);
    await this.invokeAction("/PurchaseInvoicesCancel(...)", ctx, () => purchaseCancelledMessage(hadSapNote));
  }

  /**
   * Actions do ciclo de vida vão por `bindContext`, não por `callFunction`: é a forma do OData v4
   * no UI5.
   *
   * Confirmar, estornar e cancelar mantêm o operador no detalhe: é dali que ele segue (editar depois
   * do estorno, transmitir depois de confirmar). O documento é relido no lugar — situação, botões e o
   * bloco da NF-e dependem dele —, como já faz o runNfeAction.
   *
   * `messageOf` roda depois da releitura: a mensagem do Confirmar diz o número da nota que o SAP deu (GAC-1226). Na
   * falha o servidor já mostrou a mensagem (handler global do OData, como sempre); o documento e a faixa de erro do
   * SAP são relidos assim mesmo: o servidor pode ter gravado o aviso (`SapPendingReason`) justamente nesse caso (nota
   * cancelada no SAP e gravação do Siagro falhou), e sem a releitura a faixa de aviso só apareceria recarregando.
   */
  private async invokeAction(path: string, ctx: Context, messageOf: () => string) {
    const action = (ctx.getModel() as ODataModel).bindContext(path);
    action.setParameter("Key", ctx.getProperty("Key"));

    try {
      this.setBusy(true);
      try {
        await action.invoke();
      } catch (error) {
        await this.requestRefreshQuietly(ctx);
        void this.refreshSapLastError(ctx, this.sapFieldsOf(ctx));
        // Não relança: a recusa do servidor já foi mostrada pelo handler global, e relançar só gerava "Event Listener
        // for event 'press' failed" no console. O erro inesperado (sem resposta, exceção) continua aparecendo.
        const message = actionErrorMessageToShow(error);
        if (message) {
          MessageBox.error(message);
        }
        return;
      }

      await this.requestRefreshQuietly(ctx);
      MessageToast.show(messageOf());
      void this.refreshDetailNfe(false);
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Relê o documento; a releitura falhar não pode deixar a tela ocupada nem esconder o erro original. É o ponto único
   * da releitura depois de uma ação do documento: a "Cobertura fiscal" é relida junto (confirmar, estornar, cancelar,
   * emitir NF-e mudam os vínculos), na falha também, que o servidor pode ter mudado o estado. Sem a chave ligada a
   * seção não faz nada.
   */
  private async requestRefreshQuietly(ctx: Context): Promise<void> {
    try {
      await ctx.requestRefresh();
    } catch {
      // segue com o que já está na tela
    } finally {
      this._coverageRead = this._coverage.refresh();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Comentários                                                         */
  /* ------------------------------------------------------------------ */

  private _commentDialog: Dialog;

  private selectedCommentContext(): Context | null {
    const oTable = this.byId("purchaseInvoiceCommentsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione um comentário.");
      return null;
    }

    return oTable.getContextByIndex(selected) as Context;
  }

  /**
   * Autor ou admin. A permissão é decidida no SERVIDOR; isto só evita a viagem inútil.
   */
  private canModifyComment(oContext: Context): boolean {
    const sessionModel = this.getModel("sessionModel") as JSONModel;

    if (sessionModel?.getProperty("/isAdmin") === true) {
      return true;
    }

    const userName = (sessionModel?.getProperty("/userName") as string) ?? "";
    const author = (oContext.getProperty("CommentedBy") as string) ?? "";

    return userName !== "" && author.toLowerCase() === userName.toLowerCase();
  }

  async onAddComment() {
    if (!this.getView().getBindingContext()) {
      MessageBox.alert("Documento não carregado.");
      return;
    }

    this.prepareCommentDialog("Novo Comentário", "", null);
    await this.openCommentDialog();
  }

  async onEditComment() {
    const oContext = this.selectedCommentContext();

    if (!oContext) {
      return;
    }

    if (!this.canModifyComment(oContext)) {
      MessageBox.alert("Somente o autor do comentário pode alterá-lo.");
      return;
    }

    this.prepareCommentDialog(
      "Editar Comentário",
      oContext.getProperty("CommentText") as string,
      oContext.getProperty("Key") as string
    );

    await this.openCommentDialog();
  }

  /**
   * O diálogo trabalha sobre um buffer JSON, nunca sobre o contexto OData: two-way binding num
   * Detail deixaria um PATCH pendente no update group diferido e derrubaria o batch inteiro.
   * `key` nulo significa inclusão.
   */
  private prepareCommentDialog(title: string, text: string, key: string) {
    (this.getModel("viewModel") as JSONModel).setProperty("/commentDialog", {
      title,
      text: text ?? "",
      key,
    });
  }

  private async openCommentDialog() {
    this._commentDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.purchaseInvoices.fragments.PurchaseInvoiceCommentDialog"
    );

    this._commentDialog.open();
  }

  onCloseCommentDialog() {
    this._commentDialog?.close();
  }

  async onConfirmComment() {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const text = ((viewModel.getProperty("/commentDialog/text") as string) ?? "").trim();

    if (text === "") {
      MessageBox.alert("Informe o texto do comentário.");
      return;
    }

    const commentKey = viewModel.getProperty("/commentDialog/key") as string;
    const invoiceKey = (this.getView().getBindingContext() as Context)
      ?.getProperty("Key") as string;

    this.onCloseCommentDialog();
    this.setBusy(true);

    try {
      const oModel = this.getView().getModel() as ODataModel;

      if (commentKey) {
        const action = oModel.bindContext(this.api.purchaseInvoicesCommentUpdate);
        action.setParameter("Key", commentKey);
        action.setParameter("Text", text);
        await action.invoke();
        MessageToast.show("Comentário alterado.");
      } else {
        const action = oModel.bindContext(this.api.purchaseInvoicesCommentCreate);
        action.setParameter("InvoiceKey", invoiceKey);
        action.setParameter("Text", text);
        await action.invoke();
        MessageToast.show("Comentário incluído.");
      }

      this.refreshCommentsList();
    } catch (err) {
      MessageBox.error((err as Error).message || "Erro ao gravar o comentário.");
    } finally {
      this.setBusy(false);
    }
  }

  async onRemoveComment() {
    const oContext = this.selectedCommentContext();

    if (!oContext) {
      return;
    }

    if (!this.canModifyComment(oContext)) {
      MessageBox.alert("Somente o autor do comentário pode excluí-lo.");
      return;
    }

    if (!await confirmDialog("Excluir o comentário selecionado ?", "Excluir Comentário")) {
      return;
    }

    this.setBusy(true);

    try {
      const oModel = this.getView().getModel() as ODataModel;
      const action = oModel.bindContext(this.api.purchaseInvoicesCommentDelete);
      action.setParameter("Key", oContext.getProperty("Key") as string);
      await action.invoke();

      MessageToast.show("Comentário excluído.");
      this.refreshCommentsList();
    } catch (err) {
      MessageBox.error((err as Error).message || "Erro ao excluir o comentário.");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Recarrega a tabela de comentários (cache próprio, por `$$ownRequest`) e o log de alterações:
   * toda mutação de comentário grava linha no log.
   */
  private refreshCommentsList() {
    ((this.byId("purchaseInvoiceCommentsTable") as Table)
      ?.getBinding("rows") as ODataListBinding)?.refresh();

    ((this.byId("purchaseInvoiceChangeLogsTable") as Table)
      ?.getBinding("rows") as ODataListBinding)?.refresh();
  }

  /* ------------------------------------------------------------------ */
  /* Cobertura fiscal da compra (GAC-1226)                               */
  /* ------------------------------------------------------------------ */

  private static readonly COVERAGE_LINK_DIALOG = "siagrob1.view.purchaseInvoices.fragments.PurchaseCoverageLinkDialog";
  private static readonly COVERAGE_DISTRIBUTE_DIALOG = "siagrob1.view.purchaseInvoices.fragments.PurchaseCoverageDistributeDialog";
  private static readonly COVERAGE_REVERSE_DIALOG = "siagrob1.view.salesInvoices.fragments.CoverageReverseDialog";
  private static readonly CLOSE_REMITTANCES_DIALOG = "siagrob1.view.purchaseInvoices.fragments.CloseRemittancesDialog";

  /** "maria em 17/12/2026 10:00": quem e quando criou ou estornou o vínculo. */
  formatPurchaseCoverageWhoWhen(by: string, at: string): string {
    const when = at ? formatter.formatDateTime(at) : "";
    return [by, when].filter(Boolean).join(" em ");
  }

  /** Executa uma ação da cobertura por vez (duplo clique não grava duas vezes). */
  private async runCoverageAction(action: () => Promise<void>): Promise<void> {
    if (this._coverageInFlight) return;
    this._coverageInFlight = true;
    try {
      await action();
    } finally {
      this._coverageInFlight = false;
    }
  }

  private coverageModel(name: string): JSONModel {
    return this.getView().getModel(name) as JSONModel;
  }

  /** Atalho para o resumo da contra-nota (a cobertura da NF de produtor fica nela). */
  onPurchaseCoverageOpenCounterNote(): void {
    const key = (this.coverageModel("coverage")).getProperty("/CounterNoteKey") as string;
    if (key) this.navTo("purchaseInvoicesDetail", { id: key });
  }

  /* ---------------------------- Vincular / Planejar ---------------------------- */

  private linkDialogTable(): SapTable {
    return Fragment.byId(`${this.getView().getId()}_${Detail.COVERAGE_LINK_DIALOG}`, "purchaseCoverageDeliveriesTable") as SapTable;
  }

  /** "Vincular saldo" (Self) ou "Planejar cobertura" (Plan) da linha: lista os contratos que ela pode cobrir. */
  async onPurchaseCoverageLinkOpen(ev: Button$PressEvent): Promise<void> {
    const line = ev.getSource().getBindingContext("coverage")?.getObject() as PurchaseCoverageLine;
    if (!line?.PurchaseInvoiceItemKey) return;

    const carrier = this.coverageModel("coverage").getProperty("/Carrier") as PurchaseCoverageInvoice["Carrier"];
    const role = (this.getView().getBindingContext() as Context).getProperty("FutureDeliveryRole") as string;
    const isMother = role === "Mother";
    const motherKey = role === "Remittance" ? this.coverageModel("coverage").getProperty("/FutureDelivery/MotherKey") as string : "";
    this._coverageLine = line;
    this._coverageLimits = purchaseLinkLimits(line);
    this._coverageDeliveries.skip();
    const model = this.coverageModel("purchaseCoverageLink");
    // Sem contratos e sem escolha até a lista chegar: o Select com a chave antes dos itens abre vazio.
    model.setData({ ...purchaseLinkSeed(line, [], carrier, isMother), Busy: true });

    this._coverageLinkDialog ??= await DialogHelper.createDialog(this, Detail.COVERAGE_LINK_DIALOG);
    this.linkDialogTable()?.removeSelections(true);
    this._coverageLinkDialog.open();

    const [result, mother] = await Promise.all([
      sendJson("GET", ServerRoutes.purchaseCoverageLinkableContracts(line.PurchaseInvoiceItemKey)),
      motherKey ? this.readMotherCoverage(motherKey) : null,
    ]);
    if (this._coverageLine !== line) return;

    if (!result.ok) {
      model.setProperty("/LoadError", `Não foi possível listar os contratos: ${result.message}`);
      model.setProperty("/Busy", false);
      return;
    }

    const offered = remittanceContracts(normalizePurchaseCoverageContractOptions(result.data), motherKey, mother);
    const seed = purchaseLinkSeed(line, offered.Contracts, carrier, isMother);
    model.setProperty("/MotherWarning", offered.Warning);
    model.setProperty("/Contracts", seed.Contracts);
    // A chave só depois dos itens (Select).
    model.setProperty("/ContractKey", seed.ContractKey);
    model.setProperty("/Busy", false);
    await this.loadPurchaseDeliveries();
    if (offered.Error && this._coverageLine === line) {
      model.setProperty("/LoadError", offered.Error);
    }
  }

  /** Cobertura da NF mãe da remessa, para saber que contratos ela cobre; null se a leitura falhar. */
  private async readMotherCoverage(motherKey: string): Promise<PurchaseCoverageInvoice> {
    const result = await sendJson("GET", ServerRoutes.purchaseCoverageForInvoice(motherKey));
    const mother = result.ok ? normalizePurchaseCoverage(result.data) : null;
    return mother?.Enabled ? mother : null;
  }

  /** Entregas do contrato escolhido; escondidas e vazias com "Só o contrato". */
  private async loadPurchaseDeliveries(): Promise<void> {
    const model = this.coverageModel("purchaseCoverageLink");
    const line = this._coverageLine;
    const contractKey = model.getProperty("/ContractKey") as string;
    model.setProperty("/Deliveries", []);
    model.setProperty("/LoadError", "");
    this.linkDialogTable()?.removeSelections(true);
    if (!line || !contractKey || model.getProperty("/ContractOnly") === true) {
      // Pulou a leitura: cancela a que estiver em voo e solta o ocupado (a resposta velha é descartada).
      this._coverageDeliveries.skip();
      model.setProperty("/Busy", false);
      return;
    }

    const token = this._coverageDeliveries.start();
    model.setProperty("/Busy", true);
    const result = await sendJson("GET", ServerRoutes.purchaseCoverageLinkableDeliveries(line.PurchaseInvoiceItemKey, contractKey));
    // Velha: a leitura que a substituiu é dona do ocupado.
    if (!this._coverageDeliveries.finish(token)) return;
    try {
      if (!result.ok) {
        model.setProperty("/LoadError", `Não foi possível listar as entregas: ${result.message}`);
        return;
      }
      model.setProperty("/Deliveries", normalizePurchaseCoverageDeliveries(result.data));
    } finally {
      model.setProperty("/Busy", false);
    }
  }

  onPurchaseCoverageContractChange(): void {
    void this.loadPurchaseDeliveries();
  }

  onPurchaseCoverageContractOnlyChange(): void {
    void this.loadPurchaseDeliveries();
  }

  /** kg mudou: o R$ segue na proporção do saldo da linha (o usuário ainda pode corrigir o R$; a validação avisa). */
  onPurchaseCoverageQuantityChange(): void {
    const model = this.coverageModel("purchaseCoverageLink");
    if (!this._coverageLimits) return;
    const amount = proportionalLinkAmount(this._coverageLimits, model.getProperty("/QuantityText") as string);
    if (amount !== null) {
      model.setProperty("/AmountText", amount.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    }
    this.onPurchaseCoverageInputChange();
  }

  onPurchaseCoverageInputChange(): void {
    const model = this.coverageModel("purchaseCoverageLink");
    if (!this._coverageLimits) return;
    model.setProperty("/Message", validateLink(
      model.getProperty("/QuantityText") as string, model.getProperty("/AmountText") as string, this._coverageLimits));
  }

  async onPurchaseCoverageLinkConfirm(): Promise<void> {
    const model = this.coverageModel("purchaseCoverageLink");
    const line = this._coverageLine;
    const contractKey = model.getProperty("/ContractKey") as string;
    if (!line || !this._coverageLimits || !contractKey) return;

    const contractOnly = model.getProperty("/ContractOnly") === true;
    const delivery = contractOnly ? null
      : this.linkDialogTable()?.getSelectedItem()?.getBindingContext("purchaseCoverageLink")?.getObject() as PurchaseCoverageDelivery;
    if (!contractOnly && !delivery) {
      model.setProperty("/Message", "Escolha o romaneio ou marque \"Só o contrato\".");
      return;
    }

    const quantityText = model.getProperty("/QuantityText") as string;
    const amountText = model.getProperty("/AmountText") as string;
    const message = validateLink(quantityText, amountText, this._coverageLimits);
    if (message) {
      model.setProperty("/Message", message);
      return;
    }

    const isPlan = this.coverageModel("coverage").getProperty("/IsPlan") === true;
    await this.runCoverageAction(async () => {
      model.setProperty("/Busy", true);
      model.setProperty("/Message", "");
      try {
        // kg e R$ vão como número (o OData recusa decimal como texto).
        const result = await sendJson("POST",
          isPlan ? ServerRoutes.purchaseCoveragePlanSave : ServerRoutes.purchaseCoverageCreateLink, {
            PurchaseInvoiceItemKey: line.PurchaseInvoiceItemKey,
            PurchaseContractKey: contractKey,
            ...(delivery ? { StorageTransactionKey: delivery.StorageTransactionKey } : {}),
            Quantity: parseBrNumber(quantityText),
            Amount: parseBrNumber(amountText),
          });
        if (!result.ok) {
          // A recusa do servidor fica no diálogo, que continua aberto.
          model.setProperty("/Message", result.message);
          return;
        }
        this._coverageLinkDialog.close();
        this._coverageLine = null;
        MessageToast.show(isPlan ? "Cobertura planejada." : "Saldo vinculado.");
      } finally {
        model.setProperty("/Busy", false);
        // Também depois de uma recusa: o saldo pode ter mudado por outra gravação.
        await this._coverage.refresh();
      }
    });
  }

  onPurchaseCoverageLinkClose(): void {
    this._coverageLine = null;
    this._coverageDeliveries.skip();
    this._coverageLinkDialog?.close();
  }

  /* ---------------------------- Distribuir nas entregas ---------------------------- */

  /** "Distribuir nas entregas": reparte o kg do vínculo sem romaneio entre as entregas do contrato. */
  async onPurchaseCoverageDistributeOpen(ev: Button$PressEvent): Promise<void> {
    const link = ev.getSource().getBindingContext("coverage")?.getObject() as PurchaseCoverageLink;
    if (!link?.Key) return;

    this._coverageDistributeLink = link;
    const model = this.coverageModel("purchaseCoverageDistribute");
    model.setData({
      Description: `Contrato ${link.ContractCode || "-"}: distribua até ${formatKg(link.Quantity)} kg (${formatBrl(link.Amount)}) nos romaneios.`,
      Rows: [],
      Message: "",
      LoadError: "",
      Busy: true,
    });
    this._coverageDistributeDialog ??= await DialogHelper.createDialog(this, Detail.COVERAGE_DISTRIBUTE_DIALOG);
    this._coverageDistributeDialog.open();

    const token = this._coverageDistributeLoad.start();
    const result = await sendJson("GET",
      ServerRoutes.purchaseCoverageLinkableDeliveries(link.PurchaseInvoiceItemKey, link.PurchaseContractKey));
    // Velha (fechou ou reabriu): quem a substituiu é dono do ocupado.
    if (!this._coverageDistributeLoad.finish(token)) return;

    if (!result.ok) {
      model.setProperty("/LoadError", `Não foi possível listar as entregas: ${result.message}`);
    } else {
      model.setProperty("/Rows", normalizePurchaseCoverageDeliveries(result.data).map(d => ({
        StorageTransactionKey: d.StorageTransactionKey,
        Code: d.Code,
        Date: d.Date,
        BalanceQuantity: d.BalanceQuantity,
        Quantity: "",
      })));
    }
    model.setProperty("/Busy", false);
  }

  onPurchaseCoverageDistributeChange(): void {
    const model = this.coverageModel("purchaseCoverageDistribute");
    const link = this._coverageDistributeLink;
    if (!link) return;
    // Zerado pelo usuário não é erro de digitação: a mensagem de "informe ao menos uma" só vem no Distribuir.
    const rows = model.getProperty("/Rows") as { Quantity: string }[];
    const message = validatePurchaseDistribution(link.Quantity, rows);
    model.setProperty("/Message", rows.every(r => !r.Quantity) ? "" : message);
  }

  async onPurchaseCoverageDistributeConfirm(): Promise<void> {
    const model = this.coverageModel("purchaseCoverageDistribute");
    const link = this._coverageDistributeLink;
    if (!link) return;

    const rows = model.getProperty("/Rows") as { StorageTransactionKey: string; Quantity: string }[];
    const message = validatePurchaseDistribution(link.Quantity, rows);
    if (message) {
      model.setProperty("/Message", message);
      return;
    }

    await this.runCoverageAction(async () => {
      model.setProperty("/Busy", true);
      model.setProperty("/Message", "");
      try {
        // Listas paralelas; kg como número.
        const result = await sendJson("POST", ServerRoutes.purchaseCoverageDistribute,
          { Key: link.Key, ...purchaseDistributionPayload(rows) });
        if (!result.ok) {
          model.setProperty("/Message", result.message);
          return;
        }
        this._coverageDistributeDialog.close();
        this._coverageDistributeLink = null;
        MessageToast.show("Vínculo distribuído nas entregas.");
      } finally {
        model.setProperty("/Busy", false);
        await this._coverage.refresh();
      }
    });
  }

  onPurchaseCoverageDistributeClose(): void {
    this._coverageDistributeLoad.skip();
    this._coverageDistributeLink = null;
    this._coverageDistributeDialog?.close();
  }

  /* ---------------------------- Estornar / remover plano ---------------------------- */

  /** "Estornar": pede o motivo (o diálogo é o da cobertura de venda, no modelo `coverageReverse`). */
  async onPurchaseCoverageReverseOpen(ev: Button$PressEvent): Promise<void> {
    const link = ev.getSource().getBindingContext("coverage")?.getObject() as PurchaseCoverageLink;
    if (!link?.Key) return;

    this._coverageReverseKey = link.Key;
    this.coverageModel("coverageReverse").setData({
      Reason: "",
      Touched: false,
      Busy: false,
      Description: purchaseReverseDescription(link),
    });
    this._coverageReverseDialog ??= await DialogHelper.createDialog(this, Detail.COVERAGE_REVERSE_DIALOG);
    this._coverageReverseDialog.open();
  }

  async onCoverageReverseConfirm(): Promise<void> {
    const model = this.coverageModel("coverageReverse");
    const reason = ((model.getProperty("/Reason") as string) ?? "").trim();
    if (!reason) {
      // A mesma mensagem do servidor, no campo.
      model.setProperty("/Reason", "");
      model.setProperty("/Touched", true);
      MessageToast.show("Informe o motivo do estorno do vínculo.");
      return;
    }

    await this.runCoverageAction(async () => {
      model.setProperty("/Busy", true);
      try {
        const result = await sendJson("POST", ServerRoutes.fiscalCoverageReverseLink,
          { Key: this._coverageReverseKey, Reason: reason });
        if (!result.ok) {
          // O diálogo compartilhado não tem faixa de aviso: a recusa sai em MessageBox e ele continua aberto.
          MessageBox.error(result.message);
          return;
        }
        this._coverageReverseDialog.close();
        MessageToast.show("Vínculo estornado.");
      } finally {
        model.setProperty("/Busy", false);
        await this._coverage.refresh();
      }
    });
  }

  onCoverageReverseClose(): void {
    this._coverageReverseDialog?.close();
  }

  /** "Remover" do plano de cobertura. */
  async onPurchaseCoveragePlanRemove(ev: Button$PressEvent): Promise<void> {
    const plan = ev.getSource().getBindingContext("coverage")?.getObject() as { Key: string; ContractCode: string; Quantity: number };
    if (!plan?.Key) return;
    if (!(await confirmDialog(`Remover o plano de ${formatKg(plan.Quantity)} kg no contrato ${plan.ContractCode || "-"}?`))) return;

    await this.runCoverageAction(async () => {
      try {
        const result = await sendJson("POST", ServerRoutes.purchaseCoveragePlanRemove, { Key: plan.Key });
        if (!result.ok) {
          MessageBox.error(result.message);
          return;
        }
        MessageToast.show("Plano removido.");
      } finally {
        await this._coverage.refresh();
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Entrega futura (GAC-1226 parte B)                                   */
  /* ------------------------------------------------------------------ */

  /**
   * Ação ligada ao documento (`PurchaseInvoices(chave)/Default.X`). Devolve se deu certo. A recusa do servidor já sai no
   * MessageBox do handler global do OData. Depois, dando certo ou não, relê o documento e a cobertura, de onde vem o saldo.
   */
  private async invokeFutureDeliveryAction(
    path: string, ctx: Context, successText: string, parameters: Record<string, string> = {}): Promise<boolean> {
    const action = (ctx.getModel() as ODataModel).bindContext(path, ctx);
    Object.entries(parameters).forEach(([name, value]) => action.setParameter(name, value));

    let done = false;
    this.setBusy(true);
    try {
      await action.invoke();
      done = true;
      MessageToast.show(successText);
    } catch (error) {
      const message = actionErrorMessageToShow(error);
      if (message) MessageBox.error(message);
    }

    try {
      await this.requestRefreshQuietly(ctx);
      await this._coverageRead;
      void this.refreshDetailNfe(false);
    } finally {
      this.setBusy(false);
    }
    return done;
  }

  async onMarkAsFutureDeliveryMother(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    await this.runCoverageAction(async () => {
      if (!await confirmDialog("Marcar este documento como NF mãe de entrega futura ? Os vínculos com o contrato passam a gerar o "
        + "título a pagar.", "Marcar como NF mãe")) return;
      await this.invokeFutureDeliveryAction(ServerRoutes.purchaseInvoicesMarkAsFutureDeliveryMother, ctx,
        "Documento marcado como NF mãe.");
    });
  }

  async onCloseRemittancesOpen(): Promise<void> {
    this._closeRemittancesKey = this.getView().getBindingContext()?.getProperty("Key") as string;
    this.coverageModel("closeRemittances").setData({ Reason: "", Touched: false, Busy: false });
    this._closeRemittancesDialog ??= await DialogHelper.createDialog(this, Detail.CLOSE_REMITTANCES_DIALOG);
    this._closeRemittancesDialog.open();
  }

  async onCloseRemittancesConfirm(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    // Outro documento na tela, ou nenhum: o motivo digitado não era para ele.
    if (!ctx || ctx.getProperty("Key") !== this._closeRemittancesKey) {
      this._closeRemittancesDialog.close();
      return;
    }

    const model = this.coverageModel("closeRemittances");
    const reason = ((model.getProperty("/Reason") as string) ?? "").trim();
    if (!reason) {
      model.setData({ Reason: "", Touched: true, Busy: false });
      return;
    }

    await this.runCoverageAction(async () => {
      model.setProperty("/Busy", true);
      try {
        // Recusado, o diálogo continua aberto com o motivo digitado.
        if (await this.invokeFutureDeliveryAction(ServerRoutes.purchaseInvoicesCloseFutureDeliveryRemittances, ctx,
          "Remessas encerradas.", { Reason: reason })) {
          this._closeRemittancesDialog.close();
        }
      } finally {
        model.setProperty("/Busy", false);
      }
    });
  }

  onCloseRemittancesCancel(): void {
    this._closeRemittancesDialog?.close();
  }

  async onReopenRemittances(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    await this.runCoverageAction(async () => {
      if (!await confirmDialog("Reabrir as remessas desta NF mãe ?", "Reabrir remessas")) return;
      await this.invokeFutureDeliveryAction(ServerRoutes.purchaseInvoicesReopenFutureDeliveryRemittances, ctx, "Remessas reabertas.");
    });
  }

  /** Remessa adotada do SAP sem a NF mãe: escolhe entre as mães confirmadas do mesmo emitente. */
  async onInformFutureDeliveryMother(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    // A escolha fica fora da guarda: enquanto a lista está aberta nenhuma ação está em andamento.
    const mother = await this.selectFutureDeliveryMother(ctx.getProperty("CardCode") as string);
    if (!mother) return;
    await this.runCoverageAction(async () => {
      await this.invokeFutureDeliveryAction(ServerRoutes.purchaseInvoicesSetFutureDeliveryMother, ctx, "NF mãe informada.",
        { MotherKey: mother.key });
    });
  }

  onOpenFutureDeliveryMother(): void {
    const key = this.coverageModel("coverage").getProperty("/FutureDelivery/MotherKey") as string;
    if (key) this.navTo("purchaseInvoicesDetail", { id: key });
  }

  onOpenRemittance(ev: Link$PressEvent): void {
    const key = ev.getSource().getBindingContext("coverage")?.getProperty("Key") as string;
    if (key) this.navTo("purchaseInvoicesDetail", { id: key });
  }
}
