
import { fiscalOnlyReturnMessage, salesInvoiceTypeFilterOptions } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import formatter from "siagrob1/model/formatter";
import MessageBox from "sap/m/MessageBox";
import Table from "sap/ui/table/Table";
import Context from "sap/ui/model/odata/v4/Context";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import JSONModel from "sap/ui/model/json/JSONModel";
import { BaseController } from "./BaseController";
import MessageToast from "sap/m/MessageToast";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import Dialog from "sap/m/Dialog";
import { Input$LiveChangeEvent } from "sap/m/Input";
import Fragment from "sap/ui/core/Fragment";
import {
  isEmittedNfeStatus, isIssuedBySiagroInSap, isLinkedToSapInvoice, isManualTaxDocumentBlocked, cancelsThroughSefaz,
  canVoidNfeNumber, nfeOutcomeMessage, NfeOutcome, salesInvoiceNfeStatusFilter,
} from "siagrob1/helpers/NfeHelpers";
import {
  confirmCancelWithWarnings, loadSalesInvoiceCancelWarnings, openNfeCancelDialog,
} from "siagrob1/dialogs/NfeCancelDialog";
import { runNfeVoidNumber } from "siagrob1/dialogs/NfeVoidNumberAction";
import { sendJson, odataValue } from "siagrob1/helpers/FetchHelpers";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import Sorter from "sap/ui/model/Sorter";
import { anyOfFilter } from "siagrob1/helpers/FilterHelpers";
import NumberFormat from "sap/ui/core/format/NumberFormat";
import {
  LEGACY_READ_ONLY_MESSAGE, detailRouteOf, isLegacyRow, originText, rowTotal, siagroOnlyPath,
} from "siagrob1/helpers/SalesInvoiceListRowHelpers";

const NFE_KEY_LENGTH = 44;

/** Mesmo formato do antigo binding do Total geral (sap.ui.model.type.Float, 2 casas). */
const TOTAL_FORMAT = NumberFormat.getFloatInstance({
  decimals: 2, decimalSeparator: ",", groupingEnabled: true, groupingSeparator: ".",
});

/** Filtros de texto que só existem na nota do Siagro (os de enum e o checkbox têm ramo próprio): filtram pela navegação e tiram o legado do resultado. */
const SIAGRO_ONLY_FILTERS = ["TruckCode"];

/** Um romaneio do documento que ainda pode ser devolvido — linha da grade do retorno. */
interface ReturnableShipment {
  StorageTransactionKey: string;
  Code?: string;
  TransactionDate?: string;
  TruckCode?: string;
  ItemCode?: string;
  ItemName?: string;
  UnitOfMeasureCode?: string;
  WarehouseCode?: string;
  WarehouseName?: string;
  NetWeight: number;
  /**
   * Quanto deste romaneio volta. Nasce igual ao `NetWeight` — a carreta inteira — e só é
   * editável quando a mercadoria retorna a um armazém.
   */
  ReturnQuantity: number;
}

/** Estado do formulário do diálogo de retorno. */
interface ReturnForm {
  /** 0 = caminhão segue viagem, 1 = mercadoria volta a um armazém. */
  DestinationIndex: number;
  DestinationWarehouseCode?: string;
  DestinationWarehouseName?: string;
  Reason?: string;
  /** Soma das quantidades das linhas selecionadas, exibida na barra da grade. */
  SelectedTotal: number;
  busy: boolean;
}

/**
 * @namespace siagrob1.controller.salesInvoices
 */
export default class Main extends BaseController {

  formatter = formatter;

  private _notaFiscalDialog: Dialog;

  private _returnDialog: Dialog;

  private _returnInvoiceKey: string;

  private _returnInFlight = false;

  private _branchesLoaded = false;

	onInit(): void  {
    // Status em múltipla seleção: abre com todos menos Cancelado (nenhum marcado = todos).
    this.createFilterModel({ InvoiceStatus: ["Pending", "Confirmed", "Returned"] });
    this.getView().setModel(new JSONModel([]), "branches");
    // "Tipo" do filtro: nasce sem os tipos de SAPB1; applySapModeVisibility acrescenta quando o modo é lido.
    this.getView().setModel(new JSONModel(salesInvoiceTypeFilterOptions(false)), "invoiceTypes");
    this.initSapModeFlag();

    this.getRouter().getRoute("salesInvoices")
      .attachPatternMatched(() => {
        // this.getModel() só resolve o OData model depois que a rota casa (onInit é cedo demais).
        if (!this._branchesLoaded) {
          this._branchesLoaded = true;
          void this.loadBranches();
        }
        // `modeReady`: o Cancelar escolhe o caminho (SEFAZ ou comum) só com o modo resolvido.
        this.modeReady = this.refreshStandaloneFlag();
        void this.modeReady.then(() => this.refreshAnyBranchIssuesNfe()).catch((): void => undefined);
        void this.applySapModeVisibility();
        this.applyFilters();
      });
	}

  /**
   * As colunas de vínculo com o SAP (Doc. SAP, Canc. SAP pendente) só fazem sentido em SAPB1.
   * `ui>/sapMode` nasce `false` UMA vez (no init), o que evita a armadilha do `visible` com binding
   * indefinido (valeria true e exibiria as colunas até a resposta chegar). O route matched só grava o valor
   * resolvido, sem voltar a `false` antes: zerar a cada entrada fazia as colunas piscarem.
   * O modelo `ui` é do Component: no onInit a view ainda não o herdou, daí o fallback.
   */
  private initSapModeFlag(): void {
    const uiModel = (this.getView()?.getModel("ui") ?? this.getOwnerComponent()?.getModel("ui")) as JSONModel;
    if (uiModel && uiModel.getProperty("/sapMode") === undefined) {
      uiModel.setProperty("/sapMode", false);
    }
  }

  private async applySapModeVisibility(): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;

    const systemInfo = await this.getSystemInfo();
    uiModel.setProperty("/sapMode", systemInfo?.erp === "SAPB1");
    (this.getView().getModel("invoiceTypes") as JSONModel).setData(salesInvoiceTypeFilterOptions(systemInfo?.erp === "SAPB1"));
  }

  /**
   * O Select de Filial da FilterBar carrega a lista UMA vez num JSONModel, em vez de bind direto
   * em `/Branchs` com `suspended: true`. A sap.ui.comp FilterBar chama resume() no binding de
   * todo item visível a cada `onBeforeRendering` e nunca o suspende de volta: no segundo render o
   * OData V4 estoura "Cannot resume a not suspended binding" e o render é abortado. Esse segundo
   * render acontece logo na carga, quando `ui>/standalone`/`ui>/anyBranchIssuesNfe` resolvem e
   * ligam o filtro "Situação NF-e" — que ficava sem DOM até a FilterBar redesenhar. A lista de
   * entrada não tem Select ligado ao OData na barra, por isso não tinha o problema. Um JSONModel
   * aceita resume() sem estar suspenso.
   */
  private async loadBranches(): Promise<void> {
    const oModel = this.getModel() as ODataModel;
    const contexts = await oModel.bindList("/Branchs", undefined, [new Sorter("Code")])
      .requestContexts(0, 100);
    const branches = contexts.map(ctx => ctx.getObject() as { Code: string; ShortName: string });
    (this.getView().getModel("branches") as JSONModel).setData(branches);
  }

  formatOriginText(origin: string): string {
    return origin ? originText(origin) : "";
  }

  /** Tipo da nota: "Legado" na linha do legado; no Siagro, o tipo do documento. */
  formatRowType(origin: string, invoiceType: string): string {
    return isLegacyRow({ Origin: origin }) ? "Legado" : formatter.formatSalesInvoiceType(invoiceType);
  }

  /** Total geral pela origem: GrandTotal do documento do Siagro ou o total gravado do legado. */
  formatRowTotal(origin: string, legacyTotal: number | string, grandTotal: number | string): string {
    const raw = isLegacyRow({ Origin: origin }) ? legacyTotal : grandTotal;
    if (raw === null || raw === undefined || raw === "") return "";
    return TOTAL_FORMAT.format(rowTotal({
      Origin: origin,
      LegacyTotalAmount: Number(legacyTotal),
      SalesInvoice: { GrandTotal: Number(grandTotal) },
    }));
  }

  /** A linha selecionada é do legado: avisa que é só consulta e devolve true (a ação para). */
  private refuseLegacy(ctx: Context): boolean {
    if (isLegacyRow({ Origin: ctx.getProperty("Origin") as string })) {
      MessageBox.warning(LEGACY_READ_ONLY_MESSAGE);
      return true;
    }
    return false;
  }

  onClearFilters() {
    this.clearFilters();
    this.applyFilters();
  }

	onSearch(): void {
    this.applyFilters()
	}

  private applyFilters() {
    const oBinding = this.getView().byId("tableSalesInvoices").getBinding("rows") as ODataListBinding;
    const filterModel = this.getModel("filter") as JSONModel;
    const filterData = filterModel.getData() as Record<string, string>;
    const filters: string[] = [];

    const statusFilter = anyOfFilter("InvoiceStatus", filterData.InvoiceStatus as unknown as string[]);
    if (statusFilter) {
      filters.push(statusFilter);
    }

    // Escapa a aspa simples DOBRANDO-A, como manda o OData — sem isso um cliente com apóstrofo
    // no nome quebra o `$filter` inteiro. Mesmo helper do `applyReconciliationFilters` no
    // BaseController.
    //
    // O `String()` não é decorativo: `WithoutTaxDocument` é um CheckBox e chega aqui como boolean
    // `true`, apesar do `Record<string, string>`. `true.replace(...)` estouraria TypeError e
    // derrubaria a filtragem inteira. Por isso o esc só é aplicado onde o valor entra num
    // literal entre aspas — data vai crua, sem aspas.
    const esc = (value: string | number | boolean) => String(value).replace(/'/g, "''");

    Object.keys(filterData).forEach((key: string) => {
      const filterKey = key;
      const value = filterData[filterKey];

      if (!value || filterKey === "InvoiceStatus") return;

      // `InvoiceStatus` e `InvoiceType` são ENUM e entram como string crua de propósito.
      // `sap.ui.model.Filter` faria o UI5 montar o literal a partir do metadata, e ele não sabe
      // formatar enum: estoura "Unsupported type: SIAGROB1.SalesInvoiceType" num diálogo, com a
      // lista sem filtrar nada. Cair no `else` seria pior ainda — `contains(InvoiceType,'Return')`
      // é recusado pelo backend.
      if (filterKey == "NfeStatus") {
        // Situação da NF-e ou as duas da devolução acompanhada (nota pendente / informada): regra no helper.
        const nfeFilter = salesInvoiceNfeStatusFilter(value, siagroOnlyPath(""));
        if (nfeFilter) filters.push(nfeFilter);
      } else if (filterKey == "Origin") {
        filters.push(`Origin eq '${esc(value)}'`)
      } else if (filterKey == "InvoiceType" || filterKey == "TaxDocumentKind") {
        filters.push(`${siagroOnlyPath(filterKey)} eq '${esc(value)}'`)
      } else if (filterKey == "DateFrom") {
        filters.push(`InvoiceDate ge ${value}`)
      } else if (filterKey == "DateTo") {
        filters.push(`InvoiceDate le ${value}`)
      } else if (filterKey == "WithoutTaxDocument") {
        // Checkbox: só entra quando marcado (desmarcado é `false`, já descartado acima).
        // O `eq ''` cobre documentos antigos, gravados antes de o serviço normalizar
        // branco para null. Documento marcado como operação sem nota fiscal (GAC-1174) já foi
        // conferido e sai da lista: o filtro mostra só o que ainda falta informar.
        filters.push(`(TaxDocumentNumber eq null or TaxDocumentNumber eq '') and ${siagroOnlyPath("WithoutTaxDocument")} eq false`)
      } else if (SIAGRO_ONLY_FILTERS.includes(filterKey)) {
        filters.push(`contains(${siagroOnlyPath(filterKey)},'${esc(value)}')`)
      } else {
        filters.push(`contains(${filterKey},'${esc(value)}')`)
      }
    });

    const filterParam = filters.length > 0 ? filters.join(' and ') : undefined;

		oBinding.changeParameters({
      $filter: filterParam
    });
  }

  /**
   * Documento de saída AVULSO — sem romaneio. O faturamento de romaneio continua entrando
   * pela tela de Expedição.
   */
  onCreate(): void {
    this.navTo("salesInvoicesAdd");
  }

 	onDetail(): void {
		const oTable = this.byId("tableSalesInvoices") as Table;
    const i = oTable.getSelectedIndex()

    if (i < 0) {
      MessageBox.warning("Selecione um registro.")
      return;
    }

    const oContext = oTable.getContextByIndex(i)
    const route = detailRouteOf({
      Key: oContext.getProperty("Key") as string,
      Origin: oContext.getProperty("Origin") as string,
    });

		this.navTo(route.name, {id: route.id});
	}

  private refreshData() {
    const oTable = this.byId("tableSalesInvoices") as Table;
    (oTable.getBinding("rows") as ODataListBinding).refresh();
  }
 
  async onVoidNfeNumber() {
    const table = this.byId("tableSalesInvoices") as Table;
    const selected = table.getSelectedIndices();
    if (selected.length !== 1) {
      MessageBox.warning("Selecione um registro.");
      return;
    }

    const ctx = table.getContextByIndex(selected[0]) as Context;
    if (this.refuseLegacy(ctx)) return;
    if (!canVoidNfeNumber(ctx.getProperty("NfeStatus") as string, ctx.getProperty("InvoiceStatus") as string)) {
      MessageBox.warning("Só o documento cancelado com NF-e rejeitada tem a numeração inutilizada.");
      return;
    }

    if (await runNfeVoidNumber(this.getView(), ServerRoutes.salesInvoicesVoidNfeNumber,
      ctx.getProperty("Key") as string, (busy) => this.setBusy(busy))) {
      this.refreshData();
    }
  }

  async onCancel() {
    const table = this.byId("tableSalesInvoices") as Table;
    const selectedInvoice = table.getSelectedIndices();
    if (selectedInvoice.length == 0){
      MessageBox.warning("Selecione um registro.")
      throw new Error("Selecione um registro");
    }

    if (selectedInvoice.length > 1){
      MessageBox.warning("Selecione apenas um registro.")
      throw new Error("Selecione apenas um registro.");
    }

    const ctx = table.getContextByIndex(selectedInvoice[0]) as Context;
    if (this.refuseLegacy(ctx)) return;

    // Resolve o modo antes de escolher o caminho: em SAPB1 o Siagro não cancela NF-e na SEFAZ.
    try {
      await this.modeReady;
    } catch {
      MessageBox.error("Não foi possível identificar o modo de integração. Tente novamente.");
      return;
    }

    // Aviso da cobertura fiscal (GAC-1226 §8) nos dois diálogos; desligada, nenhuma requisição e o diálogo de hoje.
    const warnings = await loadSalesInvoiceCancelWarnings(ctx.getProperty("Key") as string, (busy) => this.setBusy(busy));

    // NF-e autorizada no STANDALONE: o cancelamento vai pela SEFAZ, com justificativa. Documento emitido pelo SAP
    // segue o cancelamento comum, que o servidor recusa com a mensagem do caso.
    if (cancelsThroughSefaz({
      NfeStatus: ctx.getProperty("NfeStatus") as string,
      InvoiceStatus: ctx.getProperty("InvoiceStatus") as string,
      SapDraftEntry: ctx.getProperty("SalesInvoice/SapDraftEntry") as number,
    }, (this.getModel("ui") as JSONModel).getProperty("/sapMode") as boolean)) {
      const justification = await openNfeCancelDialog(this.getView(), undefined, warnings.lines, warnings.blocked);
      if (justification === null) {
        return;
      }

      this.setBusy(true);
      try {
        const result = await sendJson("POST", ServerRoutes.salesInvoicesCancelNfe,
          { Key: ctx.getProperty("Key") as string, Justification: justification });

        if (!result.ok) {
          MessageBox.error(result.message);
          return;
        }

        const message = nfeOutcomeMessage(odataValue<NfeOutcome>(result.data));
        if (message.type === "success") {
          MessageToast.show(message.text);
        } else {
          MessageBox.warning(message.text);
        }
      } finally {
        this.refreshData();
        this.setBusy(false);
      }
      return;
    }

    if (await confirmCancelWithWarnings(this.getView(), "Cancelar Documento de Saída ?", warnings)) {
      const oModel = this.getModel() as ODataModel;
      const action = oModel.bindContext("/SalesInvoicesCancel(...)");
      action.setParameter("Key", ctx.getProperty("Key"));
      
      this.setBusy(true);
      void action.invoke()
        .then(() => {
          this.refreshData();
          MessageToast.show("Documento de saída cancelado com sucesso.")
        })
        .finally(() => this.setBusy(false));
    }
  }

  async onNotaFiscal() {
    const table = this.byId("tableSalesInvoices") as Table;
    const selectedInvoice = table.getSelectedIndices();
    if (selectedInvoice.length == 0){
      MessageBox.warning("Selecione um registro.")
      throw new Error("Selecione um registro");
    }

    const ctx = table.getContextByIndex(selectedInvoice[0]) as Context;
    if (this.refuseLegacy(ctx)) return;

    // Documento cujo esboço o Siagro criou no SAP: número, série e chave vêm da nota que o SAP emite.
    if (isIssuedBySiagroInSap(ctx.getProperty("SalesInvoice/SapDraftEntry") as number)) {
      MessageBox.information("Este documento é emitido pelo Siagro no SAP: número, série e chave vêm da nota fiscal do SAP.");
      return;
    }

    // Vínculo antigo com a NF do SAP (nota vinculada sem esboço): o servidor também recusa, com o mesmo texto.
    if (isLinkedToSapInvoice(ctx.getProperty("SalesInvoice/SapDocEntry") as number, ctx.getProperty("SalesInvoice/SapDraftEntry") as number)) {
      MessageBox.information("Número, série e chave deste documento vêm da nota fiscal do SAP.");
      return;
    }

    // Na filial que emite NF-e pelo Siagro, número/série/chave do documento Normal vêm da emissão
    // (o servidor também recusa). A devolução própria (Devolver) também vem da emissão; as demais
    // devoluções seguem manuais: o cliente emite a NF-e dele e o número é digitado.
    // Fora do STANDALONE (SAPB1) a regra de tributação nem é consultada.
    const nfeStatus = ctx.getProperty("NfeStatus") as string;
    const invoiceType = ctx.getProperty("SalesInvoice/InvoiceType") as string;

    // Devolução própria sem NF-e emitida (GAC-1226): a nota do cliente é informada no documento da devolução, com
    // chave e data de emissão, e não por este diálogo.
    if (ctx.getProperty("SalesInvoice/IsNfeReturn") === true && !isEmittedNfeStatus(nfeStatus)) {
      MessageBox.information(
        "A nota desta devolução é informada no próprio documento: abra a devolução e use \"Informar Nota Fiscal\".");
      return;
    }

    const standalone = (this.getModel("ui") as JSONModel).getProperty("/standalone") === true;
    const taxLocked = standalone && !isEmittedNfeStatus(nfeStatus)
      ? await this.refreshTaxLock(ctx.getProperty("BranchCode") as string)
      : false;

    // O complemento de ICMS é emitido pelo Siagro como a devolução própria: número, série e chave vêm da emissão.
    if (isManualTaxDocumentBlocked(nfeStatus, taxLocked, invoiceType,
      ctx.getProperty("SalesInvoice/IsNfeReturn") === true || invoiceType === "IcmsComplement",
      ctx.getProperty("SalesInvoice/TaxDocumentKind") as string)) {
      MessageBox.information(isEmittedNfeStatus(nfeStatus)
        ? "Número, série e chave deste documento vêm da emissão da NF-e pelo Siagro."
        : "Na filial que emite NF-e pelo Siagro, número, série e chave do documento do tipo NF-e vêm da emissão.");
      return;
    }

    this._notaFiscalDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.salesInvoices.fragments.NotaFiscalDialog"
    );
    const viewModel = this.getModel("viewModel") as JSONModel;
    viewModel.setData({
      TaxDocumentNumber: ctx.getProperty("TaxDocumentNumber") as string,
      TaxDocumentSeries: ctx.getProperty("TaxDocumentSeries") as string,
      ChaveNFe: ctx.getProperty("ChaveNFe") as string,
      WithoutTaxDocument: ctx.getProperty("SalesInvoice/WithoutTaxDocument") === true,
      // Documento Normal do tipo "Outro" (talão, nota de papel) na filial que emite NF-e: não há
      // chave de 44 dígitos de onde tirar número e série, então os dois são digitados. Fora desse
      // caso continuam vindo só da chave.
      ManualNumber: taxLocked === true && invoiceType === "Normal"
        && ctx.getProperty("SalesInvoice/TaxDocumentKind") !== "Nfe",
    });

    void this.openNotaFiscalDialog();
  }

  /**
   * Operação sem nota fiscal e nota fiscal se excluem: marcar a caixa esvazia os campos da NF
   * (que ficam bloqueados), para o diálogo não exibir um número que não será gravado.
   */
  onWithoutTaxDocumentSelect() {
    const viewModel = this.getModel("viewModel") as JSONModel;

    if (viewModel.getProperty("/WithoutTaxDocument") !== true) return;

    viewModel.setProperty("/ChaveNFe", "");
    viewModel.setProperty("/TaxDocumentSeries", "");
    viewModel.setProperty("/TaxDocumentNumber", "");
  }

  private openNotaFiscalDialog(){
    this._notaFiscalDialog?.open();
  }

  onCloseNotaFiscalDialog() {
    this._notaFiscalDialog?.close();
  }

  /**
   * A chave de acesso da NF-e tem layout fixo de 44 dígitos, com série e número em posições
   * conhecidas — digitar só a chave já basta para preencher o resto do formulário.
   */
  onChaveNFeLiveChange(ev: Input$LiveChangeEvent) {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const chave = (ev.getParameter("value") || "").replace(/\D/g, "");

    // Número e série são somente leitura (fora o tipo "Outro", ver ManualNumber): a chave é a origem deles, então enquanto ela
    // estiver incompleta os dois ficam em branco em vez de manter um valor órfão.
    if (chave.length !== NFE_KEY_LENGTH) {
      viewModel.setProperty("/TaxDocumentSeries", "");
      viewModel.setProperty("/TaxDocumentNumber", "");
      return;
    }

    // Série e número são gravados como estão na chave, zero-preenchidos (série 001, número
    // 000000167) — é assim que o usuário informa manualmente.
    viewModel.setProperty("/TaxDocumentSeries", chave.substring(22, 25));
    viewModel.setProperty("/TaxDocumentNumber", chave.substring(25, 34));
  }

  onNotaFiscalConfirm() {
    const viewModel = this.getModel("viewModel") as JSONModel;

    if (viewModel.getProperty("/WithoutTaxDocument") === true) {
      this.sendDocumentNumber(
        "", "", "", true, "Documento de saída marcado como operação sem nota fiscal.");
      return;
    }

    const notaFiscal = ((viewModel.getProperty("/TaxDocumentNumber") as string) || "").trim();
    const serie = ((viewModel.getProperty("/TaxDocumentSeries") as string) || "").trim();
    const chaveNfe = ((viewModel.getProperty("/ChaveNFe") as string) || "").trim();

    if (!notaFiscal || !serie) {
      MessageBox.warning("Preencha corretamente o formulário.");
      return;
    }

    this.sendDocumentNumber(notaFiscal, serie, chaveNfe, false, "Documento de saída atualizado com sucesso.");
  }

  /**
   * Limpar é a mesma action com os três campos em branco: o backend já normaliza vazio para
   * null, então não há uma segunda regra de negócio a manter aqui. Também desmarca a operação
   * sem nota fiscal — o documento volta a aparecer no filtro "Sem Nota Fiscal".
   */
  async onNotaFiscalClear() {
    if (!await DialogHelper.confirmDialog(
      "Limpar nota fiscal, série, chave de acesso e a marcação de operação sem nota fiscal deste documento ?"))
      return;

    this.sendDocumentNumber("", "", "", false, "Dados da nota fiscal removidos com sucesso.");
  }

  private sendDocumentNumber(
    documentNumber: string, documentSeries: string, chaveNFe: string,
    withoutTaxDocument: boolean, successMessage: string
  ) {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const table = this.byId("tableSalesInvoices") as Table;
    const selectedInvoice = table.getSelectedIndices();

    const ctx = table.getContextByIndex(selectedInvoice[0]) as Context;

    const oModel = ctx.getModel() as ODataModel;
    const action = oModel.bindContext("/SalesInvoicesSetDocumentNumber(...)")
    action.setParameter("Key", ctx.getProperty("Key"));
    action.setParameter("DocumentNumber", documentNumber);
    action.setParameter("DocumentSeries", documentSeries);
    action.setParameter("ChaveNFe", chaveNFe);
    // SEMPRE boolean, nunca undefined: JSON.stringify omite chave undefined e o OData rejeita o
    // corpo inteiro por parâmetro faltando, sem dizer qual.
    action.setParameter("WithoutTaxDocument", withoutTaxDocument);

    this.setBusy(true);
    void action.invoke()
      .then(() => {
        this.onCloseNotaFiscalDialog();
        viewModel.setData({});
        MessageToast.show(successMessage);
        this.refreshData();
      })
      // O erro já aparece pela mensageria global do OData; o catch só evita a rejeição não tratada.
      .catch((): void => undefined)
      .finally(() => this.setBusy(false));
  }

  /**
   * Abre o diálogo de retorno, carregando os romaneios do documento que ainda podem ser
   * devolvidos.
   *
   * A escolha é por ROMANEIO; a quantidade é opcional dentro dele. Todos nascem selecionados e
   * com a carreta inteira, porque o retorno total é o caso comum: quem devolve em parte desmarca
   * o que não voltou e, se a mercadoria for a um armazém, ajusta a quantidade da linha.
   */
  async onReturn() {
    const table = this.byId("tableSalesInvoices") as Table;
    const selectedInvoice = table.getSelectedIndices();
    if (selectedInvoice.length == 0){
      MessageBox.warning("Selecione um registro.")
      return;
    }

    const ctx = table.getContextByIndex(selectedInvoice[0]) as Context;
    if (this.refuseLegacy(ctx)) return;

    // O complemento de ICMS não tem mercadoria: não há o que retornar (o servidor também recusa).
    if (ctx.getProperty("SalesInvoice/InvoiceType") === "IcmsComplement") {
      MessageBox.warning("O complemento de ICMS não pode ser retornado.");
      return;
    }

    // Complemento e devolução fiscal (GAC-1226) são só fiscais e podem estar penduradas numa carga: sem mercadoria a
    // retornar, e a mensagem da recusa da carga abaixo não se aplica a elas.
    const fiscalOnlyMessage = fiscalOnlyReturnMessage(ctx.getProperty("SalesInvoice/InvoiceType") as string);
    if (fiscalOnlyMessage) {
      MessageBox.warning(fiscalOnlyMessage);
      return;
    }

    this._returnInvoiceKey = ctx.getProperty("Key") as string;

    // A nota de CARGA não se devolve por aqui: a recusa dela tem tela própria, que sabe mexer no
    // saldo da carga. O backend recusa com a mensagem certa, mas nunca chega a ser chamado — a
    // grade do diálogo é alimentada por SalesInvoicesGetReturnableShipments, que filtra os
    // romaneios por SalesInvoiceKey, e o romaneio de uma carga nunca recebe essa chave (ele
    // pertence à carga, não à nota). O resultado seria o aviso genérico "não tem romaneio
    // faturado a devolver": verdade, mas sem dizer para onde ir.
    //
    // ⚠️ ShipmentLoadKey só chega aqui porque está no $select do binding da tabela: nenhuma
    // coluna a exibe e, com autoExpandSelect, o que não é ligado por controle não é pedido —
    // getProperty devolvia undefined e o guard passava batido. Quebra só no navegador.
    const shipmentLoadKey = ctx.getProperty("SalesInvoice/ShipmentLoadKey") as string;

    if (shipmentLoadKey) {
      MessageBox.warning(await this.getShipmentLoadRefusalMessage(shipmentLoadKey));
      return;
    }

    const model = this.getModel() as ODataModel;
    const func = model.bindContext("/SalesInvoicesGetReturnableShipments(...)");
    func.setParameter("Key", this._returnInvoiceKey);

    this.setBusy(true);
    try {
      await func.invoke();

      // getObject() de uma function que devolve COLEÇÃO entrega o envelope OData
      // ({ "@odata.context": ..., value: [...] }), e não o array. Passa em ts-typecheck e lint,
      // e só quebra no navegador.
      const result = func.getBoundContext().getObject() as { value?: ReturnableShipment[] };

      const shipments = result?.value ?? [];

      if (shipments.length === 0) {
        MessageBox.warning(
          "Este documento não tem romaneio faturado a devolver.");
        return;
      }

      // A quantidade a devolver nasce igual ao peso líquido: o retorno total é o caso comum, e
      // é o valor que o backend assume quando nenhuma quantidade é informada.
      shipments.forEach(s => { s.ReturnQuantity = s.NetWeight; });

      this.getView().setModel(new JSONModel(shipments), "returnShipments");
      this.getView().setModel(new JSONModel({
        DestinationIndex: 0,
        DestinationWarehouseCode: "",
        DestinationWarehouseName: "",
        Reason: "",
        SelectedTotal: shipments.reduce((total, s) => total + s.NetWeight, 0),
        busy: false,
      } as ReturnForm), "return");

      // Carregado com o ID DA VIEW, e não por DialogHelper.createDialog: aquele prefixa os
      // controles com o nome do fragmento, e `this.byId("returnShipmentsTable")` não os
      // encontraria — a seleção dos romaneios depende de achar a tabela pelo id.
      if (!this._returnDialog) {
        this._returnDialog = await Fragment.load({
          id: this.getView().getId(),
          name: "siagrob1.view.salesInvoices.fragments.Return",
          controller: this,
        }) as Dialog;

        this.getView().addDependent(this._returnDialog);

        // O diálogo renderiza por conta própria e não passa pelo `onBeforeRendering` da view.
        this.registerTableLayouts(this._returnDialog);
      }

      const shipmentsTable = this.byId("returnShipmentsTable") as Table;
      shipmentsTable.clearSelection();
      shipments.forEach((_, index) => shipmentsTable.addSelectionInterval(index, index));

      this._returnDialog.open();
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Manda o operador para a tela certa, nomeando a carga quando dá para lê-la.
   *
   * O código da carga não vem no contexto da lista — `ShipmentLoad` é navigation property e a
   * grade só traz as propriedades escalares da nota —, então é uma leitura à parte. Se ela
   * falhar, a mensagem continua correta, só menos específica: o que importa é dizer para onde
   * ir, e isso não depende do código.
   */
  private async getShipmentLoadRefusalMessage(shipmentLoadKey: string): Promise<string> {
    const destination = "Registre a recusa pela tela de Montagem de Carga.";

    try {
      const code = await (this.getModel() as ODataModel)
        .bindContext(`/ShipmentLoads(${shipmentLoadKey})`)
        .getBoundContext()
        .requestProperty("Code") as string;

      if (code) return `Este documento pertence à carga ${code}. ${destination}`;
    } catch {
      // Sem o código a mensagem ainda serve — não vale estourar um erro técnico por causa dele.
    }

    return `Este documento pertence a uma carga. ${destination}`;
  }

  /**
   * Value help do armazém de destino, com escrita PRÓPRIA no model `return`.
   *
   * Não usa o `openWarehouseValueHelp` comum de propósito: aquele resolve o destino da descrição
   * por `oInput.getBindingContext()` SEM nome de model, e aqui o alvo é um JSONModel nomeado
   * dentro de um diálogo. Escrever à mão é o que garante que código e nome cheguem no lugar certo.
   */
  async openReturnWarehouseValueHelp(): Promise<void> {
    const selected = await DialogHelper.openTableSelectDialog(
      this, "WarehousesSelectDialog", ["Code", "Name", "TaxId", "FName"], []);

    if (!selected) return;

    const form = this.getModel("return") as JSONModel;

    form.setProperty("/DestinationWarehouseCode", selected.getProperty("Code") as string);
    form.setProperty("/DestinationWarehouseName", selected.getProperty("Name") as string);
  }

  /**
   * Trocar para "segue para novo destino" limpa o armazém: deixá-lo preenchido e invisível
   * mandaria um código de armazém junto de um retorno que não devolve nada a armazém nenhum.
   *
   * E devolve as quantidades ao peso líquido: naquele destino o romaneio volta INTEIRO ao pool
   * de faturamento, então uma quantidade parcial digitada antes da troca seria recusada pelo
   * backend — e o campo já não está visível para o operador entender por quê.
   */
  onReturnDestinationChange(): void {
    const form = this.getModel("return") as JSONModel;

    if (form.getProperty("/DestinationIndex") !== 1) {
      form.setProperty("/DestinationWarehouseCode", "");
      form.setProperty("/DestinationWarehouseName", "");

      const shipmentsModel = this.getModel("returnShipments") as JSONModel;
      const shipments = shipmentsModel.getData() as ReturnableShipment[];

      shipments.forEach((s, index) =>
        shipmentsModel.setProperty(`/${index}/ReturnQuantity`, s.NetWeight));
    }

    this.updateReturnTotal();
  }

  /**
   * Recalcula o total devolvido a partir das linhas SELECIONADAS. A grade é lida pela tabela, e
   * não pelo model, porque a seleção é estado do controle: quantidade digitada em linha
   * desmarcada não vai no retorno e não pode entrar na conta.
   */
  updateReturnTotal(): void {
    const table = this.byId("returnShipmentsTable") as Table;

    if (!table) return;

    const shipments = (this.getModel("returnShipments") as JSONModel)
      .getData() as ReturnableShipment[];

    const total = table.getSelectedIndices()
      .map(i => shipments[i])
      .filter(Boolean)
      .reduce((sum, s) => sum + (Number(s.ReturnQuantity) || 0), 0);

    (this.getModel("return") as JSONModel).setProperty("/SelectedTotal", total);
  }

  onCloseReturn(): void {
    this._returnDialog?.close();
  }

  async onConfirmReturn(): Promise<void> {
    // Trava de reentrância avaliada e setada ANTES do primeiro await: um duplo clique enfileira
    // dois retornos do mesmo documento, e o segundo estouraria no meio do caminho.
    if (this._returnInFlight) return;
    this._returnInFlight = true;

    const formModel = this.getModel("return") as JSONModel;
    const shipmentsModel = this.getModel("returnShipments") as JSONModel;

    try {
      const form = formModel.getData() as ReturnForm;
      const shipments = shipmentsModel.getData() as ReturnableShipment[];

      const table = this.byId("returnShipmentsTable") as Table;
      const chosen = table.getSelectedIndices().map(i => shipments[i]).filter(Boolean);

      if (chosen.length === 0) {
        MessageBox.warning("Selecione ao menos um romaneio a devolver.");
        return;
      }

      if (!form.Reason?.trim()) {
        MessageBox.warning("Informe o motivo do retorno.");
        return;
      }

      const toWarehouse = form.DestinationIndex === 1;

      if (toWarehouse && !form.DestinationWarehouseCode?.trim()) {
        MessageBox.warning("Informe o armazém de destino da mercadoria devolvida.");
        return;
      }

      // A quantidade só existe no destino armazém; em "segue viagem" o romaneio volta inteiro.
      // Number() explícito porque o Input escreve string no JSONModel quando o usuário digita.
      const invalid = toWarehouse
        ? chosen.find(s => {
          const quantity = Number(s.ReturnQuantity);
          return !(quantity > 0) || quantity > s.NetWeight;
        })
        : undefined;

      if (invalid) {
        MessageBox.warning(
          `Informe uma quantidade a devolver entre 0 e ${invalid.NetWeight} ` +
          `para o romaneio ${invalid.Code}.`);
        return;
      }

      const total = chosen.reduce(
        (sum, s) => sum + (toWarehouse ? Number(s.ReturnQuantity) : s.NetWeight), 0);

      const confirmed = await DialogHelper.confirmDialog(
        toWarehouse
          ? `Confirma o retorno de ${formatter.formatDecimal(total, 3)}, devolvendo a ` +
            "mercadoria ao armazém informado ?"
          : "Confirma o retorno ? Os romaneios voltarão a ficar disponíveis para faturamento.");

      if (!confirmed) return;

      const action = (this.getModel() as ODataModel).bindContext("/SalesInvoicesReturn(...)");
      action.setParameter("Key", this._returnInvoiceKey);
      action.setParameter(
        "StorageTransactionKeys", chosen.map(s => s.StorageTransactionKey));
      // Array PARALELO ao de chaves. Vazio em "segue viagem": lá o romaneio volta inteiro, e é
      // a lista vazia que faz o backend assumir o peso líquido de cada um.
      action.setParameter(
        "Quantities", toWarehouse ? chosen.map(s => Number(s.ReturnQuantity)) : []);
      action.setParameter("Destination", toWarehouse ? "Warehouse" : "Rebilling");
      action.setParameter("Reason", form.Reason.trim());
      // SEMPRE definido, nunca undefined: JSON.stringify omite chave undefined e o OData
      // rejeita o corpo inteiro por parâmetro faltando, sem dizer qual.
      action.setParameter(
        "DestinationWarehouseCode", toWarehouse ? form.DestinationWarehouseCode.trim() : "");

      formModel.setProperty("/busy", true);
      try {
        await action.invoke();
      } finally {
        formModel.setProperty("/busy", false);
      }

      this._returnDialog.close();
      this.refreshData();

      MessageToast.show(
        toWarehouse
          ? "Retorno registrado. Mercadoria devolvida ao armazém."
          : "Retorno registrado. Romaneios disponíveis para novo faturamento.");
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this._returnInFlight = false;
    }
  }
}
