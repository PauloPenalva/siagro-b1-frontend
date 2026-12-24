import { Route$MatchedEvent } from "sap/ui/core/routing/Route";
import Context from "sap/ui/model/odata/v4/Context";
import JSONModel from "sap/ui/model/json/JSONModel";
import { BaseController } from "./BaseController";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import MessageToast from "sap/m/MessageToast";
import MessageBox from "sap/m/MessageBox";
import Dialog from "sap/m/Dialog";
import Input, { Input$LiveChangeEvent } from "sap/m/Input";
import { ValueState } from "sap/ui/core/library";
import Table from "sap/ui/table/Table";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import { openNfeIssueDialog } from "siagrob1/dialogs/NfeIssueDialog";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { sendJson, odataCollection, odataValue, readErrorMessage } from "siagrob1/helpers/FetchHelpers";
import { runNfeAction } from "siagrob1/helpers/NfeActionRunner";
import {
  canTransmitNfe, salesInvoiceCancelRoute, fiscalFilesAvailable, isCancelEnabled,
  canSendNfeCorrection, pickNfeCorrectionPrefill, FailedNfeCorrection,
  isTransmitNfeVisible, sapStatusRefreshMessage, NfeOutcome,
  isConfirmButtonVisible, canTransmitSalesReturnNfe, canInformSalesReturnTaxDocument, canRemoveSalesReturnTaxDocument,
  canCompleteNfeConfirmation, salesReturnTaxDocumentLabel, accessKeyCounterText, normalizeAccessKeyInput,
  isSalesInvoiceReverseVisible,
  numberAndSeriesFromAccessKey,
  isReturnTaxDocumentFormComplete, SalesReturnTaxDocumentFields,
} from "siagrob1/helpers/NfeHelpers";
import { localIsoDate } from "siagrob1/helpers/DateHelpers";
import {
  confirmCancelWithWarnings, loadSalesInvoiceCancelWarnings, openNfeCancelDialog,
} from "siagrob1/dialogs/NfeCancelDialog";
import { runNfeVoidNumber } from "siagrob1/dialogs/NfeVoidNumberAction";
import { NfeReturnRow, prefillNfeReturnRows, hasReturnableBalance, buildNfeReturnPayload } from "siagrob1/helpers/NfeReturnHelpers";
import { IcmsComplementRow, complementRowsFrom, buildIcmsComplementPayload, canComplementIcms } from "siagrob1/helpers/SalesIcmsComplementHelpers";
import { TAX_TOTALS_SELECT } from "siagrob1/helpers/InvoiceTaxTotalsHelpers";
import { LINE_CHARGES_SELECT, summarizeInvoiceCharges } from "siagrob1/helpers/InvoiceChargeTotalsHelpers";
import { openDanfeViewer, openSapDanfeViewer, openNfeCorrectionViewer } from "siagrob1/dialogs/DanfeViewer";
import { openNfeCorrectionDialog } from "siagrob1/dialogs/NfeCorrectionDialog";
import { Button$PressEvent } from "sap/m/Button";
import Control from "sap/ui/core/Control";
import SapTable from "sap/m/Table";
import { ListBase$SelectionChangeEvent, ListBase$UpdateFinishedEvent } from "sap/m/ListBase";
import { Link$PressEvent } from "sap/m/Link";
import NfeEmailHelper from "siagrob1/controller/common/NfeEmailHelper";
import { showCteFreights, suspendCteFreights } from "siagrob1/helpers/CteFreightsBinding";
import FiscalCoverageSection from "siagrob1/helpers/FiscalCoverageSection";
import {
  CoverageLinkDelivery, CoverageLinkLimits, FiscalCoverageSummary, InvoiceCoverageLine, InvoiceCoverageLink, InvoiceCoverageView,
  formatBrl, formatKg, invoiceCoverageView, linkableCoverageDeliveries, linkLimits, normalizeCoverage, parseBrNumber,
  suggestLink, validateLink, linkLimitText, proportionalLinkAmount, adjustmentAllocateSeed, canReverseCoverageLink,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import CustomerReturnDialog, { customerReturnAllocateSeed } from "siagrob1/helpers/CustomerReturnDialog";
import FiscalAdjustmentDialog from "siagrob1/helpers/FiscalAdjustmentDialog";
import { AdjustmentType, citedInvoiceFrom, citedInvoiceUrl, citedOriginKeyFrom, citedOriginKeyUrl, isFiscalOnlyInvoice, sameKey } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import formatter from "siagrob1/model/formatter";
import Fragment from "sap/ui/core/Fragment";
import Log from "sap/base/Log";

/**
 * @namespace siagrob1.controller.salesInvoices
 */
export default class Detail extends BaseController {

	private nfeEmail: NfeEmailHelper;

  /** Cobertura fiscal (GAC-1226 §5.4 e §9): modelo `coverage`; desligada, só as opções da sessão. */
  private _coverage: FiscalCoverageSection<InvoiceCoverageView>;
  private _coverageLinkDialog: Dialog;
  private _coverageReverseDialog: Dialog;
  /** Linha da NF do "Vincular saldo" aberto (os limites dependem dela e da entrega escolhida). */
  private _coverageLine: InvoiceCoverageLine;
  private _coverageLimits: CoverageLinkLimits;
  private _coverageReverseKey: string;
  private _coverageInFlight = false;
  /** Rateio do documento de ajuste (T13): um diálogo por view, reaberto a cada "Ratear". */
  private _adjustment: FiscalAdjustmentDialog;
  /** Rateio da devolução do cliente (parte B, rateio com sinal): escolhido por `coverage>/Summary/IssuedByCustomer`. */
  private _customerReturn: CustomerReturnDialog;

	onInit(): void  {	
		this.nfeEmail = new NfeEmailHelper(this.getView(), 1, ServerRoutes.salesInvoicesSendNfeEmail);
		this._coverage = new FiscalCoverageSection(this.getView(), ServerRoutes.fiscalCoverageForInvoice, invoiceCoverageView,
			"Não foi possível ler a cobertura fiscal do documento");
		this.getView().setModel(new JSONModel({}), "coverageLink");
		this.getView().setModel(new JSONModel({}), "coverageReverse");
		// Rateio gravado: o resumo é relido, como depois de vincular ou estornar (a seção mostra o "a ratear" novo).
		this._adjustment = new FiscalAdjustmentDialog({
			controller: this,
			view: this.getView(),
			onAllocated: () => void this._coverage.refresh(),
		});
		this._customerReturn = new CustomerReturnDialog({
			controller: this,
			view: this.getView(),
			onAllocated: () => void this._coverage.refresh(),
		});
		this.bindTransportGroupVisibility();
		this.getRouter().getRoute("salesInvoicesDetail").attachPatternMatched((ev) => this.detailRouteMatched(ev));
	}

	private detailRouteMatched(ev: Route$MatchedEvent) {
		// O saldo da fatura de armazenagem é só da inclusão (Faturar); aqui vale o vínculo gravado.
		(this.getModel("ui") as JSONModel).setProperty("/storageInvoice", null);
    this.resetDocNumberMode();
		const {id} = ev.getParameter("arguments") as {id: string };
    const uiModel = this.getModel("ui") as JSONModel;

		if (id != null) {

      uiModel.setProperty("/editable", false);
      uiModel.setProperty("/canPickContract", false);
      uiModel.setProperty("/cteFreightCount", 0);
      suspendCteFreights(this.byId("cteFreightsTable") as SapTable);
      // O quadro "Tributos" do documento anterior não pode aparecer enquanto as linhas deste não chegam.
      uiModel.setProperty("/taxTotals", { visible: false, rows: [] });
      uiModel.setProperty("/chargeTotals", summarizeInvoiceCharges([]));
      // A view sobrevive à troca de documento: a NF citada do anterior não pode ficar à vista.
      uiModel.setProperty("/citedInvoice", null);

			const sPath = `/SalesInvoices(${id})`;
			// A grade de itens não mostra tributo; sem o $select explícito o autoExpandSelect não os busca e o
			// quadro "Tributos" somaria nada; idem para os quatro valores da seção Totais.
			this.bindElement(sPath, { $expand: `Items($select=${TAX_TOTALS_SELECT},${LINE_CHARGES_SELECT})` });
			this.attachDocumentTotalRefresh();
			showCteFreights(this.byId("cteFreightsTable") as SapTable, "SalesInvoiceKey", id);
			this.nfeEmail.reset();
			void this.nfeEmail.loadHistory(id);
			void this.refreshTaxLockFromContext();
			void this.refreshNfeHeaderFromContext();
			void this.refreshSapNfeState(id);
			void this.refreshNfeReturnFromContext();
			void this.refreshIcmsComplementFromContext();
			void this._coverage.open(id);
			void this.refreshCitedInvoice(id);

			return;
		}

	}

	/** A seção "CT-e de frete" só aparece quando há algum. */
	onCteFreightsUpdated(ev: ListBase$UpdateFinishedEvent): void {
		(this.getModel("ui") as JSONModel).setProperty("/cteFreightCount", ev.getParameter("total") ?? 0);
	}

	/** Abre o CT-e de frete da linha da lista. */
	onOpenCteFreight(ev: Link$PressEvent): void {
		const key = (ev.getSource().getBindingContext() as Context)?.getProperty("PurchaseInvoice/Key") as string;
		if (key) this.navTo("purchaseInvoicesDetail", { id: key });
	}

	onEdit() {
    const oContext = this.getView().getBindingContext() as Context
    if (oContext) {
      this.navTo("salesInvoicesEdit", {id: oContext.getProperty("Key") as string });
    }
  }

  /** Remessa para depósito: volta para a liberação de origem. */
  onOpenShipmentRelease(): void {
    const key = (this.getView().getBindingContext() as Context)?.getProperty("ShipmentReleaseKey") as string;
    if (key) this.navTo("shipmentReleasesDetail", { id: key });
  }

  /** Nota de custódia: volta para o romaneio de origem. */
  onOpenCustodyTransaction(): void {
    const key = (this.getView().getBindingContext() as Context)?.getProperty("CustodyStorageTransactionKey") as string;
    if (key) this.navTo("storageTransactionsDetail", { id: key });
  }

  async onConfirm() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.error("Contexto inválido.")
      return;
    }

    if (await DialogHelper.confirmDialog("Confirmar documento de saída ?")) {
      await this.invokeAction("/SalesInvoicesConfirm(...)", ctx, "Documento de saída confirmado com sucesso.");
    }
  }

  /**
   * Formatter do "Transmitir NF-e": STANDALONE segue a regra de sempre (Confirmado, NF-e nunca emitida ou rejeitada);
   * SAPB1 exige o esboço criado no SAP e a nota ainda inexistente.
   */
  isNfeTransmittable(invoiceStatus: string, nfeStatus: string, sapDraftEntry: number,
    sapDocEntry: number, sapMode?: boolean): boolean {
    return canTransmitNfe({
      InvoiceStatus: invoiceStatus, NfeStatus: nfeStatus, SapDraftEntry: sapDraftEntry, SapDocEntry: sapDocEntry,
    }, sapMode);
  }

  /** Formatter do "Confirmar": regra em `isConfirmButtonVisible` (a devolução própria também confirma primeiro). */
  isConfirmVisible(invoiceType: string): boolean {
    return isConfirmButtonVisible(invoiceType);
  }

  /** Documento da view como os campos que os formatters da nota da devolução recebem (todos targetType any). */
  private static returnFields(isNfeReturn: boolean, invoiceStatus: string, nfeStatus: string,
    issuedByThirdParty: boolean, invoiceType?: string): SalesReturnTaxDocumentFields {
    return {
      IsNfeReturn: isNfeReturn, InvoiceStatus: invoiceStatus, NfeStatus: nfeStatus,
      TaxDocumentIssuedByThirdParty: issuedByThirdParty, InvoiceType: invoiceType,
    };
  }

  /**
   * Selo da situação da nota no cabeçalho: só na devolução acompanhada pela nota que tem rótulo (a ainda Pendente não
   * tem — revisão final A-M6/N5).
   */
  isSalesReturnTaxDocumentTracked(isNfeReturn: boolean, invoiceStatus: string, nfeStatus: string,
    issuedByThirdParty: boolean): boolean {
    return salesReturnTaxDocumentLabel(Detail.returnFields(isNfeReturn, invoiceStatus, nfeStatus, issuedByThirdParty)) !== "";
  }

  /**
   * "Estornar" visível: regra em `isSalesInvoiceReverseVisible` (teste no navegador N2). O tipo entra porque o
   * complemento e a devolução fiscal (GAC-1226) não desfazem a confirmação.
   */
  isReverseVisible(invoiceType: string, isNfeReturn: boolean, shipmentLoadRefusalKey: string, shipmentLoadKey: string): boolean {
    return isSalesInvoiceReverseVisible({
      InvoiceType: invoiceType, IsNfeReturn: isNfeReturn, ShipmentLoadRefusalKey: shipmentLoadRefusalKey,
      ShipmentLoadKey: shipmentLoadKey,
    });
  }

  /** "Transmitir NF-e" da devolução confirmada com nota pendente: regra em `canTransmitSalesReturnNfe`. */
  isSalesReturnTransmitVisible(invoiceType: string, isNfeReturn: boolean, invoiceStatus: string, nfeStatus: string,
    issuedByThirdParty: boolean, sapDraftEntry: number, sapDocEntry: number, sapMode?: boolean): boolean {
    return canTransmitSalesReturnNfe({
      ...Detail.returnFields(isNfeReturn, invoiceStatus, nfeStatus, issuedByThirdParty, invoiceType),
      SapDraftEntry: sapDraftEntry, SapDocEntry: sapDocEntry,
    }, sapMode);
  }

  /** "Informar Nota Fiscal" da devolução: regra em `canInformSalesReturnTaxDocument`. */
  isSalesReturnInformVisible(invoiceType: string, isNfeReturn: boolean, invoiceStatus: string, nfeStatus: string,
    issuedByThirdParty: boolean, sapMode?: boolean): boolean {
    return canInformSalesReturnTaxDocument(
      Detail.returnFields(isNfeReturn, invoiceStatus, nfeStatus, issuedByThirdParty, invoiceType), sapMode);
  }

  /** "Remover nota informada": regra em `canRemoveSalesReturnTaxDocument` (só STANDALONE). */
  isSalesReturnRemoveVisible(invoiceType: string, isNfeReturn: boolean, invoiceStatus: string, nfeStatus: string,
    issuedByThirdParty: boolean, sapMode?: boolean): boolean {
    return canRemoveSalesReturnTaxDocument(
      Detail.returnFields(isNfeReturn, invoiceStatus, nfeStatus, issuedByThirdParty, invoiceType), sapMode);
  }

  /** "Concluir confirmação": regra em `canCompleteNfeConfirmation`. */
  isCompleteNfeConfirmationVisible(invoiceStatus: string, nfeStatus: string, isNfeReturn: boolean,
    nfeConfirmationError: string, sapMode?: boolean): boolean {
    return canCompleteNfeConfirmation({
      InvoiceStatus: invoiceStatus, NfeStatus: nfeStatus, IsNfeReturn: isNfeReturn, NfeConfirmationError: nfeConfirmationError,
    }, sapMode);
  }

  /** SAPB1: grava o modo e o último erro devolvido pelo SAP (vazio = nenhum) para a tira de erro do cabeçalho. */
  private async refreshSapNfeState(key?: string): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/sapLastError", "");
    try {
      await this.modeReady;
    } catch {
      return;
    }
    if (uiModel.getProperty("/sapMode") !== true) {
      return;
    }

    const id = key ?? (this.getView().getBindingContext()?.getProperty("Key") as string);
    if (!id) {
      return;
    }
    const result = await sendJson("GET", ServerRoutes.salesInvoicesSapLastError(id));
    // O usuário pode ter trocado de documento enquanto a resposta vinha.
    const currentKey = this.getView().getBindingContext()?.getProperty("Key") as string;
    if (result.ok && (!currentKey || currentKey === id)) {
      uiModel.setProperty("/sapLastError", odataValue<string>(result.data) ?? "");
    }
  }

  /**
   * "Transmitir NF-e" visível (regra em `isTransmitNfeVisible`): em SAPB1 só o documento com esboço criado no SAP.
   */
  isTransmitNfeVisible(nfeFlow: boolean, invoiceType: string, isNfeReturn: boolean, taxDocumentKind: string,
    sapDraftEntry: number, sapMode?: boolean): boolean {
    return isTransmitNfeVisible({
      InvoiceType: invoiceType, IsNfeReturn: isNfeReturn, TaxDocumentKind: taxDocumentKind, SapDraftEntry: sapDraftEntry,
    }, nfeFlow, sapMode);
  }

  /**
   * SAPB1: relê no SAP a situação da nota. Nota não transmitida ou aguardando o SAP tem texto próprio; os demais
   * desfechos são os da transmissão. O documento é relido e a tira da pendência SAP mostra o motivo, se houver.
   */
  async onRefreshSapStatus() {
    const ctx = this.getView().getBindingContext() as Context;
    if (ctx) {
      await this.runNfeAction(ServerRoutes.salesInvoicesRefreshSapStatus, ctx, {}, sapStatusRefreshMessage);
    }
  }

  async onIssueNfe() {
    const ctx = this.getView().getBindingContext() as Context;
    // Documento já confirmado (Normal ou devolução com nota pendente): a NF-e é transmitida. Devolução própria ainda
    // Pendente e complemento de ICMS: emitir é o que confirma.
    const verb = (ctx?.getProperty("IsNfeReturn") === true && ctx?.getProperty("InvoiceStatus") === "Pending")
      || ctx?.getProperty("InvoiceType") === "IcmsComplement"
      ? "Emitir" : "Transmitir";
    if (!ctx) return;

    // Resolve o modo antes de escolher o caminho: a flag pode ainda não ter chegado do servidor.
    try {
      await this.modeReady;
    } catch {
      MessageBox.error("Não foi possível identificar o modo de integração. Tente novamente.");
      return;
    }
    // SAPB1: o esboço já existe no SAP e a série vem dele; o diálogo de série lê a Configuração da NF-e do STANDALONE.
    if ((this.getModel("ui") as JSONModel).getProperty("/sapMode") === true) {
      if (await confirmDialog(`${verb} a NF-e deste documento ?`)) {
        await this.runNfeAction(ServerRoutes.salesInvoicesIssueNfe, ctx);
      }
      return;
    }

    const series = await openNfeIssueDialog(this.getView(), {
      title: `${verb} NF-e`, message: `${verb} a NF-e deste documento ?`, confirmText: `${verb} NF-e`,
      branchCode: ctx.getProperty("BranchCode") as string,
      documentSeries: ctx.getProperty("TaxDocumentSeries") as string,
      documentNumber: ctx.getProperty("TaxDocumentNumber") as string,
    });
    if (series === null) return;

    await this.runNfeAction(ServerRoutes.salesInvoicesIssueNfe, ctx, { Series: series });
  }

  async onConsultNfe() {
    const ctx = this.getView().getBindingContext() as Context;
    if (ctx) {
      await this.runNfeAction(ServerRoutes.salesInvoicesConsultNfe, ctx);
      this.refreshNfeCorrections();
    }
  }

  async onCompleteNfeConfirmation() {
    const ctx = this.getView().getBindingContext() as Context;
    if (ctx) {
      await this.runNfeAction(ServerRoutes.salesInvoicesCompleteNfeConfirmation, ctx);
    }
  }

  /**
   * Emitir/consultar/concluir: 400 traz a mensagem de pré-condição/prontidão; 200 traz o desfecho
   * (autorizada, rejeitada, denegada, em processamento). O documento é relido nos dois casos.
   */
  private async runNfeAction(url: string, ctx: Context, extra: Record<string, unknown> = {},
    messageOf?: (outcome: NfeOutcome) => { type: "success" | "warning" | "error"; text: string }) {
    this.setBusy(true);
    try {
      await runNfeAction(url, { Key: ctx.getProperty("Key") as string, ...extra }, messageOf);
    } finally {
      try {
        await ctx.requestRefresh();
      } catch {
        // a releitura falhar não pode deixar a tela ocupada
      }
      void this.refreshSapNfeState();
      // Emitir, cancelar e conferir mudam a situação dos vínculos (GAC-1226 §5.3). Desligada: nada.
      void this._coverage.refresh();
      this.setBusy(false);
    }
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

  /** DANFE num diálogo, com Baixar no rodapé (DanfeViewer). */
  async onDanfe() {
    const ctx = this.getView().getBindingContext() as Context;
    // SAPB1: o PDF vem do add-on do SAP (GET); STANDALONE segue gerando pelo Reports.
    if ((this.getModel("ui") as JSONModel).getProperty("/sapMode") === true) {
      await openSapDanfeViewer(ServerRoutes.salesInvoicesSapDanfe, ctx);
      return;
    }
    await openDanfeViewer(ServerRoutes.danfeReport, ctx);
  }

  /** Formatter do DANFE/XML: regra em `fiscalFilesAvailable` (nunca a nota do cliente da devolução em SAPB1). */
  areFiscalFilesAvailable(nfeStatus: string, sapDocEntry: number, issuedByThirdParty: boolean, sapMode?: boolean): boolean {
    return fiscalFilesAvailable({
      NfeStatus: nfeStatus, SapDocEntry: sapDocEntry, TaxDocumentIssuedByThirdParty: issuedByThirdParty,
    }, sapMode);
  }

  /** Formatter do "Cancelar": regra em `isCancelEnabled`. */
  isCancelAvailable(invoiceStatus: string, nfeStatus: string, nfeStatusReason: string, sapMode?: boolean): boolean {
    return isCancelEnabled(invoiceStatus, nfeStatus, nfeStatusReason, sapMode);
  }

  async onNfeXml() {
    const ctx = this.getView().getBindingContext() as Context;
    await this.downloadNfeXml(`${ServerRoutes.salesInvoicesNfeXml}(Key=${ctx.getProperty("Key") as string})`,
      `${ctx.getProperty("ChaveNFe") as string}-procNFe.xml`);
  }

  async onCompleteNfeCancellation() {
    const ctx = this.getView().getBindingContext() as Context;
    if (ctx) {
      await this.runNfeAction(ServerRoutes.salesInvoicesCompleteNfeCancellation, ctx);
    }
  }

  async onNfeCancellationXml() {
    const ctx = this.getView().getBindingContext() as Context;
    await this.downloadNfeXml(`${ServerRoutes.salesInvoicesNfeCancellationXml}(Key=${ctx.getProperty("Key") as string})`,
      `${ctx.getProperty("ChaveNFe") as string}-procEventoNFe.xml`);
  }

  async onVoidNfeNumber() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      return;
    }

    if (await runNfeVoidNumber(this.getView(), ServerRoutes.salesInvoicesVoidNfeNumber,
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
    await this.downloadNfeXml(`${ServerRoutes.salesInvoicesNfeVoidNumberXml}(Key=${ctx.getProperty("Key") as string})`,
      `${ctx.getProperty("TaxDocumentSeries") as string}-${ctx.getProperty("TaxDocumentNumber") as string}-procInutNFe.xml`);
  }

  /** Último texto de CC-e recusado, por documento: reabre o diálogo com ele (limpo no sucesso). */
  private _failedNfeCorrection: FailedNfeCorrection;

  /** "Carta de Correção": diálogo pré-preenchido com a última carta; 200 traz a sequência registrada. */
  async onNfeCorrection() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx || !canSendNfeCorrection(ctx.getProperty("NfeStatus") as string, ctx.getProperty("InvoiceStatus") as string)) {
      return;
    }

    const key = ctx.getProperty("Key") as string;
    const last = await sendJson("GET",
      `${ServerRoutes.salesInvoicesNfeCorrections}?$filter=SalesInvoiceKey eq ${key}&$orderby=Sequence desc&$top=1&$select=Text`);
    const previous = last.ok ? (odataValue<{ Text: string }[]>(last.data) ?? [])[0]?.Text ?? "" : "";

    const text = await openNfeCorrectionDialog(this.getView(),
      pickNfeCorrectionPrefill(this._failedNfeCorrection, key, previous));
    if (text === null) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.salesInvoicesSendNfeCorrection, { Key: key, Text: text });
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
      `${ServerRoutes.salesInvoicesNfeCorrectionXml}(Key=${ctx.getProperty("Key") as string},Sequence=${sequence})`,
      `${ctx.getProperty("ChaveNFe") as string}-cce-${sequence}-procEventoNFe.xml`);
  }

  async onNfeCorrectionPdf(event: Button$PressEvent) {
    const row = (event.getSource() as Control).getBindingContext() as Context;
    await openNfeCorrectionViewer(ServerRoutes.danfeReport, this.getView().getBindingContext() as Context,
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

  /** "Devolver": abre o diálogo com os itens da venda e o saldo devolvível de cada um. */
  async onNfeReturn() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      return;
    }

    let rows: NfeReturnRow[] = [];
    this.setBusy(true);
    try {
      const result = await sendJson(
        "GET", `${ServerRoutes.salesInvoicesNfeReturnableItems}(Key=${ctx.getProperty("Key") as string})`);

      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }

      rows = odataValue<NfeReturnRow[]>(result.data) ?? [];
    } finally {
      this.setBusy(false);
    }

    if (!hasReturnableBalance(rows)) {
      MessageBox.information("Esta venda não tem saldo a devolver.");
      return;
    }

    this.getView().setModel(new JSONModel({ rows: prefillNfeReturnRows(rows), reason: "", busy: false }), "nfeReturn");

    this._nfeReturnDialog ??= await DialogHelper.createDialog(
      this, "siagrob1.view.salesInvoices.fragments.NfeReturnDialog");
    this._nfeReturnDialog.open();
  }

  onCloseNfeReturn() {
    this._nfeReturnDialog?.close();
  }

  /** Cria a devolução própria e abre a tela dela, onde ficam o "Confirmar" e, depois, a nota (GAC-1226). */
  async onConfirmNfeReturn() {
    // Valor digitado que o tipo Float não leu deixa o número anterior no modelo: o Input fica em
    // Error e o que seria enviado não é o que está na tela.
    const invalidInput = this._nfeReturnDialog
      ?.findAggregatedObjects(true, (c) => c.isA("sap.m.Input") && (c as Input).getValueState() === ValueState.Error);

    if (invalidInput?.length) {
      MessageBox.warning("Corrija as quantidades marcadas em vermelho.");
      return;
    }

    const ctx = this.getView().getBindingContext() as Context;
    const model = this.getView().getModel("nfeReturn") as JSONModel;
    const built = buildNfeReturnPayload(
      model.getProperty("/rows") as NfeReturnRow[], model.getProperty("/reason") as string);

    if (built.ok === false) {
      MessageBox.warning(built.message);
      return;
    }

    model.setProperty("/busy", true);
    try {
      const action = (ctx.getModel() as ODataModel).bindContext(ServerRoutes.salesInvoicesCreateNfeReturn);
      action.setParameter("Key", ctx.getProperty("Key"));
      action.setParameter("OriginItemKeys", built.payload.OriginItemKeys);
      action.setParameter("Quantities", built.payload.Quantities);
      action.setParameter("Reason", built.payload.Reason);
      await action.invoke();

      const key = action.getBoundContext().getProperty("value") as string;
      this._nfeReturnDialog.close();
      MessageToast.show("Devolução criada. Confira os dados e confirme a devolução.", { closeOnBrowserNavigation: false });
      this.navTo("salesInvoicesDetail", { id: key });
    } catch {
      // O handler global de mensagens do OData (Component) já mostrou o erro do servidor.
    } finally {
      model.setProperty("/busy", false);
    }
  }

  /**
   * Formatter do botão "Complementar ICMS": a mesma regra do servidor (venda Normal, Confirmada, NF-e Autorizada,
   * emitida pelo Siagro). Quem decide de fato é a action; isto só evita oferecer o que voltaria recusado.
   */
  isIcmsComplementAvailable(invoiceType: string, invoiceStatus: string, nfeStatus: string, taxDocumentKind: string,
    taxLocked: boolean): boolean {
    return canComplementIcms({
      InvoiceType: invoiceType, InvoiceStatus: invoiceStatus, NfeStatus: nfeStatus,
      TaxDocumentKind: taxDocumentKind, taxLocked: taxLocked === true,
    });
  }

  private _icmsComplementDialog: Dialog;

  /**
   * "Complementar ICMS": abre o diálogo com os itens da venda, base e ICMS zerados. Os itens vêm das linhas já
   * carregadas na grade (todas: a coleção expandida chega inteira com o documento). O valor da linha é calculado
   * aqui como o servidor faz (quantidade × preço, 2 casas): `Total` é derivado e não entra no $select.
   */
  async onIcmsComplement() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      return;
    }

    const binding = (this.byId("tableSalesInvoicesItems") as Table)?.getBinding("rows") as ODataListBinding;
    const items = (binding?.getAllCurrentContexts() ?? []).map((item) => ({
      Key: item.getProperty("Key") as string,
      ItemCode: item.getProperty("ItemCode") as string,
      ItemName: item.getProperty("ItemName") as string,
      Quantity: Number(item.getProperty("Quantity") ?? 0),
      Total: Math.round(Number(item.getProperty("Quantity") ?? 0) * Number(item.getProperty("UnitPrice") ?? 0) * 100) / 100,
    }));

    if (items.length === 0) {
      MessageBox.information("Esta venda não tem itens para complementar.");
      return;
    }

    this.getView().setModel(new JSONModel({ rows: complementRowsFrom(items), busy: false }), "icmsComplement");

    this._icmsComplementDialog ??= await DialogHelper.createDialog(
      this, "siagrob1.view.salesInvoices.fragments.IcmsComplementDialog");
    this._icmsComplementDialog.open();
  }

  onCloseIcmsComplement() {
    this._icmsComplementDialog?.close();
  }

  /** Cria o complemento de ICMS e abre a tela dele, onde fica o "Emitir NF-e". */
  async onConfirmIcmsComplement() {
    // Valor que o tipo Float não aceitou (texto, negativo) deixa o número anterior no modelo: o Input fica em Error
    // e o que seria enviado não é o que está na tela.
    const invalidInput = this._icmsComplementDialog
      ?.findAggregatedObjects(true, (c) => c.isA("sap.m.Input") && (c as Input).getValueState() === ValueState.Error);

    if (invalidInput?.length) {
      MessageBox.warning("Corrija os valores marcados em vermelho.");
      return;
    }

    const ctx = this.getView().getBindingContext() as Context;
    const model = this.getView().getModel("icmsComplement") as JSONModel;
    const payload = buildIcmsComplementPayload(model.getProperty("/rows") as IcmsComplementRow[]);

    if (payload.OriginItemKeys.length === 0) {
      MessageBox.warning("Informe a base e o valor do ICMS de ao menos um item.");
      return;
    }

    model.setProperty("/busy", true);
    try {
      const action = (ctx.getModel() as ODataModel).bindContext(ServerRoutes.salesInvoicesCreateIcmsComplement);
      action.setParameter("Key", ctx.getProperty("Key"));
      action.setParameter("OriginItemKeys", payload.OriginItemKeys);
      action.setParameter("IcmsBases", payload.IcmsBases);
      action.setParameter("IcmsValues", payload.IcmsValues);
      await action.invoke();

      const key = action.getBoundContext().getProperty("value") as string;
      this._icmsComplementDialog.close();
      MessageToast.show("Complemento de ICMS criado. Confira os valores e emita a NF-e.", { closeOnBrowserNavigation: false });
      this.navTo("salesInvoicesDetail", { id: key });
    } catch {
      // O handler global de mensagens do OData (Component) já mostrou o erro do servidor.
    } finally {
      model.setProperty("/busy", false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Nota da devolução emitida pelo cliente (GAC-1226 §6.4)              */
  /* ------------------------------------------------------------------ */

  private _returnTaxDocumentDialog: Dialog;

  /** Contador do campo da chave de acesso ("dígitos/44"). */
  accessKeyCounter(accessKey: string): string {
    return accessKeyCounterText(accessKey);
  }

  /** Confirmar do diálogo: os quatro campos e a chave com 44 dígitos (o resto o servidor confere). */
  isReturnTaxDocumentFormComplete(number: string, series: string, accessKey: string, issueDate: string): boolean {
    return isReturnTaxDocumentFormComplete({ Number: number, Series: series, AccessKey: accessKey, IssueDate: issueDate });
  }

  /** "Informar Nota Fiscal": diálogo com número, série, chave e data de emissão (hoje, pelo calendário local). */
  async onInformReturnTaxDocument() {
    if (!this.getView().getBindingContext()) {
      return;
    }

    this.getView().setModel(new JSONModel({
      Number: "", Series: "", AccessKey: "", IssueDate: localIsoDate(new Date()), busy: false,
    }), "returnTaxDocument");

    this._returnTaxDocumentDialog ??= await DialogHelper.createDialog(
      this, "siagrob1.view.salesInvoices.fragments.ReturnTaxDocumentDialog");
    this._returnTaxDocumentDialog.open();
  }

  onCloseReturnTaxDocument() {
    this._returnTaxDocumentDialog?.close();
  }

  /**
   * Chave só com dígitos, no máximo 44 (a colada da consulta da SEFAZ vem com espaços e pontos). Completa, preenche
   * número e série que ainda estiverem vazios.
   */
  onReturnAccessKeyLiveChange(ev: Input$LiveChangeEvent) {
    const model = this.getView().getModel("returnTaxDocument") as JSONModel;
    const digits = normalizeAccessKeyInput(ev.getParameter("value"));
    model.setProperty("/AccessKey", digits);
    if (ev.getSource().getValue() !== digits) {
      ev.getSource().setValue(digits);
    }

    const fromKey = numberAndSeriesFromAccessKey(digits);
    if (fromKey) {
      if (!(model.getProperty("/Number") as string)?.trim()) model.setProperty("/Number", fromKey.number);
      if (!(model.getProperty("/Series") as string)?.trim()) model.setProperty("/Series", fromKey.series);
    }
  }

  /**
   * Grava a nota do cliente. As validações (dígito verificador, modelo, número/série, CNPJ do cliente, chave repetida,
   * situação da devolução) são do servidor e voltam 400 com a mensagem. O desfecho não tem o estado "informada": o
   * documento é relido.
   */
  async onConfirmReturnTaxDocument() {
    const ctx = this.getView().getBindingContext() as Context;
    const model = this.getView().getModel("returnTaxDocument") as JSONModel;
    const form = model.getData() as { Number: string; Series: string; AccessKey: string; IssueDate: string };
    if (!ctx || !isReturnTaxDocumentFormComplete(form)) {
      return;
    }

    model.setProperty("/busy", true);
    try {
      const result = await sendJson("POST", ServerRoutes.salesReturnsInformTaxDocument, {
        Key: ctx.getProperty("Key") as string,
        Number: form.Number.trim(),
        Series: form.Series.trim(),
        AccessKey: form.AccessKey,
        // Edm.DateTimeOffset: o servidor usa só a data.
        IssueDate: `${form.IssueDate}T00:00:00Z`,
      });
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }

      this._returnTaxDocumentDialog.close();
      MessageToast.show("Nota do cliente informada.");
      await this.refreshAfterReturnTaxDocument(ctx);
    } finally {
      model.setProperty("/busy", false);
    }
  }

  /** "Remover nota informada" (STANDALONE): a devolução volta a "Nota pendente". */
  async onRemoveReturnTaxDocument() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx || !(await confirmDialog("Remover a nota do cliente informada nesta devolução?", "Remover nota informada"))) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.salesReturnsRemoveTaxDocument, { Key: ctx.getProperty("Key") as string });
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }

      MessageToast.show("Nota informada removida. A devolução voltou a ficar com nota pendente.");
      await this.refreshAfterReturnTaxDocument(ctx);
    } finally {
      this.setBusy(false);
    }
  }

  private async refreshAfterReturnTaxDocument(ctx: Context) {
    try {
      await ctx.requestRefresh();
    } catch {
      // a releitura falhar não pode travar a tela
    }
    this.refreshCommentsList();
  }

  async onReverse() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.error("Contexto inválido.")
      return;
    }

    if (await DialogHelper.confirmDialog("Estornar documento de saída ?")) {
      await this.invokeAction("/SalesInvoicesReverseConfirm(...)", ctx, "Documento de saída estornado com sucesso.");
    }
  }

  async onCancel() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.error("Contexto inválido.")
      return;
    }

    // Resolve o modo antes de escolher o caminho: em SAPB1 o Siagro não cancela NF-e na SEFAZ.
    try {
      await this.modeReady;
    } catch {
      MessageBox.error("Não foi possível identificar o modo de integração. Tente novamente.");
      return;
    }

    // Caminho decidido em `salesInvoiceCancelRoute` (NfeHelpers): SEFAZ no STANDALONE; TaxPlus em SAPB1 (venda ou
    // devolução de NF-e própria), sem justificativa quando o pedido já está aberto (o servidor só o continua) ou quando
    // a devolução tem a nota do cliente (o servidor recusa com a mensagem do caso); senão, o cancelamento comum.
    const route = salesInvoiceCancelRoute({
      NfeStatus: ctx.getProperty("NfeStatus") as string,
      InvoiceStatus: ctx.getProperty("InvoiceStatus") as string,
      SapDraftEntry: ctx.getProperty("SapDraftEntry") as number,
      SapDocEntry: ctx.getProperty("SapDocEntry") as number,
      NfeStatusReason: ctx.getProperty("NfeStatusReason") as string,
      IsNfeReturn: ctx.getProperty("IsNfeReturn") as boolean,
      TaxDocumentIssuedByThirdParty: ctx.getProperty("TaxDocumentIssuedByThirdParty") as boolean,
    }, (this.getModel("ui") as JSONModel).getProperty("/sapMode") as boolean);

    // Aviso da cobertura fiscal (GAC-1226 §8) nos dois diálogos; desligada, nenhuma requisição e o diálogo de hoje. O
    // caminho sem justificativa só continua um pedido já aberto: não abre diálogo, e o servidor recusa dependentes.
    const warningsFor = () => loadSalesInvoiceCancelWarnings(ctx.getProperty("Key") as string, (busy) => this.setBusy(busy));

    switch (route) {
      case "SefazWithJustification":
      case "SapWithJustification": {
        const warnings = await warningsFor();
        const justification = await openNfeCancelDialog(this.getView(), undefined, warnings.lines, warnings.blocked);
        if (justification !== null) {
          await this.runNfeAction(ServerRoutes.salesInvoicesCancelNfe, ctx, { Justification: justification });
        }
        return;
      }
      case "SapWithoutJustification":
        await this.runNfeAction(ServerRoutes.salesInvoicesCancelNfe, ctx, { Justification: "" });
        return;
      default:
        if (await confirmCancelWithWarnings(this.getView(), "Cancelar documento de saída ?", await warningsFor())) {
          await this.invokeAction("/SalesInvoicesCancel(...)", ctx, "Documento de saída cancelado com sucesso.");
        }
    }
  }

  /**
   * Confirmar, estornar e cancelar mantêm o operador no detalhe: é dali que ele segue (editar depois
   * do estorno, transmitir depois de confirmar). O documento é relido no lugar — situação e botões
   * dependem dele —, como já faz o runNfeAction.
   */
  private async invokeAction(path: string, ctx: Context, message: string) {
    const action = (ctx.getModel() as ODataModel).bindContext(path);
    action.setParameter("Key", ctx.getProperty("Key"));

    this.setBusy(true);
    try {
      await action.invoke();
      MessageToast.show(message);

      try {
        await ctx.requestRefresh();
      } catch {
        // a releitura falhar não pode deixar a tela ocupada
      }
      void this._coverage.refresh();
    } finally {
      this.setBusy(false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Cobertura fiscal (GAC-1226 §5.4 e §9)                               */
  /* ------------------------------------------------------------------ */

  private static readonly COVERAGE_LINK_DIALOG = "siagrob1.view.salesInvoices.fragments.CoverageLinkDialog";
  private static readonly COVERAGE_REVERSE_DIALOG = "siagrob1.view.salesInvoices.fragments.CoverageReverseDialog";

  /** "maria em 17/12/2026 10:00": quem e quando criou ou estornou o vínculo. */
  formatCoverageWhoWhen(by: string, at: string): string {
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

  /** "Conferir chave" da nota informada à mão (§5.3): pergunta ao TaxPlus se a chave está autorizada. */
  async onCoverageVerifyKey(): Promise<void> {
    const key = (this.getView().getBindingContext() as Context)?.getProperty("Key") as string;
    if (!key) return;

    await this.runCoverageAction(async () => {
      this.setBusy(true);
      try {
        const result = await sendJson("POST", ServerRoutes.fiscalCoverageVerifyKey, { Key: key });
        if (!result.ok) {
          MessageBox.error(result.message);
          return;
        }

        switch (odataValue<string>(result.data)) {
          case "Verified":
            MessageToast.show("Chave confirmada: a nota está autorizada e o vínculo passa a contar no Fiscal.");
            break;
          case "NotAuthorized":
            MessageBox.warning("A chave existe no TaxPlus, mas a nota não está autorizada. O vínculo continua pendente.");
            break;
          case "NoKey":
            MessageBox.warning("O documento não tem chave de acesso válida (44 dígitos). Informe a nota com a chave.");
            break;
          default:
            MessageBox.warning("O TaxPlus não encontrou esta chave. O vínculo continua pendente.");
        }
      } finally {
        this.setBusy(false);
        // Também depois de uma recusa: a situação pode ter mudado no servidor (outra pessoa, varredura).
        await this._coverage.refresh();
      }
    });
  }

  /** "Vincular saldo" da linha: lista as entregas que ela pode cobrir. */
  async onCoverageLinkOpen(ev: Button$PressEvent): Promise<void> {
    const line = ev.getSource().getBindingContext("coverage")?.getObject() as InvoiceCoverageLine;
    if (!line?.SalesInvoiceItemKey) return;

    this._coverageLine = line;
    this._coverageLimits = null;
    const model = this.getView().getModel("coverageLink") as JSONModel;
    model.setData({
      ItemCode: line.ItemCode,
      ItemName: line.ItemName,
      LineText: `Saldo da linha da NF: ${formatKg(line.RemainingQuantity)} kg e ${formatBrl(line.RemainingAmount)}.`,
      Deliveries: [],
      HasSelection: false,
      QuantityText: "",
      AmountText: "",
      Message: "",
      LimitText: "",
      LoadError: "",
      Busy: true,
    });

    this._coverageLinkDialog ??= await DialogHelper.createDialog(this, Detail.COVERAGE_LINK_DIALOG);
    this.coverageLinkTable()?.removeSelections(true);
    this._coverageLinkDialog.open();

    const result = await sendJson("GET", ServerRoutes.fiscalCoverageLinkableDeliveries(line.SalesInvoiceItemKey));
    if (this._coverageLine !== line) return;

    if (!result.ok) {
      model.setProperty("/LoadError", `Não foi possível listar as entregas: ${result.message}`);
    } else {
      // A coleção passa pelo mesmo normalizador do resumo (PascalCase ou camelCase, decimal em texto).
      // Entrega já coberta (sem falta conhecida) não é oferecida.
      const deliveries = normalizeCoverage({ Deliveries: odataCollection<unknown>(result.data) }).Deliveries;
      model.setProperty("/Deliveries", linkableCoverageDeliveries(line, deliveries));
    }
    model.setProperty("/Busy", false);
  }

  private coverageLinkTable(): SapTable {
    return Fragment.byId(`${this.getView().getId()}_${Detail.COVERAGE_LINK_DIALOG}`, "coverageLinkDeliveriesTable") as SapTable;
  }

  /**
   * Escolheu a entrega: sugere o máximo que cabe nos dois lados (saldo da linha e falta da entrega). Recompor o vínculo
   * estornado à mão da mesma NF na entrega vale só o saldo da linha (conferência real de 21/12/2026).
   */
  onCoverageLinkDeliverySelect(ev: ListBase$SelectionChangeEvent): void {
    const delivery = ev.getParameter("listItem")?.getBindingContext("coverageLink")?.getObject() as CoverageLinkDelivery;
    const model = this.getView().getModel("coverageLink") as JSONModel;
    if (!delivery || !this._coverageLine) return;

    const limits = linkLimits(this._coverageLine, delivery);
    const suggestion = suggestLink(limits);
    this._coverageLimits = limits;

    model.setProperty("/HasSelection", true);
    model.setProperty("/QuantityText", formatKg(suggestion.Quantity));
    model.setProperty("/AmountText",
      suggestion.Amount.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    model.setProperty("/LimitText", linkLimitText(limits));
    this.onCoverageLinkInputChange();
  }

  /** kg mudou: o R$ segue na proporção do saldo da linha (o usuário ainda pode corrigir o R$; a validação avisa). */
  onCoverageLinkQuantityChange(): void {
    const model = this.getView().getModel("coverageLink") as JSONModel;
    if (!this._coverageLimits) return;
    const amount = proportionalLinkAmount(this._coverageLimits, model.getProperty("/QuantityText") as string);
    if (amount !== null) {
      model.setProperty("/AmountText", amount.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    }
    this.onCoverageLinkInputChange();
  }

  onCoverageLinkInputChange(): void {
    const model = this.getView().getModel("coverageLink") as JSONModel;
    if (!this._coverageLimits) return;
    model.setProperty("/Message", validateLink(
      model.getProperty("/QuantityText") as string, model.getProperty("/AmountText") as string, this._coverageLimits));
  }

  async onCoverageLinkConfirm(): Promise<void> {
    const model = this.getView().getModel("coverageLink") as JSONModel;
    const delivery = this.coverageLinkTable()?.getSelectedItem()?.getBindingContext("coverageLink")?.getObject() as CoverageLinkDelivery;
    if (!delivery || !this._coverageLine || !this._coverageLimits) return;

    const quantityText = model.getProperty("/QuantityText") as string;
    const amountText = model.getProperty("/AmountText") as string;
    const message = validateLink(quantityText, amountText, this._coverageLimits);
    if (message) {
      model.setProperty("/Message", message);
      return;
    }

    await this.runCoverageAction(async () => {
      model.setProperty("/Busy", true);
      try {
        // kg e R$ vão como número (o OData recusa decimal como texto).
        const result = await sendJson("POST", ServerRoutes.fiscalCoverageCreateLink, {
          SalesInvoiceItemKey: this._coverageLine.SalesInvoiceItemKey,
          DeliveryItemKey: delivery.DeliveryItemKey,
          SalesContractKey: delivery.SalesContractKey,
          Quantity: parseBrNumber(quantityText),
          Amount: parseBrNumber(amountText),
        });
        if (!result.ok) {
          MessageBox.error(result.message);
          return;
        }
        this._coverageLinkDialog.close();
        MessageToast.show("Saldo vinculado.");
      } finally {
        model.setProperty("/Busy", false);
        // Também depois de uma recusa: o saldo pode ter mudado por outra gravação.
        await this._coverage.refresh();
      }
    });
  }

  onCoverageLinkClose(): void {
    this._coverageLine = null;
    this._coverageLinkDialog?.close();
  }

  /**
   * NF citada do complemento / devolução fiscal, para o link do cabeçalho. Duas leituras explícitas de escalares, sem
   * `$expand` (o GET por chave não carrega a navegação, e a navegação / propriedade tardia dão 404): (1) a chave da NF
   * citada no cabeçalho; (2) o número dessa NF. O resumo da cobertura não traz a NF citada, então, se o cabeçalho não
   * tem a chave (complemento que cita só pela linha), não há link. Só para ajuste. Resposta de outro documento (depois de
   * qualquer das duas esperas) é descartada; falha vai ao console, sem mensagem (o documento continua utilizável).
   */
  private async refreshCitedInvoice(id: string): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;
    const stale = (): boolean => !sameKey(this.getView().getBindingContext()?.getProperty("Key") as string, id);
    try {
      const type = await (this.getView().getBindingContext() as Context)?.requestProperty("InvoiceType") as string;
      if (!isFiscalOnlyInvoice(type) || stale()) return;

      const header = await sendJson("GET", citedOriginKeyUrl(ServerRoutes.salesInvoicesEntitySet, id));
      if (!header.ok || stale()) return;

      const originKey = citedOriginKeyFrom(header.data);
      if (!originKey) return;

      const origin = await sendJson("GET", citedInvoiceUrl(ServerRoutes.salesInvoicesEntitySet, originKey));
      if (!origin.ok || stale()) return;

      uiModel.setProperty("/citedInvoice", citedInvoiceFrom(origin.data));
    } catch (e) {
      Log.warning(`NF citada do documento ${id} não lida: ${(e as Error)?.message ?? ""}`, undefined, "salesInvoices.Detail");
    }
  }

  /** "Estornar vínculo" visível por vínculo (regra em `canReverseCoverageLink`). */
  canReverseLink(isAdjustmentLink: boolean, canManage: boolean, canManageAdjustments: boolean): boolean {
    return canReverseCoverageLink(isAdjustmentLink, { CanManage: canManage, CanManageAdjustments: canManageAdjustments });
  }

  /** Abre o detalhe da NF citada. */
  onOpenCitedInvoice(): void {
    const key = (this.getModel("ui") as JSONModel).getProperty("/citedInvoice/Key") as string;
    if (key) this.navTo("salesInvoicesDetail", { id: key });
  }

  /**
   * "Ratear" do documento de ajuste (T13: `openAllocate`). O que falta ratear e a marca de só valor vêm do resumo já
   * lido (`LineBalances`), não de conta do cliente. Gravado, o resumo é relido (`onAllocated`, no construtor).
   */
  async onCoverageAllocate(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    const coverage = this.getView().getModel("coverage") as JSONModel;
    const summary = coverage.getProperty("/Summary") as FiscalCoverageSummary;
    const type = summary?.AdjustmentKind as AdjustmentType;
    if (!ctx || !summary?.IsAdjustment || !isFiscalOnlyInvoice(type)) return;

    await this.runCoverageAction(async () => {
      const number = (ctx.getProperty("TaxDocumentNumber") as string) || (ctx.getProperty("InvoiceNumber") as string) || "";
      // Devolução do cliente: rateio com sinal, no diálogo dela (linha e já rateado do mesmo resumo).
      if (summary.IssuedByCustomer) {
        await this._customerReturn.openAllocate(customerReturnAllocateSeed(summary, {
          key: ctx.getProperty("Key") as string,
          documentText: number,
          cardCode: ctx.getProperty("CardCode") as string,
          cardName: ctx.getProperty("CardName") as string,
        }));
        return;
      }
      await this._adjustment.openAllocate({
        key: ctx.getProperty("Key") as string,
        type,
        documentText: number,
        cardCode: ctx.getProperty("CardCode") as string,
        cardName: ctx.getProperty("CardName") as string,
        ...adjustmentAllocateSeed(summary),
      });
    });
  }

  /** "Estornar vínculo": pede o motivo, obrigatório. */
  async onCoverageReverseOpen(ev: Button$PressEvent): Promise<void> {
    const link = ev.getSource().getBindingContext("coverage")?.getObject() as InvoiceCoverageLink;
    if (!link?.Key) return;

    this._coverageReverseKey = link.Key;
    (this.getView().getModel("coverageReverse") as JSONModel).setData({
      Reason: "",
      Touched: false,
      Busy: false,
      Description: `Entrega ${link.DeliveryNumber || "-"}, contrato ${link.ContractCode || "-"}: `
        + `${formatKg(link.Quantity)} kg e ${formatBrl(link.Amount)}.`,
    });
    this._coverageReverseDialog ??= await DialogHelper.createDialog(this, Detail.COVERAGE_REVERSE_DIALOG);
    this._coverageReverseDialog.open();
  }

  async onCoverageReverseConfirm(): Promise<void> {
    const model = this.getView().getModel("coverageReverse") as JSONModel;
    const reason = ((model.getProperty("/Reason") as string) ?? "").trim();
    if (!reason) {
      // A mesma mensagem do servidor (FiscalCoverageReverseLinkService), no campo.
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
          MessageBox.error(result.message);
          return;
        }
        this._coverageReverseDialog.close();
        MessageToast.show("Vínculo estornado.");
      } finally {
        model.setProperty("/Busy", false);
        // Também depois de uma recusa: o saldo pode ter mudado por outra gravação.
        await this._coverage.refresh();
      }
    });
  }

  onCoverageReverseClose(): void {
    this._coverageReverseDialog?.close();
  }

  /* ------------------------------------------------------------------ */
  /* Comentários                                                         */
  /* ------------------------------------------------------------------ */

  private _commentDialog: Dialog;

  /**
   * Comentário selecionado, ou `null` (já avisando o usuário) quando não há seleção.
   */
  private selectedCommentContext(): Context | null {
    const oTable = this.byId("salesInvoiceCommentsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione um comentário.");
      return null;
    }

    return oTable.getContextByIndex(selected) as Context;
  }

  /**
   * Só o autor altera ou exclui o próprio comentário; administrador pode qualquer um. Quem
   * decide de fato é o servidor (ContractCommentRules) - isto só evita oferecer uma ação que
   * voltaria recusada.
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
      "siagrob1.view.salesInvoices.fragments.SalesInvoiceCommentDialog"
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
        const action = oModel.bindContext(this.api.salesInvoicesCommentUpdate);
        action.setParameter("Key", commentKey);
        action.setParameter("Text", text);
        await action.invoke();
        MessageToast.show("Comentário alterado.");
      } else {
        const action = oModel.bindContext(this.api.salesInvoicesCommentCreate);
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

    const confirmed = await confirmDialog(
      "Excluir o comentário selecionado ?",
      "Excluir Comentário"
    );

    if (!confirmed) {
      return;
    }

    this.setBusy(true);

    try {
      const oModel = this.getView().getModel() as ODataModel;
      const action = oModel.bindContext(this.api.salesInvoicesCommentDelete);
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
   * Recarrega a tabela de comentários (cache próprio, por `$$ownRequest`) e o log de
   * alterações: toda mutação de comentário grava linha no log.
   */
  private refreshCommentsList() {
    const oBinding = (this.byId("salesInvoiceCommentsTable") as Table)
      ?.getBinding("rows") as ODataListBinding;
    oBinding?.refresh();

    const oLogBinding = (this.byId("salesInvoiceChangeLogsTable") as Table)
      ?.getBinding("rows") as ODataListBinding;
    oLogBinding?.refresh();
  }
}
