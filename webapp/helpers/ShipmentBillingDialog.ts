import Dialog from "sap/m/Dialog";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import ManagedObject from "sap/ui/base/ManagedObject";
import Fragment from "sap/ui/core/Fragment";
import Controller from "sap/ui/core/mvc/Controller";
import View from "sap/ui/core/mvc/View";
import JSONModel from "sap/ui/model/json/JSONModel";
import Sorter from "sap/ui/model/Sorter";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import Table from "sap/ui/table/Table";
import SearchField from "sap/m/SearchField";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import SessionService from "siagrob1/services/SessionService";
import { filterBillingReleases } from "siagrob1/helpers/BillingReleaseSearch";
import { billingCardCode } from "siagrob1/helpers/ShipmentBillingPayload";
import { odataCollection, sendJson } from "siagrob1/helpers/FetchHelpers";

/** Carga a faturar — os campos que o diálogo usa. */
export type BillingLoad = {
  Key: string,
  Code: string,
  ItemCode: string,
  ItemName: string,
  BranchCode: string,
  AvailableQuantity: number,
  TruckDriverCode: string,
  TruckDriverName: string,
  TruckCode: string,
  CarrierCardCode: string,
  CarrierName: string,
}

/** Documento de saída criado pelo faturamento (resposta camelCase da action). */
export type BilledDocument = { key: string, invoiceNumber: string };

/** O que o helper precisa da tela dona (membros protegidos do controller chegam como funções). */
export type BillingDialogHost = {
  /** Dono do fragmento (handlers .saveBillingDialog/.closeBillingDialog/value helps). */
  controller: Controller,
  view: View,
  setBusy(busy: boolean): void,
  validateForm(formId: string): boolean,
  registerTableLayouts(root: ManagedObject): void,
  isTaxCalculationActive(branchCode: string): Promise<boolean>,
  /** A filial emite NF-e (em SAPB1, cria o rascunho da nota no SAP). */
  isNfeIssuanceActive(branchCode: string): Promise<boolean>,
  /**
   * Depois de faturar (também no erro): a tela atualiza o que precisa. Com sucesso, recebe a chave e o número do
   * documento criado (o detalhe da carga leva o usuário direto a ele); no erro, nada.
   */
  onBilled(created?: BilledDocument): void,
  /** Ao fechar (o /shipment-billing limpa a seleção da lista). */
  onClosed?(): void,
}

/** Dados do formulário do diálogo de faturamento (model "billing"). */
type BillingForm = {
  InvoiceDate?: string,
  BranchCode?: string,
  Volume?: string | number,
  TruckingCompanyCode?: string,
  /** Só exibição — copiado da carga junto com o código, não vai no payload. */
  TruckingCompanyName?: string,
  TruckCode?: string,
  TruckDriverCode?: string,
  /** Só exibição — nome desnormalizado da carga, não vai no payload. */
  TruckDriverName?: string,
  TaxPayerComments?: string,
  DeliveryCardCode?: string,
  /** Só exibição — preenchido pelo value help, não vai no payload. */
  DeliveryCardName?: string,
  ItemCode?: string,
  FreightTerms?: string,
  FreightCost?: number,
  /** "Nfe" ou "Other" — o Select só aparece na filial que emite NF-e pelo Siagro ou em SAPB1. */
  TaxDocumentKind?: string,
  /** Só exibição — a filial da carga emite NF-e pelo Siagro (TaxCalculationGate). */
  TaxLocked?: boolean,
  /** Só exibição — a filial da carga emite NF-e (NfeIssuanceIsActive); libera o complemento fiscal e o "Cliente da nota". */
  NfeFlow?: boolean,
  /** Cliente para o qual a nota é emitida (SAPB1 com NfeFlow); vazio = cliente do contrato. */
  InvoiceCardCode?: string,
  /** Só exibição — preenchido pelo value help, não vai no payload. */
  InvoiceCardName?: string,
  /**
   * Só exibição — integração SAP Business One: o Select de tipo de documento (NF-e ou Outros / Sem NF) também
   * aparece, como na filial que emite NF-e; a nota fiscal é informada depois em "Informar Nota Fiscal" (GAC-1226).
   */
  SapMode?: boolean,
  /** Chave da carga faturada — substitui `SalesTransactions` no payload. */
  ShipmentLoadKey?: string,
  ShipmentLoadCode?: string,
  /**
   * Limite da quantidade a faturar: o saldo da carga na abertura; na NF antecipada, o planejado restante da liberação
   * escolhida (zero até escolher).
   */
  AvailableQuantity?: number,
  /** NF antecipada (GAC-1226 §7.1): carga sem romaneio faturada pelo planejado de uma liberação dos Contratos Planejados. */
  Advance?: boolean,
  /** Só exibição — complemento fiscal do contrato da liberação escolhida (só com NfeFlow); null se o contrato não tem. */
  FiscalComplement?: FiscalComplement,
  /** Só exibição — contrato da liberação escolhida; vazio = nenhuma liberação escolhida. */
  FiscalContractKey?: string,
  FiscalContractCode?: string,
  /** Só exibição — consulta do complemento em andamento. */
  FiscalLoading?: boolean,
  /** Só exibição — a consulta do complemento falhou (não é recusa do contrato). */
  FiscalError?: boolean,
}

/** Complemento fiscal do contrato de venda (DTO PascalCase da function SalesContractsGetFiscalComplement). */
type FiscalComplement = {
  UsageCode?: string,
  UsageName?: string,
  PaymentConditionName?: string,
  AdditionalInfo?: string,
  CustomerOrderNumber?: string,
  CustomerOrderItem?: string,
  IsComplete?: boolean,
}

/** Liberação de entrega de venda selecionada, usada na montagem do documento de saída. */
export type BilledRelease = {
  SalesShipmentReleaseKey?: string,
  SalesContractKey?: string,
  SalesContractCode?: string,
  Complement?: string,
  CardCode?: string,
  CardName?: string,
  DeliveryLocationCode?: string,
  DeliveryLocationName?: string,
  Price?: string | number,
  UnitOfMeasureCode?: string,
  AvailableQuantity?: string | number,
  /** Só exibição — preço em KG convertido pra UoM comercial do item, quando configurada. */
  CommercialPrice?: string | number,
  /** Só exibição — acompanha CommercialPrice. */
  CommercialUnitOfMeasureCode?: string,
}

/**
 * Liberações de venda disponíveis do item (function OData, resposta é array cru sem envelope). Compartilhada com o
 * diálogo de vínculo da NF do SAP, que oferece as mesmas liberações do faturamento.
 */
export async function requestAvailableSalesReleases(model: ODataModel, itemCode: string): Promise<BilledRelease[]> {
  const func = model.bindContext("/SalesShipmentReleasesGetAvailable(...)");
  func.setParameter("ItemCode", itemCode);
  await func.invoke();
  const data = func.getBoundContext().getObject() as unknown;
  return Array.isArray(data) ? data as BilledRelease[] : [];
}

/**
 * Diálogo de faturamento de uma carga, compartilhado entre o Faturamento da Expedição e o
 * detalhe da carga. Os modelos do fragmento têm nomes próprios (billing, billingReleases,
 * billingBranches) para não colidir com o "viewModel" das telas que o hospedam.
 */
export default class ShipmentBillingDialog {

  private _billingDialog: Dialog;
  private _busyDialog: Dialog;
  /** Trava de reentrância do faturamento — ver `save`. */
  private _billingInFlight = false;
  /** Descarta resposta atrasada do complemento fiscal quando a seleção já mudou. */
  private _fiscalRequestId = 0;
  /** Todas as liberações disponíveis da carga aberta; o model "billingReleases" mostra só as que passam na busca. */
  private _allReleases: BilledRelease[] = [];

  constructor(private readonly host: BillingDialogHost) {
    // Liberações de venda disponíveis do dialog de faturamento: resultado da function
    // OData vai para um JSONModel (a resposta é array cru, sem envelope — mesmo padrão
    // de SelectShipmentRelease; bindar a table direto na function quebra o modelo V4).
    host.view.setModel(new JSONModel([]), "billingReleases");

    // Filiais do Select do diálogo num JSONModel estático, e não bindadas direto em /Branchs:
    // o selectedKey vem do "billing" (JSONModel setado antes de abrir), e com o binding OData
    // os itens só chegavam DEPOIS do primeiro render — o sap.m.Select reconciliava a seleção
    // internamente (getSelectedItem() correto) sem repintar, e o campo ficava visualmente vazio.
    // Mesmo padrão de shipmentLoads/FormController.loadBranches.
    host.view.setModel(new JSONModel([]), "billingBranches");

    host.view.setModel(new JSONModel({}), "billing");
  }

  /**
   * @param options.advance NF antecipada (GAC-1226 §7.1): a carga Planejada ou Faturada antecipada, com a emissão
   * antecipada ligada. As liberações vêm de ShipmentLoadsGetAdvanceReleases (só as dos Contratos Planejados, com o
   * restante de cada uma) e a quantidade sugerida é o restante da liberação escolhida. O payload é o mesmo: quem decide
   * que a emissão é antecipada é o servidor, pela situação da carga e pela liberação.
   */
  async open(load: BillingLoad, options: { advance?: boolean } = {}): Promise<void> {
    const advance = options.advance === true;
    await this.loadBranches();
    await this.ensureDialog();

    // UMA carga: a aglutinação já foi decidida na Montagem, e por isso as duas checagens de
    // consistência (placa e produto) saíram daqui — a carga é homogênea por construção.
    // Na NF antecipada a carga não tem saldo físico (nada expedido): o limite é o planejado da liberação.
    if (!advance && !(load.AvailableQuantity > 0)) {
      MessageBox.warning("Carga sem saldo a faturar.");
      return;
    }

    const contractsTable = this.host.view.byId("shipmentBillingSalesContractsTable") as Table;
    const billingModel = this.host.view.getModel("billing") as JSONModel;

    // O tipo de documento padrão é NF-e nos dois modos; SAPB1 só ganha o Select de tipo.
    const sapMode = SessionService.isSapMode();

    billingModel.setData({
      // Emissão sugerida = hoje (a NF-e recusa outra data). ISO completo: o campo é DateTimeOffset,
      // mesmo padrão de salesInvoices/Add.
      InvoiceDate: new Date().toISOString(),
      ItemCode: load.ItemCode,
      ItemName: load.ItemName,
      // Sugere o saldo inteiro; o usuário reduz para faturar em partes. Na NF antecipada, o restante da liberação,
      // preenchido ao escolhê-la.
      Volume: advance ? "" : load.AvailableQuantity,
      AvailableQuantity: advance ? 0 : load.AvailableQuantity,
      Advance: advance,
      ShipmentLoadKey: load.Key,
      ShipmentLoadCode: load.Code,
      TruckDriverCode: load.TruckDriverCode,
      TruckDriverName: load.TruckDriverName,
      TruckCode: load.TruckCode,
      // Transportadora vem da carga e o campo é somente leitura no diálogo: faturar com
      // transportadora diferente da da carga é recusado pelo backend.
      TruckingCompanyCode: load.CarrierCardCode,
      TruckingCompanyName: load.CarrierName,
      FreightTerms: "",
      BranchCode: load.BranchCode,
      TaxDocumentKind: "Nfe",
      TaxLocked: false,
      NfeFlow: false,
      InvoiceCardCode: "",
      InvoiceCardName: "",
      SapMode: sapMode,
      FiscalComplement: null,
      FiscalContractKey: "",
      FiscalContractCode: "",
      FiscalLoading: false,
      FiscalError: false,
    });
    this._fiscalRequestId++;

    const [taxLocked, nfeFlow] = await Promise.all([
      this.host.isTaxCalculationActive(load.BranchCode),
      this.host.isNfeIssuanceActive(load.BranchCode),
    ]);
    billingModel.setProperty("/TaxLocked", taxLocked);
    billingModel.setProperty("/NfeFlow", nfeFlow);

    contractsTable.clearSelection();
    // Cada abertura começa sem busca: o texto da carga anterior esconderia liberações desta.
    (this.host.view.byId("billingReleaseSearch") as SearchField)?.setValue("");
    if (advance) {
      if (!await this.loadAdvanceReleases(load.Key)) {
        return;
      }
      if (this._allReleases.length === 0) {
        MessageBox.warning(
          `Nenhuma liberação dos Contratos Planejados da carga ${load.Code} tem quantidade a faturar. `
          + "Inclua o contrato de venda planejado com a quantidade antes de emitir a NF.");
        return;
      }
    } else {
      await this.loadAvailableReleases(load.ItemCode ?? "");
    }

    this._billingDialog?.open();
  }

  async save(): Promise<void> {
    // Trava de reentrância: precisa ser avaliada e setada ANTES do primeiro await, senão
    // um duplo clique em "Confirmar" enfileira dois MessageBox.confirm e dispara dois
    // faturamentos do mesmo carregamento (documento de saída duplicado, saldo do contrato
    // descontado duas vezes). O backend também recusa, mas aqui o usuário nem chega lá.
    if (this._billingInFlight) {
      return;
    }
    this._billingInFlight = true;

    try {
      if (!this.host.validateForm("shipmentBillingSalesContractsForm")) {
        MessageBox.warning("Por favor, preencha corretamente todos os campos obrigatórios.");
        return;
      }

      const billingModel = this.host.view.getModel("billing") as JSONModel;
      const volume = Number(billingModel.getProperty("/Volume"));
      const available = Number(billingModel.getProperty("/AvailableQuantity"));

      // Validação local do saldo FÍSICO da carga. O backend recusa igual — isto só evita a
      // ida ao servidor e dá a mensagem no idioma da tela.
      if (!(volume > 0)) {
        MessageBox.warning("Informe uma quantidade a faturar maior que zero.");
        return;
      }

      if (volume > available) {
        const limit = available.toLocaleString("pt-BR", { minimumFractionDigits: 3 });
        MessageBox.warning(billingModel.getProperty("/Advance") === true
          ? `Quantidade a faturar maior que o planejado disponível da liberação (${limit}).`
          : `Quantidade a faturar maior que o saldo da carga (${limit}).`);
        return;
      }


      const contractsTable = this.host.view.byId("shipmentBillingSalesContractsTable") as Table;
      const selectedContract = contractsTable.getSelectedIndices();
      if (selectedContract.length < 1) {
        MessageBox.error("Liberação de entrega não selecionada.");
        throw new Error("Liberação de entrega não selecionada.");
      }

      // Contexto do JSONModel "billingReleases" (não OData) — getObject() devolve o DTO da function.
      const contractCtx = contractsTable.getContextByIndex(selectedContract[0]);

      if (contractCtx) {
        const model = this.host.view.getModel() as ODataModel;
        const release = contractCtx.getObject() as BilledRelease;
        const billing = billingModel.getData() as BillingForm;

        const confirm = await DialogHelper.confirmDialog("Confirma emissão do(s) Documento(s) de Saída ?");
        if (confirm) {

          const salesInvoice = {
            InvoiceDate: billing?.InvoiceDate,
            BranchCode: billing?.BranchCode,
            // "Cliente da nota": só vale em SAPB1 com NF-e; em "Outros / Sem NF" a nota sai para o cliente da liberação.
            CardCode: billingCardCode({
              SapMode: billing?.SapMode,
              NfeFlow: billing?.NfeFlow === true && (billing?.TaxDocumentKind ?? "Nfe") === "Nfe",
              InvoiceCardCode: billing?.InvoiceCardCode,
            }, release?.CardCode),
            GrossWeight: +billing?.Volume,
            NetWeight: +billing?.Volume,
            TruckingCompanyCode: billing?.TruckingCompanyCode,
            TruckCode: billing?.TruckCode,
            TaxPayerComments: billing?.TaxPayerComments,
            DeliveryCardCode: billing?.DeliveryCardCode,
            Items: [
              {
                ItemCode: billing?.ItemCode,
                Quantity: +billing?.Volume,
                UnitPrice: +release?.Price,
                UnitOfMeasureCode: release?.UnitOfMeasureCode,
                SalesContractKey: release?.SalesContractKey,
                SalesShipmentReleaseKey: release?.SalesShipmentReleaseKey,
                // Frete, seguro, desconto e outras despesas da linha (spec 2026-10-05 §10): o faturamento não os informa.
                FreightValue: 0,
                InsuranceValue: 0,
                DiscountValue: 0,
                OtherExpensesValue: 0
              }
            ],
            // A nota aponta a CARGA e não escreve romaneio: com N notas por carga,
            // SalesInvoiceKey no romaneio não teria dono único.
            ShipmentLoadKey: billing?.ShipmentLoadKey,
            TaxDocumentKind: billing?.TaxDocumentKind ?? "Nfe",
            FreightTerms: billing?.FreightTerms,
            FreightCostStandard: billing?.FreightCost
          };

          this.close();

          await this.createBusyDialog();
          this._busyDialog?.open();

          const action = model.bindContext("/ShipmentBillingCreateSalesInvoice(...)");
          action.setParameter("SalesInvoice", salesInvoice)
          // Sem strictNullChecks no projeto: nulo = faturamento falhou ou servidor sem a chave.
          let created: BilledDocument = null;
          try {
            await action.invoke();
            created = action.getBoundContext()?.getObject() as BilledDocument;
            MessageToast.show(created?.invoiceNumber
              ? `Documento de saída ${created.invoiceNumber} criado com sucesso.`
              : "Documento(s) de saída criado(s) com sucesso.");
          } catch {
            // A mensagem técnica do backend já é exibida pelo handler global de mensagens
            // OData (Component.onMessageBindingChange).
          } finally {
            this._busyDialog?.close();
            // Refresh também no erro: se o romaneio já ficou vinculado, ele não pode
            // continuar sendo oferecido na lista para uma nova tentativa.
            this.host.onBilled(created?.key ? created : undefined);
          }
        }
      }
    } finally {
      this._billingInFlight = false;
    }
  }

  /**
   * Seleção da tabela de liberações mudou: com a filial emitindo NF-e (NfeFlow), busca o complemento
   * fiscal do contrato da liberação. Sem NfeFlow nada é buscado nem exibido.
   */
  async onReleaseSelect(): Promise<void> {
    const billingModel = this.host.view.getModel("billing") as JSONModel;
    const requestId = ++this._fiscalRequestId;

    billingModel.setProperty("/FiscalComplement", null);
    billingModel.setProperty("/FiscalContractKey", "");
    billingModel.setProperty("/FiscalContractCode", "");
    billingModel.setProperty("/FiscalLoading", false);
    billingModel.setProperty("/FiscalError", false);

    // "Cliente da nota" começa no cliente da liberação escolhida e continua editável.
    const selectedIndex = (this.host.view.byId("shipmentBillingSalesContractsTable") as Table).getSelectedIndex();
    const selectedRelease = selectedIndex >= 0
      ? (this.host.view.byId("shipmentBillingSalesContractsTable") as Table).getContextByIndex(selectedIndex)?.getObject() as BilledRelease
      : undefined;
    billingModel.setProperty("/InvoiceCardCode", selectedRelease?.CardCode ?? "");
    billingModel.setProperty("/InvoiceCardName", selectedRelease?.CardName ?? "");

    // NF antecipada: o limite e a sugestão são o restante da liberação escolhida (planejado − já faturado por ela).
    if (billingModel.getProperty("/Advance") === true) {
      const remaining = Number(selectedRelease?.AvailableQuantity ?? 0);
      billingModel.setProperty("/AvailableQuantity", remaining);
      billingModel.setProperty("/Volume", selectedRelease ? remaining : "");
    }

    if (billingModel.getProperty("/NfeFlow") !== true) {
      return;
    }

    const contractsTable = this.host.view.byId("shipmentBillingSalesContractsTable") as Table;
    const index = contractsTable.getSelectedIndex();
    const release = index >= 0
      ? contractsTable.getContextByIndex(index)?.getObject() as BilledRelease
      : undefined;
    if (!release?.SalesContractKey) {
      return;
    }

    billingModel.setProperty("/FiscalContractKey", release.SalesContractKey);
    billingModel.setProperty("/FiscalContractCode", release.SalesContractCode ?? "");
    billingModel.setProperty("/FiscalLoading", true);

    let data: FiscalComplement = null;
    let failed = false;
    try {
      const func = (this.host.view.getModel() as ODataModel).bindContext(ServerRoutes.salesContractsGetFiscalComplement);
      func.setParameter("Key", release.SalesContractKey);
      await func.invoke();
      data = (func.getBoundContext().getObject() as FiscalComplement) ?? null;
    } catch {
      // O handler global do OData mostra o erro; aqui só sinalizamos que a consulta falhou.
      failed = true;
    }

    // Resposta atrasada de outra seleção (ou de outra abertura do diálogo) não sobrescreve a atual.
    if (requestId !== this._fiscalRequestId) {
      return;
    }
    billingModel.setProperty("/FiscalComplement", data);
    billingModel.setProperty("/FiscalError", failed);
    billingModel.setProperty("/FiscalLoading", false);
  }

  /**
   * Busca digitada acima da tabela de liberações (GAC-1217): filtra as linhas no cliente.
   * A seleção da sap.ui.table é por ÍNDICE — sem o cuidado abaixo, filtrar deixaria marcada
   * outra liberação, na mesma posição, e o faturamento sairia no contrato errado.
   */
  onReleaseSearch(query: string): void {
    const contractsTable = this.host.view.byId("shipmentBillingSalesContractsTable") as Table;
    const releasesModel = this.host.view.getModel("billingReleases") as JSONModel;

    const selectedIndex = contractsTable.getSelectedIndex();
    const selected = selectedIndex >= 0
      ? contractsTable.getContextByIndex(selectedIndex)?.getObject() as BilledRelease
      : undefined;

    const filtered = filterBillingReleases(this._allReleases, query);
    const newIndex = selected ? filtered.indexOf(selected) : -1;

    // Mesma liberação na mesma posição: nada a refazer (evita reconsultar o complemento fiscal).
    if (newIndex !== selectedIndex) {
      contractsTable.clearSelection();
    }
    releasesModel.setData(filtered);
    contractsTable.setFirstVisibleRow(0);
    if (newIndex >= 0 && newIndex !== selectedIndex) {
      contractsTable.setSelectedIndex(newIndex);
    }
  }

  close(): void {
    this._fiscalRequestId++;
    const contractsTable = this.host.view.byId("shipmentBillingSalesContractsTable") as Table;
    contractsTable.clearSelection();

    this._billingDialog.close();
    this.host.onClosed?.();
  }

  private async ensureDialog(): Promise<void> {
    const view = this.host.view;
    this._billingDialog = view.byId("billingDialog") as Dialog;

    if (!this._billingDialog) {
      this.host.setBusy(true);
      this._billingDialog = await Fragment.load({
        id: view.getId(),
        name: "siagrob1.view.shipmentBilling.fragments.Billing",
        controller: this.host.controller
      }) as unknown as Dialog;
      view.addDependent(this._billingDialog);

      // O diálogo renderiza por conta própria e não passa pelo `onBeforeRendering` da view.
      this.host.registerTableLayouts(this._billingDialog);
    }
    this.host.setBusy(false);
  }

  /**
   * Carrega as filiais uma única vez, ANTES de o diálogo renderizar — é isso que garante que o
   * Select já nasça com os itens e o selectedKey casados.
   */
  private async loadBranches(): Promise<void> {
    const branchesModel = this.host.view.getModel("billingBranches") as JSONModel;
    if ((branchesModel.getData() as unknown[]).length > 0) return;

    const contexts = await (this.host.view.getModel() as ODataModel)
      .bindList("/Branchs", undefined, [new Sorter("Code")])
      .requestContexts(0, 100);

    branchesModel.setData(
      contexts.map(ctx => ctx.getObject() as { Code: string, ShortName: string }));
  }

  private async loadAvailableReleases(itemCode: string): Promise<void> {
    const model = this.host.view.getModel() as ODataModel;

    this.host.setBusy(true);
    try {
      const releasesModel = this.host.view.getModel("billingReleases") as JSONModel;
      this._allReleases = await requestAvailableSalesReleases(model, itemCode);
      releasesModel.setData(this._allReleases);
    } finally {
      this.host.setBusy(false);
    }
  }

  /**
   * Liberações da NF antecipada (fetch, fora do $batch: a recusa do servidor vem na mensagem dele). Falso quando a
   * leitura falhou — o erro já foi mostrado.
   */
  private async loadAdvanceReleases(loadKey: string): Promise<boolean> {
    this.host.setBusy(true);
    try {
      const result = await sendJson("GET", ServerRoutes.shipmentLoadsGetAdvanceReleases(loadKey));
      if (!result.ok) {
        MessageBox.error(result.message);
        return false;
      }
      this._allReleases = odataCollection<BilledRelease>(result.data)
        // Edm.Decimal pode chegar como texto: o Float do grid e a comparação do limite esperam número.
        .map(r => ({ ...r, AvailableQuantity: Number(r.AvailableQuantity ?? 0) }));
      (this.host.view.getModel("billingReleases") as JSONModel).setData(this._allReleases);
      return true;
    } finally {
      this.host.setBusy(false);
    }
  }

  private async createBusyDialog(): Promise<void> {
    if (!this._busyDialog) {
      this._busyDialog = await Fragment.load({
        name: "siagrob1.view.shipmentBilling.fragments.BusyDialog",
        controller: this.host.controller,
      }) as unknown as Dialog;
      this.host.view.addDependent(this._busyDialog);
    }
  }
}
