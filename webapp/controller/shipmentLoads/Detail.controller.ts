import Dialog from "sap/m/Dialog";
import MessageBox from "sap/m/MessageBox";
import Log from "sap/base/Log";
import MessageToast from "sap/m/MessageToast";
import Fragment from "sap/ui/core/Fragment";
import { Route$MatchedEvent } from "sap/ui/core/routing/Route";
import JSONListBinding from "sap/ui/model/json/JSONListBinding";
import JSONModel from "sap/ui/model/json/JSONModel";
import Context from "sap/ui/model/odata/v4/Context";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import Table from "sap/ui/table/Table";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import Sorter from "sap/ui/model/Sorter";
import RoyaltyFieldsHelper from "siagrob1/controller/royalties/RoyaltyFieldsHelper";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { openNfeIssueDialog } from "siagrob1/dialogs/NfeIssueDialog";
import formatter from "siagrob1/model/formatter";
import { closedLoadWarning } from "siagrob1/helpers/TransshipmentHelpers";
import { BaseController } from "./BaseController";
import ShipmentBillingDialog, { BillingLoad } from "siagrob1/helpers/ShipmentBillingDialog";
import SapInvoiceLinkDialog, { SapLinkLoad } from "siagrob1/helpers/SapInvoiceLinkDialog";
import { SAP_INVOICE_LINK_ENABLED, canUnlinkSapInvoices, formatMoney, linkTypeText, divergenceStatusText } from "siagrob1/helpers/SapInvoiceLinkHelpers";
import { sendJson, odataCollection } from "siagrob1/helpers/FetchHelpers";
import {
  destinationParameters, RefusalSuccessKind, refusalSuccessKind, transitLossConfirmText, validateRefusalForm,
  refusalReturnsPendingNote, refusalConfirmText,
} from "siagrob1/helpers/refusalPayload";
import { runNfeAction } from "siagrob1/helpers/NfeActionRunner";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { Button$PressEvent } from "sap/m/Button";
import { Link$PressEvent } from "sap/m/Link";
import SearchField, { SearchField$LiveChangeEvent, SearchField$SearchEvent } from "sap/m/SearchField";
import { filterBillingReleases } from "siagrob1/helpers/BillingReleaseSearch";
import {
  acceptsShipments, canBillLoad, FiscalCoverageDelivery, FiscalCoverageLink, isAdvanceBilling, LoadCoverageView, loadCoverageView, mayHaveAdvanceNote,
  requestFiscalCoverageOptions,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import FiscalCoverageSection from "siagrob1/helpers/FiscalCoverageSection";
import Event from "sap/ui/base/Event";
import { FiscalCoverageSummary } from "siagrob1/helpers/FiscalCoverageHelpers";
import FiscalAdjustmentDialog from "siagrob1/helpers/FiscalAdjustmentDialog";
import {
  canAdjustLoad, citableLoadInvoices, LoadInvoiceRow, suggestAdjustmentType,
} from "siagrob1/helpers/FiscalAdjustmentHelpers";
import {
  filterPlannedPurchaseReleases, findRowIndex, parsePlannedQuantity, PlannedContractType, PlannedPurchaseRelease,
  PlannedSalesRelease, plannedReleaseKey,
} from "siagrob1/helpers/PlannedReleaseHelpers";

/** Linha do diálogo de seleção de liberação do planejamento: de compra ou de venda, conforme o tipo. */
type PlannedRelease = PlannedPurchaseRelease & PlannedSalesRelease;

/**
 * Diálogo de seleção de liberação de cada tipo de contrato planejado (GAC-1185). Os ids locais
 * da tabela fazem parte da chave do layout de colunas gravado por usuário.
 */
const PLANNED_RELEASE_DIALOGS: Record<PlannedContractType, { title: string; fragment: string; table: string; search: string }> = {
  Purchase: {
    title: "Incluir contrato de compra planejado",
    fragment: "siagrob1.view.shipmentLoads.fragments.ShipmentLoadPlannedPurchaseReleaseDialog",
    table: "plannedPurchaseReleasesTable",
    search: "plannedPurchaseReleaseSearch",
  },
  Sales: {
    title: "Incluir contrato de venda planejado",
    fragment: "siagrob1.view.shipmentLoads.fragments.ShipmentLoadPlannedSalesReleaseDialog",
    table: "plannedSalesReleasesTable",
    search: "plannedSalesReleaseSearch",
  },
};

/** Linha do diálogo de recusa — o DTO da function, mais a quantidade digitada. */
type RefusableDocument = {
  SalesInvoiceKey: string;
  InvoiceNumber?: string;
  RefusableQuantity: number;
  ReturnQuantity?: number;
};

type RefusalForm = {
  DestinationIndex: number;
  DestinationWarehouseCode?: string;
  DestinationWarehouseName?: string;
  TransitLossReason?: string;
  Reason?: string;
  busy: boolean;
};

/** Linha da function ShipmentLoadsGetPendingRefusal (cabeçalho da recusa repetido por linha). */
type PendingRefusalRow = {
  RefusalKey: string;
  Destination: string;
  DestinationWarehouseCode?: string;
  DestinationWarehouseName?: string;
  TransitLossReason?: string;
  Reason: string;
  SalesInvoiceKey: string;
  InvoiceNumber?: string;
  CardName?: string;
  Quantity: number;
  InvoiceStatus: string;
  NfeStatus: string;
  TaxDocumentNumber?: string;
  TaxDocumentSeries?: string;
  BranchCode: string;
  NfeConfirmationError?: string;
};

const REFUSAL_DESTINATION_TEXT: Record<string, string> = {
  Rebilling: "Caminhão segue viagem (refaturamento)",
  Warehouse: "Devolução ao armazém",
  Transshipment: "Transbordo",
  TransitLoss: "Quebra de trajeto",
};

/** Romaneio selecionado no grid, lido do contexto (getObject + acesso opcional). */
type ChangeReleaseRow = {
  Key: string;
  Code: string;
  GrossWeight: number;
  ItemCode: string;
  WarehouseCode: string;
  WarehouseName?: string;
  ShipmentReleaseKey: string;
  ContractCode?: string;
  CardName?: string;
  NewContractCode?: string;
  NewCardName?: string;
  NewWarehouseCode?: string;
  NewWarehouseName?: string;
  // Textos compostos só de exibição: a tabela mostra, ordena e filtra pelo mesmo valor.
  ContractText?: string;
  NewContractText?: string;
  WarehouseText?: string;
  NewWarehouseText?: string;
};

type ReleaseTarget = {
  ShipmentReleaseKey: string;
  Origin?: number;
  StandardCashFlowDate?: string;
  DeliveryLocationCode?: string;
  DeliveryLocationName?: string;
  OriginText?: string;
  StandardCashFlowDateText?: string;
  DeliveryLocationText?: string;
};

type ChangeReleaseForm = {
  IsSwap: boolean;
  Rows: ChangeReleaseRow[];
  Targets: ReleaseTarget[];
  Reason: string;
  busy: boolean;
};

/**
 * @namespace siagrob1.controller.shipmentLoads
 */
export default class Detail extends BaseController {

  formatter = formatter;

  // Helpers do vínculo de NF do SAP usados pelas colunas da tabela de divergências.
  formatMoney = formatMoney;

  /** Visibilidade do "Desvincular NFs do SAP": parts ainda indefinidas no primeiro binding valem false. */
  canUnlinkSapInvoices(status?: string, sapMode?: boolean): boolean {
    return canUnlinkSapInvoices(status ?? "", sapMode === true);
  }

  linkTypeText = linkTypeText;

  divergenceStatusText = divergenceStatusText;

  /** "Faturar" (GAC-1226 §7.1): as situações de hoje e, com a emissão antecipada ligada, Planejada e Faturada antecipada. */
  canBill(loadType?: string, status?: string, availableQuantity?: number, advanceBilling?: boolean): boolean {
    return canBillLoad(
      { LoadType: loadType ?? "", Status: status ?? "", AvailableQuantity: Number(availableQuantity ?? 0) },
      advanceBilling === true);
  }

  /** "Expedir" (GAC-1226 §7.2/§7.3): carga Normal que aceita romaneio. */
  canShip(loadType?: string, status?: string, invoiceExcessQuantity?: number): boolean {
    return loadType === "Normal" && acceptsShipments(status ?? "", Number(invoiceExcessQuantity ?? 0));
  }

  /**
   * "Ajuste fiscal" (GAC-1226 parte A): visível com a chave ligada, o quadro lido, saldo diferente de zero e NF viva com
   * nota no SAP. `invoices` vem de `adjust>/Invoices` (grade de documentos de saída): Complemento e Devolução fiscal
   * pendurados na carga não contam como NF da carga.
   */
  canAdjust(loadType?: string, enabled?: boolean, loaded?: boolean, balanceKg?: number, balanceAmount?: number,
    invoices?: LoadInvoiceRow[]): boolean {
    return canAdjustLoad({
      loadType: loadType ?? "", enabled: enabled === true, loaded: loaded === true,
      balanceKg: balanceKg ?? null, balanceAmount: balanceAmount ?? null, invoices: invoices ?? [],
    });
  }

  private _loadKey: string;

  private _refusalDialog: Dialog;

  private _refusalInFlight = false;

  private _changeReleaseDialog: Dialog;

  private _changeReleaseInFlight = false;

  private _shipDialog: Dialog;

  /** Promise do Fragment.load: um duplo clique no primeiro "Expedir" não carrega o diálogo duas vezes. */
  private _shipDialogLoading: Promise<Dialog>;

  /** Trava de reentrância do "Expedir": setada ANTES do primeiro await (mesmo padrão do faturamento). */
  private _shipInFlight = false;

  /** Armazém das liberações hoje listadas: evita recarregar quando o valor não mudou. */
  private _shipReleasesWarehouse: string;

  private _billing: ShipmentBillingDialog;

  private _sapLink: SapInvoiceLinkDialog;

  /** Cobertura fiscal (GAC-1226 §9): modelo `coverage`, nasce desligado; as opções chegam no route matched. */
  private _coverage: FiscalCoverageSection<LoadCoverageView>;

  /** Emissão do ajuste fiscal pela carga (o mesmo diálogo da tela avulsa). */
  private _adjustment: FiscalAdjustmentDialog;

  /** Trava de reentrância do "Ajuste fiscal": setada antes do primeiro await. */
  private _adjustInFlight = false;


  onInit(): void {
    this.getView().setModel(new JSONModel({}), "ship");
    this.getView().setModel(new JSONModel([]), "shipReleases");
    this.getView().setModel(new JSONModel({ visible: false, Rows: [] }), "pendingRefusal");
    // Cobertura fiscal (GAC-1226): nasce desligada; as opções chegam no route matched.
    this._coverage = new FiscalCoverageSection(this.getView(), ServerRoutes.fiscalCoverageForLoad, loadCoverageView,
      "Não foi possível ler a cobertura fiscal da carga");
    // Documentos de saída da carga lidos pela grade, para a visibilidade do "Ajuste fiscal".
    this.getView().setModel(new JSONModel({ Invoices: [] }), "adjust");
    this.initSapLinkFlags();

    // O value help do armazém grava com setValue, que não dispara `change` no Input: a lista de
    // liberações acompanha o modelo.
    const warehouseBinding = (this.getView().getModel("ship") as JSONModel).bindProperty("/WarehouseCode");
    warehouseBinding.attachChange(() => this.onShipWarehouseChange());

    this._billing = new ShipmentBillingDialog({
      controller: this,
      view: this.getView(),
      setBusy: (busy) => this.setBusy(busy),
      validateForm: (formId) => this.validateForm(formId),
      registerTableLayouts: (root) => this.registerTableLayouts(root),
      isTaxCalculationActive: (branchCode) => this.isTaxCalculationActive(branchCode),
      isNfeIssuanceActive: (branchCode) => this.isNfeIssuanceActive(branchCode),
      // Faturou: leva o usuário direto ao documento de saída, onde está o "Transmitir NF-e". No erro, fica na carga
      // e atualiza (o romaneio pode já ter mudado de situação).
      onBilled: (created) => {
        if (created?.key) {
          this.navTo("salesInvoicesDetail", { id: created.key });
          return;
        }
        this.refreshAll();
      },
    });

    // Vínculo de NFs do SAP (GAC-1226): um documento de saída por NF. Com um só, SÓ navega até ele (sem
    // refreshAll): as recargas assíncronas da carga rejeitariam ao sair da view e mostrariam caixas de erro
    // falsas; ao voltar, o route matched recarrega a carga. Com vários, fica na carga e a atualiza.
    // Ajuste fiscal pela carga (GAC-1226): criado o documento, vai ao detalhe dele, onde se transmite a NF-e (o ajuste
    // é só fiscal: nada da carga muda, e ao voltar o route matched recarrega a carga e o quadro).
    this._adjustment = new FiscalAdjustmentDialog({
      controller: this,
      view: this.getView(),
      onCreated: (key) => this.navTo("salesInvoicesDetail", { id: key }),
    });

    this._sapLink = new SapInvoiceLinkDialog({
      view: this.getView(),
      registerTableLayouts: (root) => this.registerTableLayouts(root),
      onLinked: (created) => {
        if (created.length === 1 && created[0].key) {
          this.navTo("salesInvoicesDetail", { id: created[0].key });
          return;
        }
        this.refreshAll();
      },
    });

    this.getRouter().getRoute("shipmentLoadsDetail")
      .attachPatternMatched((ev) => this.detailRouteMatched(ev));
  }

  /**
   * "Vincular NF do SAP" e as colunas de vínculo só existem em SAPB1. As flags nascem `false` UMA vez (no
   * init), o que evita a armadilha do `visible` com binding indefinido (valeria true até a resposta chegar). O
   * route matched só grava o valor resolvido, sem zerar antes: zerar a cada entrada fazia botão e colunas piscarem.
   * O modelo `ui` é do Component: no onInit a view ainda não o herdou, daí o fallback.
   */
  private initSapLinkFlags(): void {
    const uiModel = (this.getView()?.getModel("ui") ?? this.getOwnerComponent()?.getModel("ui")) as JSONModel;
    if (!uiModel) {
      return;
    }
    for (const flag of ["/sapInvoiceLinkVisible", "/sapMode"]) {
      if (uiModel.getProperty(flag) === undefined) {
        uiModel.setProperty(flag, false);
      }
    }
  }

  private async applySapLinkVisibility(): Promise<boolean> {
    const uiModel = this.getModel("ui") as JSONModel;

    const systemInfo = await this.getSystemInfo();
    const sapMode = systemInfo?.erp === "SAPB1";
    uiModel.setProperty("/sapInvoiceLinkVisible", sapMode && SAP_INVOICE_LINK_ENABLED);
    uiModel.setProperty("/sapMode", sapMode);
    return sapMode;
  }

  private detailRouteMatched(ev: Route$MatchedEvent): void {
    const { id } = ev.getParameter("arguments") as { id: string };
    if (id == null) return;

    this._loadKey = id;
    // Os documentos da carga anterior não habilitam o botão "Ajuste fiscal" desta.
    (this.getView().getModel("adjust") as JSONModel).setProperty("/Invoices", []);
    // A view sobrevive à troca de carga: o quadro da carga anterior não pode aparecer até a resposta chegar.
    const knownCoverage = this._coverage.reset(id);
    // Síncrono, antes do round trip: a view sobrevive à troca de carga e a tabela não pode mostrar (nem
    // recarregar, no refreshAll) as divergências da carga anterior. Modo SAP já conhecido e cobertura sabidamente
    // desligada: liga na hora; senão desliga. Com a cobertura ligada (GAC-1226 §9) o quadro da cobertura substitui as
    // divergências, que nem são requisitadas. Desconhecidos, o modo e as opções chegam depois: as divergências são
    // ligadas só se o modo valer true, a cobertura estiver desligada e a carga da rota ainda for a mesma.
    if (SAP_INVOICE_LINK_ENABLED && (this.getModel("ui") as JSONModel)?.getProperty("/sapMode") === true
      && knownCoverage && !knownCoverage.Enabled) {
      this.bindDivergences(id);
    } else {
      this.unbindDivergences();
    }
    Promise.all([this.applySapLinkVisibility(), requestFiscalCoverageOptions()]).then(([sapMode, options]) => {
      if (this._loadKey !== id) return;
      if (SAP_INVOICE_LINK_ENABLED && sapMode && !options.Enabled && this._divergencesKey !== id) {
        this.bindDivergences(id);
      }
      if (options.Enabled) {
        this._coverage.applyOptions(options);
        void this._coverage.refresh(id);
      }
    }).catch((e: unknown) => Log.error("Não foi possível obter o modo de integração do sistema.", (e as Error)?.message));
    this.bindElement(`/ShipmentLoads(${id})`);

    // Passa a chave explícita: bindElement não espera a resposta, e currentLoadKey() leria a
    // Key de um contexto ainda sem dados nesta primeira chamada. `.catch()` em vez de `void`: uma
    // falha aqui não pode virar uma rejeição não tratada silenciosa. Mesmo motivo para a
    // situação dos transbordos (GAC-1181, Task 11) — precisa da chave explícita pelo mesmo motivo.
    this.refreshAttachments(id).catch(
      () => MessageBox.error("Erro ao carregar os anexos da carga."));
    this.refreshTransshipmentLinkage(id).catch(
      () => MessageBox.error("Erro ao carregar a situação dos transbordos."));
    this.refreshRemovalPurchaseLegs(id).catch(
      () => MessageBox.error("Erro ao carregar os romaneios de compra da carga."));
    this.bindRefusalSalesReturns(id);
    // A view sobrevive à troca de carga: o painel da carga anterior não pode aparecer até a resposta chegar.
    (this.getView().getModel("pendingRefusal") as JSONModel).setData({ visible: false, Rows: [] });
    this.refreshPendingRefusal(id).catch(
      () => MessageBox.error("Erro ao carregar a recusa aguardando NF-e."));
  }

  /**
   * Documentos de devolução da carga (GAC-1226), com a situação da nota de cada um. As devoluções levam o
   * `ShipmentLoadKey` da venda de origem. `$filter` estático: `InvoiceType` é enum e o `sap.ui.model.Filter` não sabe
   * formatá-lo. Os campos lidos pelos formatters vão no `$select` explícito, para não dependerem de coluna visível.
   */
  private bindRefusalSalesReturns(loadKey: string): void {
    const table = this.byId("loadRefusalSalesReturnsTable") as Table;
    if (!table) {
      Log.error("Tabela das devoluções da recusa (loadRefusalSalesReturnsTable) não encontrada.");
      return;
    }
    table.bindRows({
      path: "/SalesInvoices",
      sorter: new Sorter("RowId", true),
      parameters: {
        $filter: `ShipmentLoadKey eq ${loadKey} and InvoiceType eq 'Return'`,
        $select: "Key,InvoiceNumber,InvoiceDate,CardCode,CardName,InvoiceStatus,IsNfeReturn,NfeStatus,"
          + "TaxDocumentIssuedByThirdParty,TaxDocumentNumber,TaxDocumentSeries",
        $$ownRequest: true,
      },
    });
  }

  /** Abre o documento da devolução da linha. */
  onOpenRefusalSalesReturn(ev: Link$PressEvent): void {
    const key = (ev.getSource().getBindingContext() as Context)?.getProperty("Key") as string;
    if (key) this.navTo("salesInvoicesDetail", { id: key });
  }

  /** Desliga a tabela de divergências (fora do modo SAP, ou enquanto o modo não é conhecido). */
  private unbindDivergences(): void {
    this._divergencesKey = "";
    (this.byId("loadDivergencesTable") as Table)?.unbindRows();
  }

  /**
   * Liga a tabela de divergências ao conjunto SalesInvoiceDivergences filtrado pela carga: o servidor não
   * serve a navegação `InvoiceDivergences` da carga (só métodos dedicados, como `Invoices`).
   */
  private bindDivergences(loadKey: string): void {
    const table = this.byId("loadDivergencesTable") as Table;
    if (!table) {
      Log.error("Tabela de divergências (loadDivergencesTable) não encontrada.");
      return;
    }
    this._divergencesKey = loadKey;
    table.bindRows({
      path: "/SalesInvoiceDivergences",
      filters: [new Filter("ShipmentLoadKey", FilterOperator.EQ, loadKey)],
      sorter: new Sorter("CreatedAt", true),
      parameters: {
        $select: "Key,LinkType,EffectiveQuantity,InvoiceQuantity,QuantityDifference,EffectiveValue,InvoiceValue,ValueDifference,Status,CreatedAt",
        $expand: "SalesInvoice($select=InvoiceNumber,TaxDocumentNumber)",
      },
    });
  }

  async onShip(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) return;

    const load = await ctx.requestObject() as {
      Key: string; Code: string; ItemCode: string; WarehouseCode?: string; TruckDriverCode?: string;
    };
    // Os nomes não estão no $select da view: lidos à parte para o diálogo mostrar a descrição.
    const warehouseName = (await ctx.requestProperty("WarehouseName")) as string;
    const driverName = (await ctx.requestProperty("TruckDriverName")) as string;

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    // Marca o armazém como já carregado ANTES do setData: o listener do modelo não deve disparar uma
    // carga redundante, o loadShipReleases explícito abaixo é o único gatilho na abertura.
    this._shipReleasesWarehouse = load.WarehouseCode ?? "";
    (this.getView().getModel("ship") as JSONModel).setData({
      LoadKey: load.Key,
      LoadCode: load.Code,
      ItemCode: load.ItemCode,
      WarehouseCode: load.WarehouseCode ?? "",
      WarehouseName: warehouseName ?? "",
      TruckDriverCode: load.TruckDriverCode ?? "",
      TruckDriverName: driverName ?? "",
      TransactionDate: today,
      GrossWeight: "",
      Comments: "",
    });
    await RoyaltyFieldsHelper.initPurchase(this, load.ItemCode);

    this._shipDialogLoading ??= (Fragment.load({
      id: this.getView().getId(),
      name: "siagrob1.view.shipmentLoads.fragments.ShipDialog",
      controller: this,
    }) as Promise<Dialog>).then((dialog) => {
      this.getView().addDependent(dialog);
      this._shipDialog = dialog;
      // Ordem e largura das colunas da tabela de liberações por usuário (ids estáveis no fragmento).
      this.registerTableLayouts(dialog);
      return dialog;
    });
    await this._shipDialogLoading;

    await this.loadShipReleases();
    this._shipDialog.open();
  }

  private async loadShipReleases(): Promise<void> {
    const ship = (this.getView().getModel("ship") as JSONModel).getData() as {
      ItemCode: string; WarehouseCode: string;
    };
    const releases = this.getView().getModel("shipReleases") as JSONModel;
    (this.byId("shipReleasesTable") as Table | undefined)?.clearSelection();
    this._shipReleasesWarehouse = ship.WarehouseCode;

    if (!ship.ItemCode || !ship.WarehouseCode) {
      releases.setData([]);
      return;
    }

    const func = (this.getModel() as ODataModel).bindContext("/ShipmentReleasesGetPurchaseContracts(...)");
    func.setParameter("ItemCode", ship.ItemCode);
    func.setParameter("WarehouseCode", ship.WarehouseCode);

    try {
      await func.invoke();
      releases.setData(func.getBoundContext().getObject() as object[]);
    } catch (e) {
      releases.setData([]);
      MessageBox.error((e as Error).message);
    }
  }

  onShipWarehouseChange(): void {
    const ship = (this.getView().getModel("ship") as JSONModel).getData() as { WarehouseCode?: string };
    if (!this._shipDialog || ship.WarehouseCode === this._shipReleasesWarehouse) return;
    void this.loadShipReleases();
  }

  async onConfirmShip(): Promise<void> {
    if (this._shipInFlight) return;
    this._shipInFlight = true;

    try {
      const ship = (this.getView().getModel("ship") as JSONModel).getData() as {
        LoadKey: string; WarehouseCode: string; TruckDriverCode: string;
        TransactionDate: string; GrossWeight: string | number; Comments: string;
      };
      // Seleção da sap.ui.table é por índice do binding: o contexto do índice é a linha que o usuário vê marcada.
      const releasesTable = this.byId("shipReleasesTable") as Table;
      const selectedIndex = releasesTable.getSelectedIndex();
      const releaseKey = (selectedIndex < 0 ? undefined
        : releasesTable.getContextByIndex(selectedIndex)?.getProperty("ShipmentReleaseKey")) as string;

      if (!releaseKey) {
        MessageBox.warning("Selecione a liberação de embarque.");
        return;
      }
      if (!ship.WarehouseCode || !ship.TruckDriverCode) {
        MessageBox.warning("Informe o armazém e o motorista.");
        return;
      }
      if (!ship.TransactionDate) {
        MessageBox.warning("Informe a data.");
        return;
      }
      if (!(Number(ship.GrossWeight) > 0)) {
        MessageBox.warning("Informe o peso bruto maior que zero.");
        return;
      }

      const action = (this.getModel() as ODataModel).bindContext("/ShipmentLoadsShip(...)");
      action.setParameter("Key", ship.LoadKey);
      action.setParameter("ShipmentReleaseKey", releaseKey);
      action.setParameter("WarehouseCode", ship.WarehouseCode);
      action.setParameter("TruckDriverCode", ship.TruckDriverCode);
      // Meio-dia de Brasília: a conversão para o fuso do servidor não muda o dia.
      action.setParameter("TransactionDate", `${ship.TransactionDate}T12:00:00-03:00`);
      action.setParameter("GrossWeight", Number(ship.GrossWeight));
      action.setParameter("Comments", ship.Comments);
      const royalty = RoyaltyFieldsHelper.purchasePayload(this);
      action.setParameter("RoyaltySituation", royalty.RoyaltySituation);
      action.setParameter("RoyaltyTestCode", royalty.RoyaltyTestCode);

      this.setBusy(true);
      try {
        await action.invoke();
        const result = action.getBoundContext().getObject() as { storageTransactionCode: string };
        this._shipDialog.close();
        MessageToast.show(`Romaneio ${result.storageTransactionCode} expedido na carga.`);
        this.refreshAll();
      } catch {
        // A mensagem do servidor já aparece pelo handler global de mensagens OData; o diálogo
        // continua aberto para o usuário corrigir.
      } finally {
        this.setBusy(false);
      }
    } finally {
      this._shipInFlight = false;
    }
  }

  /** Filtrar/ordenar muda os índices do binding: limpa a seleção para não apontar para outra liberação. */
  onShipReleasesFilterOrSort(): void {
    (this.byId("shipReleasesTable") as Table | undefined)?.clearSelection();
  }

  onCloseShip(): void {
    this._shipDialog.close();
  }

  async onBill(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) return;

    // requestProperty, não getObject: com autoExpandSelect o $select só traz o que a view liga
    // (BranchCode, por exemplo, não está em nenhum controle) e o diálogo precisa dos campos todos.
    const fields: (keyof BillingLoad)[] = ["Key", "Code", "ItemCode", "ItemName", "BranchCode", "AvailableQuantity",
      "TruckDriverCode", "TruckDriverName", "TruckCode", "CarrierCardCode", "CarrierName"];
    const values = await ctx.requestProperty([...fields, "LoadType", "Status"] as string[]) as unknown[];
    const load = Object.fromEntries(fields.map((f, i) => [f, values[i]])) as BillingLoad;
    const [loadType, status] = values.slice(fields.length) as string[];

    // GAC-1226 §7.1: carga sem romaneio com a emissão antecipada ligada fatura pelo planejado da liberação.
    const advance = isAdvanceBilling(loadType, status,
      (this.getView().getModel("coverage") as JSONModel).getProperty("/AdvanceBillingEnabled") === true);
    await this._billing.open(load, { advance });
  }

  async onLinkSapInvoice(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) return;

    const fields: (keyof SapLinkLoad)[] = ["Key", "Code", "ItemCode", "CardCode"];
    const values = await ctx.requestProperty(fields as string[]) as unknown[];
    const load = Object.fromEntries(fields.map((f, i) => [f, values[i]])) as SapLinkLoad;
    await this._sapLink.open(load);
  }

  saveBillingDialog() {
    return this._billing.save();
  }

  closeBillingDialog() {
    this._billing.close();
  }

  onBillingReleaseSelect() {
    return this._billing.onReleaseSelect();
  }

  onBillingReleaseSearch(event: SearchField$LiveChangeEvent | SearchField$SearchEvent) {
    this._billing.onReleaseSearch(event.getSource().getValue());
  }

  async onRecalculate(): Promise<void> {
    const action = (this.getModel() as ODataModel).bindContext("/ShipmentLoadsRecalculateInvoiced(...)");
    action.setParameter("Key", this._loadKey);

    this.setBusy(true);
    try {
      await action.invoke();
      this.refreshAll();
      MessageToast.show("Saldo recalculado.");
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this.setBusy(false);
    }
  }

  async onCancelLoad(): Promise<void> {
    const reason = await DialogHelper.promptDialog(
      "Cancelar Carga", "Informe o motivo do cancelamento:");

    if (!reason) return;

    const action = (this.getModel() as ODataModel).bindContext("/ShipmentLoadsCancel(...)");
    action.setParameter("Key", this._loadKey);
    action.setParameter("CancellationReason", reason);

    this.setBusy(true);
    try {
      await action.invoke();
      this.refreshAll();
      MessageToast.show("Carga cancelada. Romaneios devolvidos à montagem.");
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Conclui a carga de remoção (GAC-1175). O encerramento é manual porque a remoção não tem
   * faturamento que a feche — e por isso vem com Reabrir ao lado, para o clique errado não
   * custar o cancelamento da carga.
   */
  async onCompleteLoad(): Promise<void> {
    if (!await DialogHelper.confirmDialog(
      "Concluir esta carga de remoção ? Ela deixará de aceitar novas entradas.")) return;

    await this.invokeLoadAction("/ShipmentLoadsComplete(...)", "Carga concluída.");
  }

  async onReopenLoad(): Promise<void> {
    if (!await DialogHelper.confirmDialog("Reabrir esta carga de remoção ?")) return;

    await this.invokeLoadAction("/ShipmentLoadsReopen(...)", "Carga reaberta.");
  }

  /** Action que só recebe a chave da carga — o formato de Concluir e Reabrir. */
  private async invokeLoadAction(actionPath: string, successMessage: string): Promise<void> {
    const action = (this.getModel() as ODataModel).bindContext(actionPath);
    action.setParameter("Key", this._loadKey);

    this.setBusy(true);
    try {
      await action.invoke();
      this.refreshAll();
      MessageToast.show(successMessage);
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Só romaneios VIGENTES (Expedição, sem terem sido substituídos por uma troca de liberação)
   * podem ser desvinculados ou trocados — a Original substituída, o Estorno e a Expedição de
   * troca de outra troca já não representam o embarque corrente da carga (GAC-1177 v2).
   */
  private isVigenteRow(context: Context): boolean {
    const type = context.getProperty("TransactionType") as string;
    const replacedBy = context.getProperty("ReplacedByShippingReleaseChangeKey") as string;

    // GAC-1175: cada natureza de carga tem o seu tipo de romaneio, e só ele é desvinculável.
    // Na Remoção não existe troca de liberação, então `replacedBy` é sempre nulo lá.
    const loadType = this.getView().getBindingContext()?.getProperty("LoadType") as string;
    const expected = loadType === "Removal" ? "Receipt" : "SalesShipment";

    return type === expected && !replacedBy;
  }

  /**
   * Desvincula romaneios, devolvendo-os à lista de disponíveis.
   *
   * O backend recusa se houver documento de saída vivo na carga: encolher o volume por baixo de
   * uma nota já emitida furaria a invariante que o guard de faturamento não vigia — ele valida
   * o que entra, não o que sai. A mensagem de recusa vem de lá.
   */
  async onDetachShipments(): Promise<void> {
    const table = this.byId("loadTransactionsTable") as Table;
    const selected = table.getSelectedIndices();

    if (selected.length < 1) {
      MessageBox.warning("Selecione ao menos 1 romaneio para desvincular.");
      return;
    }

    const contexts = selected.map(i => table.getContextByIndex(i) as Context);

    if (contexts.some(c => !this.isVigenteRow(c))) {
      MessageBox.warning("Selecione apenas romaneios vigentes da carga.");
      return;
    }

    if (!await DialogHelper.confirmDialog(
      `Desvincular ${selected.length} romaneio(s) desta carga ?`)) return;

    const keys = contexts.map(c => c.getProperty("Key") as string);

    const action = (this.getModel() as ODataModel)
      .bindContext("/ShipmentLoadsDetachTransactions(...)");
    action.setParameter("Key", this._loadKey);
    action.setParameter("StorageTransactionKeys", keys);

    this.setBusy(true);
    try {
      await action.invoke();
      table.clearSelection();
      this.refreshAll();
      MessageToast.show(`${keys.length} romaneio(s) desvinculado(s).`);
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this.setBusy(false);
    }
  }

  /** Trava de reentrância do estorno: setada antes do primeiro await. */
  private _reverseInFlight = false;

  /**
   * Estorno do embarque a partir da carga: desvincula o romaneio e estorna a Expedição, devolvendo o saldo ao
   * contrato de compra e à liberação de embarque. O estorno (`ShippingTransactionsReverse`) só aceita romaneio
   * solto, por isso as duas ações viram uma decisão só — mesmo fluxo da tela "Romaneios de Embarque". Se o estorno
   * falhar depois do desvínculo, o romaneio fica solto e pode ser estornado por aquela tela.
   */
  async onReverseShipment(): Promise<void> {
    if (this._reverseInFlight) return;
    this._reverseInFlight = true;

    try {
      const table = this.byId("loadTransactionsTable") as Table;
      const selected = table.getSelectedIndices();

      if (selected.length !== 1) {
        MessageBox.warning("Selecione 1 romaneio para estornar.");
        return;
      }

      const row = table.getContextByIndex(selected[0]) as Context;
      if (!this.isVigenteRow(row)) {
        MessageBox.warning("Selecione um romaneio vigente da carga.");
        return;
      }

      const code = row.getProperty("Code") as string;
      const status = row.getProperty("TransactionStatus") as string;
      if (status === "Invoiced") {
        MessageBox.warning(`O romaneio ${code} já foi faturado e não pode ser estornado.`);
        return;
      }
      if (status === "Cancelled" || status === "Returned") {
        MessageBox.warning(`O romaneio ${code} já está cancelado ou estornado.`);
        return;
      }

      const load = this.getView().getBindingContext() as Context;
      const loadCode = load.getProperty("Code") as string;
      const loadStatus = load.getProperty("Status") as string;
      if (loadStatus === "Cancelled") {
        MessageBox.warning(`A carga ${loadCode} está cancelada — seus romaneios já foram devolvidos.`);
        return;
      }
      // Spec 2026-10-09: carga travada pela recusa aguardando NF-e — mesma mensagem do servidor.
      if (loadStatus === "RefusalPending") {
        MessageBox.warning(
          `A carga ${loadCode} tem uma recusa aguardando NF-e de entrada: emita as NF-e ou cancele a recusa.`);
        return;
      }
      // A UI decide pelo status da carga; o backend, pela existência de documento de saída vivo. Quando a carga pode
      // ter NF antecipada viva (GAC-1226 §7.3) o servidor decide, e a recusa dele aparece pelo handler global de
      // mensagens OData.
      const closedWarning = closedLoadWarning(
        loadCode, loadStatus, formatter.formatShipmentLoadStatus(loadStatus), "estornar este romaneio",
        mayHaveAdvanceNote(
          (this.getView().getModel("coverage") as JSONModel).getProperty("/Enabled") === true,
          loadStatus, Number(load.getProperty("InvoiceExcessQuantity") ?? 0), this.hasLiveAdvanceInvoice()));

      if (closedWarning) {
        MessageBox.warning(closedWarning);
        return;
      }

      if (!await DialogHelper.confirmDialog(
        `Desvincular o romaneio ${code} da carga e estornar o embarque ? `
        + "O saldo volta para o contrato de compra e para a liberação de embarque.",
        "Estornar Embarque")) return;

      const shipmentKey = row.getProperty("Key") as string;
      const model = this.getModel() as ODataModel;

      this.setBusy(true);
      try {
        const detach = model.bindContext("/ShipmentLoadsDetachTransactions(...)");
        detach.setParameter("Key", this._loadKey);
        detach.setParameter("StorageTransactionKeys", [shipmentKey]);
        await detach.invoke();

        const reverse = model.bindContext("/ShippingTransactionsReverse(...)");
        reverse.setParameter("Key", shipmentKey);
        await reverse.invoke();

        MessageToast.show(`Embarque do romaneio ${code} estornado.`);
      } catch {
        // A mensagem do servidor já aparece pelo handler global de mensagens OData.
      } finally {
        this.setBusy(false);
        table.clearSelection();
        this.refreshAll();
      }
    } finally {
      this._reverseInFlight = false;
    }
  }

  /**
   * Troca a liberação (contrato de compra) de 1 romaneio, ou inverte a de 2 (GAC-1177 v2).
   * Gera um estorno (12) na origem e uma nova Expedição (7) no destino, com a data da carga;
   * pode ajustar o peso total da carga pela regra da quantidade. O backend valida saldo,
   * contrato encerrado e liberação ativa, e registra o motivo na Movimentação.
   */
  async onChangeRelease(): Promise<void> {
    const table = this.byId("loadTransactionsTable") as Table;
    const selected = table.getSelectedIndices();

    if (selected.length < 1 || selected.length > 2) {
      MessageBox.warning(
        "Selecione 1 romaneio para trocar a liberação ou 2 romaneios para inverter as liberações entre eles.");
      return;
    }

    const contexts = selected.map(i => table.getContextByIndex(i) as Context);

    if (contexts.some(c => !this.isVigenteRow(c))) {
      MessageBox.warning("Selecione apenas romaneios vigentes da carga.");
      return;
    }

    // getObject + acesso opcional: getProperty("Nav/Campo") estoura com navegação nula.
    const rows: ChangeReleaseRow[] = contexts.map(context => {
      const o = context.getObject() as {
        Key: string; Code: string; GrossWeight: number; ItemCode: string; WarehouseCode: string;
        WarehouseName?: string; ShipmentReleaseKey: string; CardName?: string;
        ShipmentRelease?: { PurchaseContract?: { Code?: string } };
      };
      return {
        Key: o.Key,
        Code: o.Code,
        GrossWeight: o.GrossWeight,
        ItemCode: o.ItemCode,
        WarehouseCode: o.WarehouseCode,
        WarehouseName: o.WarehouseName,
        ShipmentReleaseKey: o.ShipmentReleaseKey,
        ContractCode: o.ShipmentRelease?.PurchaseContract?.Code,
        CardName: o.CardName,
      };
    });

    if (rows.some(r => !r.ShipmentReleaseKey)) {
      MessageBox.warning("Há romaneio selecionado sem liberação de embarque.");
      return;
    }

    const isSwap = rows.length === 2;

    if (isSwap) {
      if (rows[0].ShipmentReleaseKey === rows[1].ShipmentReleaseKey) {
        MessageBox.warning("Os dois romaneios já estão na mesma liberação: não há o que inverter.");
        return;
      }
      rows[0].NewContractCode = rows[1].ContractCode;
      rows[0].NewCardName = rows[1].CardName;
      rows[0].NewWarehouseCode = rows[1].WarehouseCode;
      rows[0].NewWarehouseName = rows[1].WarehouseName;
      rows[1].NewContractCode = rows[0].ContractCode;
      rows[1].NewCardName = rows[0].CardName;
      rows[1].NewWarehouseCode = rows[0].WarehouseCode;
      rows[1].NewWarehouseName = rows[0].WarehouseName;
    }

    for (const row of rows) {
      row.ContractText = `${row.ContractCode ?? ""} ${row.CardName ?? ""}`.trim();
      row.WarehouseText = `(${row.WarehouseCode ?? ""}) ${row.WarehouseName ?? ""}`;
      if (isSwap) {
        row.NewContractText = `${row.NewContractCode ?? ""} ${row.NewCardName ?? ""}`.trim();
        row.NewWarehouseText = `(${row.NewWarehouseCode ?? ""}) ${row.NewWarehouseName ?? ""}`;
      }
    }

    this.setBusy(true);
    try {
      let targets: ReleaseTarget[] = [];

      if (!isSwap) {
        const func = (this.getModel() as ODataModel)
          .bindContext("/ShipmentReleasesGetPurchaseContracts(...)");
        func.setParameter("ItemCode", rows[0].ItemCode);
        // "" = todos os armazéns: a troca simples não fica presa ao armazém da Expedição
        // original, e a function exige o parâmetro explícito (não aceita omiti-lo).
        func.setParameter("WarehouseCode", "");
        await func.invoke();

        // Coleção pode chegar como array ou como envelope { value: [...] }.
        const result = func.getBoundContext().getObject() as ReleaseTarget[] | { value?: ReleaseTarget[] };
        const all = Array.isArray(result) ? result : result?.value ?? [];
        targets = all
          .filter(t => t.ShipmentReleaseKey?.toLowerCase() !== rows[0].ShipmentReleaseKey.toLowerCase())
          .map(t => ({
            ...t,
            OriginText: formatter.releaseOriginText(t.Origin),
            StandardCashFlowDateText: formatter.formatDate(t.StandardCashFlowDate),
            DeliveryLocationText: `(${t.DeliveryLocationCode ?? ""}) ${t.DeliveryLocationName ?? ""}`,
          }));
      }

      this.getView().setModel(new JSONModel({
        IsSwap: isSwap, Rows: rows, Targets: targets, Reason: "", busy: false,
      } as ChangeReleaseForm), "changeRelease");

      if (!this._changeReleaseDialog) {
        this._changeReleaseDialog = await Fragment.load({
          id: this.getView().getId(),
          name: "siagrob1.view.shipmentLoads.fragments.ChangeRelease",
          controller: this,
        }) as Dialog;
        this.getView().addDependent(this._changeReleaseDialog);
        // Ordem e largura das colunas das duas tabelas por usuário (ids estáveis no fragmento).
        this.registerTableLayouts(this._changeReleaseDialog);
      }

      // Reabrir não herda a escolha da vez anterior.
      (this.byId("changeReleaseTargets") as Table).clearSelection();
      this._changeReleaseDialog.open();
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this.setBusy(false);
    }
  }

  async onConfirmChangeRelease(): Promise<void> {
    // Trava ANTES do primeiro await: duplo clique dispararia duas trocas.
    if (this._changeReleaseInFlight) return;

    const form = this.getView().getModel("changeRelease") as JSONModel;
    const data = form.getData() as ChangeReleaseForm;

    if (!data.Reason?.trim()) {
      MessageBox.warning("Informe o motivo da troca.");
      return;
    }

    let salesKeys: string[];
    let targetKeys: string[];

    if (data.IsSwap) {
      salesKeys = [data.Rows[0].Key, data.Rows[1].Key];
      targetKeys = [data.Rows[1].ShipmentReleaseKey, data.Rows[0].ShipmentReleaseKey];
    } else {
      const targetsTable = this.byId("changeReleaseTargets") as Table;
      const index = targetsTable.getSelectedIndex();
      const target = index >= 0
        ? targetsTable.getContextByIndex(index)?.getObject() as ReleaseTarget
        : undefined;
      if (!target) {
        MessageBox.warning("Selecione a liberação de destino.");
        return;
      }
      salesKeys = [data.Rows[0].Key];
      targetKeys = [target.ShipmentReleaseKey];
    }

    this._changeReleaseInFlight = true;
    form.setProperty("/busy", true);

    const action = (this.getModel() as ODataModel).bindContext("/ShippingTransactionsChangeRelease(...)");
    action.setParameter("SalesStorageTransactionKeys", salesKeys);
    action.setParameter("TargetShipmentReleaseKeys", targetKeys);
    action.setParameter("Reason", data.Reason.trim());

    try {
      await action.invoke();
      this._changeReleaseDialog.close();
      (this.byId("loadTransactionsTable") as Table).clearSelection();
      this.refreshAll();
      MessageToast.show(data.IsSwap ? "Liberações invertidas." : "Liberação trocada.");
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      form.setProperty("/busy", false);
      this._changeReleaseInFlight = false;
    }
  }

  /** Filtrar/ordenar muda os índices do binding: limpa a seleção para não enviar outra liberação que a vista. */
  onChangeReleaseTargetsFilterOrSort(): void {
    (this.byId("changeReleaseTargets") as Table | undefined)?.clearSelection();
  }

  onCloseChangeRelease(): void {
    this._changeReleaseDialog.close();
  }

  /**
   * Abre o diálogo de recusa, carregando os documentos de saída ainda devolvíveis da carga.
   *
   * A quantidade a devolver já nasce preenchida com o saldo devolvível de cada documento (a
   * recusa total é o caso comum); quem recusa em parte só reduz o número, e quem não recusou um
   * documento zera a linha dele.
   */
  async onRefuse(): Promise<void> {
    const model = this.getModel() as ODataModel;
    const func = model.bindContext("/ShipmentLoadsGetRefusableDocuments(...)");
    func.setParameter("Key", this._loadKey);

    this.setBusy(true);
    try {
      await func.invoke();

      // getObject() de uma function que devolve COLEÇÃO entrega o envelope OData
      // ({ "@odata.context": ..., value: [...] }), e não o array — chamar .forEach direto
      // estoura "documents.forEach is not a function". Passa nos gates e só quebra no navegador.
      const result = func.getBoundContext().getObject() as { value?: RefusableDocument[] };

      const documents = result?.value ?? [];

      if (documents.length === 0) {
        MessageBox.warning(
          "Esta carga não tem documento de saída confirmado a devolver.");
        return;
      }

      documents.forEach(d => d.ReturnQuantity = d.RefusableQuantity);

      this.getView().setModel(new JSONModel(documents), "refusalDocs");
      this.getView().setModel(new JSONModel({
        DestinationIndex: 0,
        DestinationWarehouseCode: "",
        DestinationWarehouseName: "",
        TransitLossReason: "",
        Reason: "",
        busy: false,
      } as RefusalForm), "refusal");

      if (!this._refusalDialog) {
        this._refusalDialog = await Fragment.load({
          id: this.getView().getId(),
          name: "siagrob1.view.shipmentLoads.fragments.Refusal",
          controller: this,
        }) as Dialog;

        this.getView().addDependent(this._refusalDialog);

        // O diálogo renderiza por conta própria e não passa pelo `onBeforeRendering` da view.
        this.registerTableLayouts(this._refusalDialog);
      }

      this._refusalDialog.open();
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Value help do armazém de destino, com escrita PRÓPRIA no model `refusal`.
   *
   * Não usa o `openWarehouseValueHelp` comum de propósito: aquele resolve o destino da
   * descrição por `oInput.getBindingContext()` SEM nome de model, e esta view tem element
   * binding OData (`/ShipmentLoads(...)`). O helper então tentava gravar
   * `DestinationWarehouseName` na entidade da carga e o OData recusava com
   * "Not a (navigation) property" — o diálogo escolhia o armazém e morria em seguida.
   * Nas telas de Add/Edit aquele helper funciona porque a página não tem contexto OData e ele
   * cai no ramo do JSON model.
   */
  async openRefusalWarehouseValueHelp(): Promise<void> {
    const selected = await DialogHelper.openTableSelectDialog(
      this, "WarehousesSelectDialog", ["Code", "Name", "TaxId", "FName"], []);

    if (!selected) return;

    const refusal = this.getView().getModel("refusal") as JSONModel;

    refusal.setProperty("/DestinationWarehouseCode", selected.getProperty("Code") as string);
    refusal.setProperty("/DestinationWarehouseName", selected.getProperty("Name") as string);
  }

  /**
   * Trocar para "segue para novo destino" limpa o armazém: deixá-lo preenchido e invisível
   * mandaria um código de armazém junto de uma recusa que não devolve nada a armazém nenhum. Os
   * índices 1 (armazém) e 2 (transbordo, GAC-1181 Task 11) são os dois que MANTÊM o armazém.
   */
  onRefusalDestinationChange(): void {
    const refusal = this.getView().getModel("refusal") as JSONModel;
    const index = refusal.getProperty("/DestinationIndex") as number;

    if (index !== 1 && index !== 2) {
      refusal.setProperty("/DestinationWarehouseCode", "");
      refusal.setProperty("/DestinationWarehouseName", "");
    }

    // O tipo da quebra só vale para o quarto destino.
    if (index !== 3) {
      refusal.setProperty("/TransitLossReason", "");
    }
  }

  onCloseRefusal(): void {
    this._refusalDialog?.close();
  }

  async onConfirmRefusal(): Promise<void> {
    // Trava de reentrância avaliada e setada ANTES do primeiro await: um duplo clique enfileira
    // duas recusas do mesmo documento, e a segunda estouraria no meio do caminho.
    if (this._refusalInFlight) return;
    this._refusalInFlight = true;

    const refusalModel = this.getView().getModel("refusal") as JSONModel;
    const docsModel = this.getView().getModel("refusalDocs") as JSONModel;

    try {
      const form = refusalModel.getData() as RefusalForm;
      const documents = docsModel.getData() as RefusableDocument[];

      const lines = documents.filter(d => Number(d.ReturnQuantity ?? 0) > 0);

      if (lines.length === 0) {
        MessageBox.warning("Informe a quantidade a devolver de ao menos um documento de saída.");
        return;
      }

      const excess = lines.find(d => Number(d.ReturnQuantity) > d.RefusableQuantity);
      if (excess) {
        MessageBox.warning(
          `A quantidade a devolver do documento ${excess.InvoiceNumber} é maior que o ` +
          `saldo devolvível (${excess.RefusableQuantity.toLocaleString("pt-BR", { minimumFractionDigits: 3 })}).`);
        return;
      }

      const validationError = validateRefusalForm(form);
      if (validationError) {
        MessageBox.warning(validationError);
        return;
      }

      const params = destinationParameters(form);
      const toTransitLoss = params.Destination === "TransitLoss";

      // Na filial que emite NF-e pelo Siagro as devoluções nascem marcadas para nota: a recusa conclui na hora, com
      // elas confirmadas e a nota pendente (GAC-1226). Falha na consulta = false, como no faturamento: só muda o texto
      // da confirmação; a mensagem de sucesso segue a resposta do servidor.
      const ctx = this.getView().getBindingContext() as Context;
      const branchCode = (await ctx?.requestProperty("BranchCode")) as string;
      const withNfe = await this.isTaxCalculationActive(branchCode);

      const confirmed = toTransitLoss
        ? await this.confirmTransitLoss(withNfe)
        : await DialogHelper.confirmDialog(refusalConfirmText(params.Destination, withNfe));

      if (!confirmed) return;

      const action = (this.getModel() as ODataModel).bindContext("/ShipmentLoadsRefuse(...)");
      action.setParameter("Key", this._loadKey);
      action.setParameter("SalesInvoiceKeys", lines.map(l => l.SalesInvoiceKey));
      action.setParameter("Quantities", lines.map(l => Number(l.ReturnQuantity)));
      action.setParameter("Destination", params.Destination);
      action.setParameter("Reason", form.Reason.trim());
      // SEMPRE definido, nunca undefined: JSON.stringify omite chave undefined e o OData
      // rejeita o corpo inteiro por parâmetro faltando, sem dizer qual. O que não se aplica ao
      // destino vai null (armazém fora de 1/2, tipo da quebra fora de 3).
      action.setParameter("DestinationWarehouseCode", params.DestinationWarehouseCode);
      action.setParameter("TransitLossReason", params.TransitLossReason);

      refusalModel.setProperty("/busy", true);
      try {
        await action.invoke();
      } finally {
        refusalModel.setProperty("/busy", false);
      }

      // A resposta traz a chave da recusa só quando as devoluções nasceram marcadas para nota: a recusa já está
      // concluída, com elas confirmadas e a nota pendente (GAC-1226). Sem a chave, segue a mensagem do destino.
      const returnsPendingNote = refusalReturnsPendingNote(
        action.getBoundContext()?.getObject() as { refusalKey?: string; RefusalKey?: string });

      this._refusalDialog.close();
      this.refreshAll();

      const successMessages: Record<RefusalSuccessKind, string> = {
        ReturnsPendingNote: "Recusa registrada e devoluções confirmadas. A nota fiscal de cada devolução está pendente: " +
          "transmita a NF-e ou informe a nota do cliente no documento da devolução.",
        TransitLoss: "Recusa registrada. Quebra de trajeto lançada.",
        Transshipment: "Recusa registrada. Mercadoria seguirá para transbordo no armazém informado.",
        Warehouse: "Recusa registrada. Mercadoria devolvida ao armazém.",
        Rebilling: "Recusa registrada. Carga disponível para novo faturamento.",
      };
      MessageToast.show(successMessages[refusalSuccessKind(params.Destination, returnsPendingNote)], { duration: 6000 });
    } catch (e) {
      MessageBox.error((e as Error).message);
    } finally {
      this._refusalInFlight = false;
    }
  }

  /** Confirmação exclusiva do destino quebra de trajeto: a perda é definitiva para o estoque. */
  private confirmTransitLoss(withNfe: boolean): Promise<boolean> {
    return new Promise(resolve => {
      MessageBox.confirm(
        transitLossConfirmText(withNfe),
        {
          actions: ["Confirmar Quebra", MessageBox.Action.CANCEL],
          emphasizedAction: "Confirmar Quebra",
          onClose: (action: string) => resolve(action === "Confirmar Quebra"),
        });
    });
  }

  onNavBack(): void {
    this.navTo("shipmentLoads");
  }

  /* ------------------------------------------------------------------ */
  /* Contratos planejados (GAC-1185)                                      */
  /* ------------------------------------------------------------------ */

  /** Um diálogo por tipo: as colunas da liberação de compra e da de venda são diferentes. */
  private _plannedContractDialogs: Partial<Record<PlannedContractType, Dialog>> = {};

  /** Todas as liberações carregadas; o model "plannedReleases" mostra só as que passam na busca. */
  private _plannedReleases: PlannedRelease[] = [];

  onAddPlannedPurchaseContract(): Promise<void> {
    return this.openPlannedContractDialog("Purchase");
  }

  onAddPlannedSalesContract(): Promise<void> {
    return this.openPlannedContractDialog("Sales");
  }

  onRemovePlannedPurchaseContract(): Promise<void> {
    return this.removePlannedContract("Purchase");
  }

  onRemovePlannedSalesContract(): Promise<void> {
    return this.removePlannedContract("Sales");
  }

  /**
   * O planejamento é feito pela LIBERAÇÃO (rodada 2 do GAC-1185): o diálogo lista as liberações
   * disponíveis do produto da carga — as mesmas da Expedição de Grãos (compra) e do Faturamento
   * (venda) — e o servidor deriva o contrato da liberação escolhida.
   */
  private async openPlannedContractDialog(contractType: PlannedContractType): Promise<void> {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const itemCode = ((this.getView().getBindingContext() as Context)?.getProperty("ItemCode") as string) ?? "";

    if (!itemCode) {
      MessageBox.alert("A carga não tem produto: não há liberações a planejar.");
      return;
    }

    viewModel.setProperty("/plannedContractDialog", {
      title: PLANNED_RELEASE_DIALOGS[contractType].title,
      contractType,
      quantity: "",
      notes: "",
    });

    if (!this.getModel("plannedReleases")) {
      this.getView().setModel(new JSONModel([]), "plannedReleases");
    }

    let dialog: Dialog;

    this.setBusy(true);

    try {
      this._plannedReleases = await this.loadPlannedReleases(contractType, itemCode);

      dialog = this._plannedContractDialogs[contractType] ??= await DialogHelper.createDialog(
        this, PLANNED_RELEASE_DIALOGS[contractType].fragment);
    } catch (e) {
      MessageBox.error((e as Error).message || "Erro ao consultar as liberações.");
      return;
    } finally {
      this.setBusy(false);
    }

    // O diálogo é reaproveitado: busca, seleção e rolagem da abertura anterior não podem sobrar.
    const table = this.plannedReleaseControl<Table>(contractType, "table");

    table.clearSelection();
    (this.getModel("plannedReleases") as JSONModel).setData(this._plannedReleases);
    table.setFirstVisibleRow(0);
    this.plannedReleaseControl<SearchField>(contractType, "search").setValue("");

    dialog.open();
  }

  /** Liberações disponíveis do produto, pela mesma function da tela de referência de cada tipo. */
  private async loadPlannedReleases(contractType: PlannedContractType, itemCode: string): Promise<PlannedRelease[]> {
    const model = this.getModel() as ODataModel;
    let func;

    if (contractType === "Purchase") {
      func = model.bindContext("/ShipmentReleasesGetPurchaseContracts(...)");
      func.setParameter("ItemCode", itemCode);
      // "" = todos os armazéns: o planejamento não fica preso ao armazém da carga, e a function
      // exige o parâmetro explícito (não aceita omiti-lo).
      func.setParameter("WarehouseCode", "");
    } else {
      func = model.bindContext("/SalesShipmentReleasesGetAvailable(...)");
      func.setParameter("ItemCode", itemCode);
    }

    await func.invoke();

    // As duas functions devolvem array cru; o envelope `value` fica coberto por garantia.
    const result = func.getBoundContext().getObject() as { value?: PlannedRelease[] } | PlannedRelease[];
    const rows = Array.isArray(result) ? result : result?.value;

    return Array.isArray(rows) ? rows : [];
  }

  /**
   * Controles do diálogo de seleção. O `DialogHelper.createDialog` carrega o fragmento com o id
   * `<view>_<fragmento>`, então os ids locais ficam sob esse prefixo.
   */
  private plannedReleaseControl<T>(contractType: PlannedContractType, control: "table" | "search"): T {
    const config = PLANNED_RELEASE_DIALOGS[contractType];

    return Fragment.byId(`${this.getView().getId()}_${config.fragment}`, config[control]) as unknown as T;
  }

  onClosePlannedContractDialog(): void {
    Object.values(this._plannedContractDialogs).forEach(dialog => dialog?.close());
  }

  /**
   * Busca digitada acima da lista de liberações. A seleção da sap.ui.table é por ÍNDICE — sem o
   * cuidado abaixo, filtrar deixaria marcada outra liberação, na mesma posição, e o planejamento
   * sairia na liberação errada.
   *
   * O índice é o da ordem EXIBIDA: com uma coluna ordenada pelo usuário ele não coincide com a
   * posição no array filtrado. Por isso a linha é procurada de volta pela própria tabela, depois
   * de trocar os dados, e nunca por `indexOf` no array.
   */
  onPlannedReleaseSearch(event: SearchField$LiveChangeEvent | SearchField$SearchEvent): void {
    const contractType = (this.getModel("viewModel") as JSONModel)
      .getProperty("/plannedContractDialog/contractType") as PlannedContractType;
    const table = this.plannedReleaseControl<Table>(contractType, "table");
    const query = event.getSource().getValue();

    const selectedIndex = table.getSelectedIndex();
    const selected = selectedIndex >= 0
      ? table.getContextByIndex(selectedIndex)?.getObject() as PlannedRelease
      : undefined;

    const filtered = contractType === "Purchase"
      ? filterPlannedPurchaseReleases(this._plannedReleases, query)
      : filterBillingReleases(this._plannedReleases, query);

    table.clearSelection();
    (this.getModel("plannedReleases") as JSONModel).setData(filtered);
    table.setFirstVisibleRow(0);

    const newIndex = findRowIndex(
      (table.getBinding("rows") as JSONListBinding)?.getLength() ?? 0,
      (index) => table.getContextByIndex(index)?.getObject() as PlannedRelease,
      selected);

    if (newIndex >= 0) {
      table.setSelectedIndex(newIndex);
    }
  }

  async onConfirmPlannedContract(): Promise<void> {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const form = viewModel.getProperty("/plannedContractDialog") as {
      contractType: PlannedContractType; quantity: string; notes: string;
    };

    const table = this.plannedReleaseControl<Table>(form.contractType, "table");
    const selectedIndex = table.getSelectedIndex();
    const release = selectedIndex >= 0
      ? table.getContextByIndex(selectedIndex)?.getObject() as PlannedRelease
      : undefined;
    const releaseKey = plannedReleaseKey(form.contractType, release);

    if (!releaseKey) {
      MessageBox.alert("Selecione a liberação.");
      return;
    }

    const quantity = parsePlannedQuantity(form.quantity);

    if (!quantity.valid) {
      MessageBox.alert("A quantidade prevista deve ser maior que zero.");
      return;
    }

    const loadKey = this.currentLoadKey();

    this.onClosePlannedContractDialog();
    this.setBusy(true);

    try {
      const action = (this.getModel() as ODataModel)
        .bindContext("/ShipmentLoadsPlannedContractAdd(...)");
      action.setParameter("LoadKey", loadKey);
      action.setParameter("ContractType", form.contractType);
      action.setParameter("ReleaseKey", releaseKey);
      action.setParameter("Quantity", quantity.value);
      action.setParameter("Notes", (form.notes ?? "").trim() || null);
      await action.invoke();

      MessageToast.show("Contrato planejado incluído.");
      this.refreshPlannedContracts();
    } catch (e) {
      MessageBox.error((e as Error).message || "Erro ao incluir o contrato planejado.");
    } finally {
      this.setBusy(false);
    }
  }

  private async removePlannedContract(contractType: "Purchase" | "Sales"): Promise<void> {
    const table = this.byId(
      contractType === "Purchase" ? "loadPlannedPurchaseTable" : "loadPlannedSalesTable") as Table;
    const selected = table.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione um contrato planejado.");
      return;
    }

    const context = table.getContextByIndex(selected) as Context;

    if (!await DialogHelper.confirmDialog("Excluir o contrato planejado selecionado ?")) return;

    this.setBusy(true);

    try {
      const action = (this.getModel() as ODataModel)
        .bindContext("/ShipmentLoadsPlannedContractRemove(...)");
      action.setParameter("ContractType", contractType);
      action.setParameter("Key", context.getProperty("Key") as string);
      await action.invoke();

      MessageToast.show("Contrato planejado excluído.");
      this.refreshPlannedContracts();
    } catch (e) {
      MessageBox.error((e as Error).message || "Erro ao excluir o contrato planejado.");
    } finally {
      this.setBusy(false);
    }
  }

  /** As duas grids (cache próprio, `$$ownRequest`) e o log, que registra a inclusão/exclusão. */
  private refreshPlannedContracts(): void {
    ["loadPlannedPurchaseTable", "loadPlannedSalesTable", "shipmentLoadChangeLogsTable"].forEach(id => {
      ((this.byId(id) as Table)?.getBinding("rows") as ODataListBinding)?.refresh();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Comentários                                                         */
  /* ------------------------------------------------------------------ */

  private _commentDialog: Dialog;

  private selectedCommentContext(): Context | null {
    const table = this.byId("shipmentLoadCommentsTable") as Table;
    const selected = table.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione um comentário.");
      return null;
    }

    return table.getContextByIndex(selected) as Context;
  }

  /**
   * Autor ou admin. A permissão é decidida no SERVIDOR; isto só evita a viagem inútil.
   */
  private canModifyComment(context: Context): boolean {
    const sessionModel = this.getModel("sessionModel") as JSONModel;

    if (sessionModel?.getProperty("/isAdmin") === true) {
      return true;
    }

    const userName = (sessionModel?.getProperty("/userName") as string) ?? "";
    const author = (context.getProperty("CommentedBy") as string) ?? "";

    return userName !== "" && author.toLowerCase() === userName.toLowerCase();
  }

  /**
   * O diálogo trabalha sobre um buffer JSON, nunca sobre o contexto OData: two-way binding num
   * Detail deixaria um PATCH pendente no update group diferido e derrubaria o batch inteiro.
   * `key` nulo significa inclusão.
   */
  private prepareCommentDialog(title: string, text: string, key: string): void {
    (this.getModel("viewModel") as JSONModel).setProperty("/commentDialog", {
      title,
      text: text ?? "",
      key,
    });
  }

  private async openCommentDialog(): Promise<void> {
    this._commentDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.shipmentLoads.fragments.ShipmentLoadCommentDialog"
    );

    this._commentDialog.open();
  }

  /**
   * Recarrega a tabela de comentários (cache próprio, por `$$ownRequest`) e o log de alterações:
   * toda mutação de comentário grava linha no log.
   */
  private refreshCommentsList(): void {
    ["shipmentLoadCommentsTable", "shipmentLoadChangeLogsTable"].forEach(id => {
      const binding = (this.byId(id) as Table)?.getBinding("rows") as ODataListBinding;
      binding?.refresh();
    });
  }

  async onAddComment(): Promise<void> {
    if (!this.getView().getBindingContext()) {
      MessageBox.alert("Carga não carregada.");
      return;
    }

    this.prepareCommentDialog("Novo Comentário", "", null);
    await this.openCommentDialog();
  }

  async onEditComment(): Promise<void> {
    const context = this.selectedCommentContext();

    if (!context) return;

    if (!this.canModifyComment(context)) {
      MessageBox.alert("Somente o autor do comentário pode alterá-lo.");
      return;
    }

    this.prepareCommentDialog(
      "Editar Comentário",
      context.getProperty("CommentText") as string,
      context.getProperty("Key") as string
    );

    await this.openCommentDialog();
  }

  onCloseCommentDialog(): void {
    this._commentDialog?.close();
  }

  async onConfirmComment(): Promise<void> {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const text = ((viewModel.getProperty("/commentDialog/text") as string) ?? "").trim();

    if (text === "") {
      MessageBox.alert("Informe o texto do comentário.");
      return;
    }

    const commentKey = viewModel.getProperty("/commentDialog/key") as string;

    this.onCloseCommentDialog();
    this.setBusy(true);

    try {
      const model = this.getModel() as ODataModel;

      if (commentKey) {
        const action = model.bindContext("/ShipmentLoadsCommentUpdate(...)");
        action.setParameter("Key", commentKey);
        action.setParameter("Text", text);
        await action.invoke();
        MessageToast.show("Comentário alterado.");
      } else {
        const action = model.bindContext("/ShipmentLoadsCommentCreate(...)");
        action.setParameter("LoadKey", this._loadKey);
        action.setParameter("Text", text);
        await action.invoke();
        MessageToast.show("Comentário incluído.");
      }

      this.refreshCommentsList();
    } catch (e) {
      MessageBox.error((e as Error).message || "Erro ao gravar o comentário.");
    } finally {
      this.setBusy(false);
    }
  }

  async onRemoveComment(): Promise<void> {
    const context = this.selectedCommentContext();

    if (!context) return;

    if (!this.canModifyComment(context)) {
      MessageBox.alert("Somente o autor do comentário pode excluí-lo.");
      return;
    }

    if (!await DialogHelper.confirmDialog("Excluir o comentário selecionado ?")) return;

    this.setBusy(true);

    try {
      const action = (this.getModel() as ODataModel)
        .bindContext("/ShipmentLoadsCommentDelete(...)");
      action.setParameter("Key", context.getProperty("Key") as string);
      await action.invoke();

      MessageToast.show("Comentário excluído.");
      this.refreshCommentsList();
    } catch (e) {
      MessageBox.error((e as Error).message || "Erro ao excluir o comentário.");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Recarrega o cabeçalho e as coleções. Elas só respondem a `refresh()` porque estão
   * bindadas com `$$ownRequest`; como `$expand` do pai, ficariam presas ao cache do elemento.
   */
  private refreshAll(): void {
    // ⚠️ Lida ANTES do `refresh()` abaixo: o refresh invalida o cache da entidade e, no mesmo
    // tick, `getProperty("Key")` volta `undefined` — o que já mandou `LoadKey=undefined` ao
    // servidor e devolveu 404 na cara do usuário. Mesmo cuidado de `refreshDischarges()`.
    const loadKey = this.currentLoadKey();

    // O contexto do elemento é o do modelo V4 e sabe se recarregar; o tipo devolvido pela
    // view é o genérico, daí o cast.
    (this.getView().getBindingContext() as Context)?.refresh();

    [
      "loadTransactionsTable",
      "loadInvoicesTable",
      "loadMovementsTable",
      "loadRefusalReturnsTable",
      "loadRefusalSalesReturnsTable",
      "loadDivergencesTable",
      "loadDischargesTable",
      "loadTransshipmentsTable",
      "loadPlannedPurchaseTable",
      "loadPlannedSalesTable",
      "shipmentLoadCommentsTable",
      "shipmentLoadChangeLogsTable",
    ].forEach(id => {
      const binding = (this.byId(id) as Table)?.getBinding("rows") as ODataListBinding;
      binding?.refresh();
    });

    // `loadAttachmentsTable` NÃO entra na lista acima: o grid de anexos é JSONModel, e
    // `getBinding("rows").refresh()` sobre ele é no-op — não há requisição nenhuma por trás.
    // Só `refreshAttachments()` recarrega a lista de verdade.
    if (this.byId("loadAttachmentsTable")) {
      this.refreshAttachments(loadKey).catch(
        () => MessageBox.error("Erro ao atualizar a lista de anexos."));
    }

    // Mesmo motivo: desvincular romaneio (GAC-1181, Task 11) zera o papel do transbordo dele, e
    // a recusa com destino Transbordo abre uma linha nova — a situação/etapa derivadas no
    // cliente (`BaseController#refreshTransshipmentLinkage`) precisam dos dois lados frescos.
    this.refreshTransshipmentLinkage(loadKey).catch(
      () => MessageBox.error("Erro ao atualizar a situação dos transbordos."));

    // GAC-1175: vincular/desvincular muda quais Recebimentos estão na carga de Remoção.
    this.refreshRemovalPurchaseLegs(loadKey).catch(
      () => MessageBox.error("Erro ao atualizar os romaneios de compra da carga."));

    // Spec 2026-10-09: emitir a última NF-e conclui a recusa; cancelar a recusa a apaga. O painel
    // é JSONModel e só se atualiza relendo a function.
    this.refreshPendingRefusal(loadKey).catch(
      () => MessageBox.error("Erro ao carregar a recusa aguardando NF-e."));

    // GAC-1226 §9: faturar, expedir, desvincular e cancelar mudam Real, Fiscal e Saldo. Só com a cobertura ligada:
    // desligada, a tela não faz requisição nova.
    void this._coverage.refresh(loadKey);
  }

  /**
   * GAC-1226 §6: o ticket muda a apuração (Sem apuração → Provisória) e o Real; gravar, alterar ou excluir descarga
   * relê a cobertura. A chave sai ANTES do refresh do contexto, pelo mesmo motivo de `refreshDischarges()` da base.
   * Cobertura desligada: `refresh` não consulta nada.
   */
  protected override refreshDischarges(): void {
    const loadKey = this.currentLoadKey();
    super.refreshDischarges();
    void this._coverage.refresh(loadKey);
  }

  /* ------------------------------------------------------------------ */
  /* Cobertura fiscal (GAC-1226 §6, §8 e §9)                             */
  /* ------------------------------------------------------------------ */

  /**
   * Há NF antecipada viva entre os documentos de saída já carregados na grade (normal, não cancelada). Lê só o que a
   * grade trouxe: nenhuma consulta nova.
   */
  private hasLiveAdvanceInvoice(): boolean {
    const binding = (this.byId("loadInvoicesTable") as Table)?.getBinding("rows") as ODataListBinding;
    return (binding?.getAllCurrentContexts() ?? []).some(ctx => {
      const row = ctx.getObject() as { InvoiceType?: string; InvoiceStatus?: string; IsAdvanceBilling?: boolean };
      return row?.IsAdvanceBilling === true && row.InvoiceType === "Normal" && row.InvoiceStatus !== "Cancelled";
    });
  }

  /** A grade de documentos de saída mudou: guarda o que o botão "Ajuste fiscal" lê (só as linhas já carregadas). */
  onLoadInvoicesChange(ev: Event): void {
    const binding = ev.getSource<ODataListBinding>();
    const rows = binding.getAllCurrentContexts().map(ctx => ctx.getObject() as LoadInvoiceRow).filter(Boolean);
    (this.getView().getModel("adjust") as JSONModel).setProperty("/Invoices", rows);
  }

  /** Documentos de saída da carga inteiros (não a janela da grade), só com o que a escolha da NF citada precisa. */
  private async requestLoadInvoices(loadKey: string): Promise<LoadInvoiceRow[]> {
    const binding = (this.getModel() as ODataModel).bindList(
      `/ShipmentLoads(${loadKey})/Invoices`, undefined, undefined, undefined,
      { $select: "Key,InvoiceNumber,TaxDocumentNumber,InvoiceType,InvoiceStatus,SapDocEntry,SapDraftEntry,CardCode,CardName" });
    // Binding por clique: destruído depois de ler, para não ficar preso ao modelo a cada "Ajuste fiscal".
    try {
      const contexts = await binding.requestContexts(0, Infinity);
      // Cópias: o cache do binding vai embora com ele.
      return contexts.map(ctx => ({ ...(ctx.getObject() as LoadInvoiceRow) }));
    } finally {
      binding.destroy();
    }
  }

  /**
   * "Ajuste fiscal" (GAC-1226 parte A, §9): falta de NF → complemento, sobra → devolução fiscal (tipo do saldo da carga).
   * Quantidade e valor = |saldo|, rateio proposto entre as entregas da carga com saldo. Com uma só NF citável ela já vai
   * escolhida; com várias, o diálogo oferece só as da carga. A carga vai no pedido: emitir por aqui não exige a permissão
   * de ajustes, e o servidor confere que a NF é desta carga.
   */
  async onFiscalAdjustment(): Promise<void> {
    if (this._adjustInFlight) return;
    this._adjustInFlight = true;
    const loadKey = this._loadKey;

    try {
      const summary = (this.getView().getModel("coverage") as JSONModel).getProperty("/Summary") as FiscalCoverageSummary;
      const type = suggestAdjustmentType(summary?.BalanceQuantity, summary?.BalanceAmount);
      if (!type) {
        MessageBox.warning("A carga não tem saldo fiscal a ajustar.");
        return;
      }

      this.setBusy(true);
      const invoices = await this.requestLoadInvoices(loadKey);
      if (this._loadKey !== loadKey) return;

      const candidates = citableLoadInvoices(invoices, type);
      if (candidates.length === 0) {
        MessageBox.warning(type === "FiscalReturn"
          ? "Nenhuma NF desta carga foi emitida pelo Siagro no SAP: a devolução fiscal só cita NF emitida pelo Siagro."
          : "Nenhuma NF viva desta carga tem nota no SAP.");
        return;
      }

      const only = candidates.length === 1 ? candidates[0] : null;
      // Clientes diferentes entre as NFs: o diálogo pede o cliente antes da NF.
      const sameCustomer = new Set(candidates.map(c => c.CardCode)).size === 1 ? candidates[0] : null;

      await this._adjustment.open({
        type,
        cardCode: sameCustomer?.CardCode,
        cardName: sameCustomer?.CardName,
        originInvoiceKey: only?.Key,
        originText: only ? (only.TaxDocumentNumber ? `NF ${only.TaxDocumentNumber} (documento ${only.InvoiceNumber})` : only.InvoiceNumber) : "",
        lockOrigin: only !== null,
        // Várias NFs: o value help da NF oferece só as desta carga (a devolução fiscal, só as emitidas pelo Siagro).
        originFilter: only ? undefined
          : `ShipmentLoadKey eq ${loadKey} and InvoiceStatus eq 'Confirmed'${type === "FiscalReturn" ? " and SapDraftEntry ne null" : ""}`,
        shipmentLoadKey: loadKey,
        quantity: Math.abs(summary.BalanceQuantity ?? 0),
        amount: Math.abs(summary.BalanceAmount ?? 0),
        deliveries: summary.Deliveries,
        propose: true,
      });
    } catch (e) {
      MessageBox.error((e as Error).message || "Erro ao abrir o ajuste fiscal.");
    } finally {
      this.setBusy(false);
      this._adjustInFlight = false;
    }
  }

  /** A NF do vínculo abre o documento de saída (§9). */
  onOpenCoverageInvoice(ev: Link$PressEvent): void {
    const link = ev.getSource().getBindingContext("coverage")?.getObject() as FiscalCoverageLink;
    if (link?.SalesInvoiceKey) this.navTo("salesInvoicesDetail", { id: link.SalesInvoiceKey });
  }

  /** "Ajuste contábil" de uma entrega (GAC-1226 parte B): o diálogo e a releitura são da seção (FiscalCoverageSection). */
  onCoverageAccountingAdjust(ev: Button$PressEvent): void {
    const row = ev.getSource().getBindingContext("coverage")?.getObject() as FiscalCoverageDelivery;
    void this._coverage.openAccountingAdjustment(row);
  }

  private _dismissInFlight = false;

  /** "Dispensar" o aviso fiscal da carga (§8): o servidor apaga o aviso e grava a linha no log de alterações. */
  async onDismissFiscalAlert(): Promise<void> {
    if (this._dismissInFlight) return;
    this._dismissInFlight = true;

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.shipmentLoadsDismissFiscalAlert, { Key: this._loadKey });
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }
      MessageToast.show("Aviso dispensado.");
      this.refreshAll();
    } finally {
      this.setBusy(false);
      this._dismissInFlight = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Recusa aguardando NF-e (spec 2026-10-09)                            */
  /* ------------------------------------------------------------------ */

  private async refreshPendingRefusal(loadKey: string): Promise<void> {
    const model = this.getView().getModel("pendingRefusal") as JSONModel;
    const result = await sendJson("GET", ServerRoutes.shipmentLoadsPendingRefusal(loadKey));

    if (!result.ok) {
      throw new Error(result.message);
    }

    const rows = odataCollection<PendingRefusalRow>(result.data);
    const first = rows[0];
    // formatNfeStatus deixa "None" em branco (nunca emitida); aqui a coluna precisa dizer isso.
    const nfeStatusText = (status: string) => formatter.formatNfeStatus(status) || "Não emitida";

    model.setData({
      visible: rows.length > 0,
      DestinationText: first ? REFUSAL_DESTINATION_TEXT[first.Destination] ?? first.Destination : "",
      DestinationWarehouseCode: first?.DestinationWarehouseCode ?? "",
      DestinationWarehouseName: first?.DestinationWarehouseName ?? "",
      TransitLossReasonText: formatter.formatTransitLossReason(first?.TransitLossReason),
      Reason: first?.Reason ?? "",
      Rows: rows.map(r => ({
        ...r,
        // Edm.Decimal pode chegar como string: o tipo Float do grid espera número.
        Quantity: Number(r.Quantity),
        NfeText: r.TaxDocumentNumber
          ? `${nfeStatusText(r.NfeStatus)} - nº ${Number(r.TaxDocumentNumber)} série ${r.TaxDocumentSeries}`
          : nfeStatusText(r.NfeStatus),
      })),
    });
  }

  private pendingRefusalRow(ev: { getSource(): unknown }): PendingRefusalRow {
    const source = ev.getSource() as { getBindingContext(model: string): { getObject(): PendingRefusalRow } };
    return source.getBindingContext("pendingRefusal").getObject();
  }

  private async runRefusalNfeAction(url: string, row: PendingRefusalRow, extra: Record<string, unknown> = {}): Promise<void> {
    this.setBusy(true);
    try {
      await runNfeAction(url, { Key: row.SalesInvoiceKey, ...extra });
    } finally {
      this.setBusy(false);
      // A autorização da última NF-e conclui a recusa e muda saldo/situação: relê a carga inteira.
      this.refreshAll();
    }
  }

  async onIssueRefusalNfe(ev: Button$PressEvent): Promise<void> {
    const row = this.pendingRefusalRow(ev);
    const series = await openNfeIssueDialog(this.getView(), {
      title: "Emitir NF-e", message: `Emitir a NF-e de entrada da devolução ${row.InvoiceNumber} ?`, confirmText: "Emitir NF-e",
      branchCode: row.BranchCode, documentSeries: row.TaxDocumentSeries,
      documentNumber: row.TaxDocumentNumber,
    });
    if (series === null) return;
    await this.runRefusalNfeAction(ServerRoutes.salesInvoicesIssueNfe, row, { Series: series });
  }

  async onConsultRefusalNfe(ev: Button$PressEvent): Promise<void> {
    await this.runRefusalNfeAction(ServerRoutes.salesInvoicesConsultNfe, this.pendingRefusalRow(ev));
  }

  async onCompleteRefusalNfe(ev: Button$PressEvent): Promise<void> {
    await this.runRefusalNfeAction(ServerRoutes.salesInvoicesCompleteNfeConfirmation, this.pendingRefusalRow(ev));
  }

  onOpenRefusalReturn(ev: Link$PressEvent): void {
    this.navTo("salesInvoicesDetail", { id: this.pendingRefusalRow(ev).SalesInvoiceKey });
  }

  async onCancelRefusal(): Promise<void> {
    if (!(await DialogHelper.confirmDialog(
      "Cancelar a recusa ? As devoluções ainda sem NF-e autorizada serão canceladas e a carga volta à situação anterior."))) {
      return;
    }

    this.setBusy(true);
    try {
      const result = await sendJson("POST", ServerRoutes.shipmentLoadsCancelRefusal, { Key: this._loadKey });
      if (!result.ok) {
        MessageBox.error(result.message);
        return;
      }
      MessageToast.show("Recusa cancelada.");
    } finally {
      this.setBusy(false);
      this.refreshAll();
    }
  }

  private _unlinkInFlight = false;

  /** Chave da carga a que a tabela de divergências está ligada (vazio = desligada). */
  private _divergencesKey = "";

  /** Desfaz o vínculo das NFs do SAP da carga; o servidor recusa o que não puder (descarga, recusa, cancelamento). */
  async onUnlinkSapInvoices(): Promise<void> {
    if (this._unlinkInFlight) return;
    this._unlinkInFlight = true;
    try {
      const confirmed = await new Promise<boolean>(resolve => {
        MessageBox.confirm(
          "Desvincular as notas fiscais do SAP desta carga? Os documentos de saída vinculados serão cancelados.", {
            actions: ["Sim", "Não"],
            emphasizedAction: "Sim",
            onClose: (action: string) => resolve(action === "Sim"),
          });
      });
      if (!confirmed) return;

      this.setBusy(true);
      try {
        const result = await sendJson("POST", ServerRoutes.shipmentLoadsUnlinkSapInvoices, { Key: this._loadKey });
        if (!result.ok) {
          MessageBox.error(result.message);
          return;
        }
        MessageToast.show("Notas fiscais do SAP desvinculadas.");
        this.refreshAll();
      } finally {
        this.setBusy(false);
      }
    } finally {
      this._unlinkInFlight = false;
    }
  }
}
