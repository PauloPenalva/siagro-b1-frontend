import { ACTIVE_TRACTION_TRUCKS_FILTER, ACTIVE_TRAILERS_FILTER } from "siagrob1/helpers/TransportHelpers";
import BaseController from "../BaseController";
import Input, { Input$ValueHelpRequestEvent } from "sap/m/Input";
import Context from "sap/ui/model/odata/v4/Context";

import MessageBox from "sap/m/MessageBox";
import JSONModel from "sap/ui/model/json/JSONModel";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import { sendJson, odataCollection } from "siagrob1/helpers/FetchHelpers";
import formatter from "siagrob1/model/formatter";
import RequestModel from "siagrob1/model/RequestModel";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import { unlockedUnitsOfMeasureFilter } from "siagrob1/helpers/FilterHelpers";
import { BusinessPartner } from "siagrob1/types/BusinessPartner";
import Dialog from "sap/m/Dialog";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import { DocNumberInfo } from "siagrob1/types/DocNumberInfo";
import { Column as ExportColumn } from "sap/ui/export/library";
import { Select$ChangeEvent } from "sap/m/Select";
import CustomData from "sap/ui/core/CustomData";
import { lineProductDefaults } from "siagrob1/helpers/InvoiceLineProductDefaults";
import { isQueryField } from "siagrob1/helpers/ActiveRecordsValueHelp";

/**
 * @namespace siagrob1.controller
 */
export default abstract class CommonController extends BaseController {

  /**
   * `$filter` cru dos lotes que ainda recebem movimento: lote encerrado some dos value helps de
   * lançamento. Texto e não `sap.ui.model.Filter` porque o UI5 não formata enum.
   */
  protected static readonly OPEN_STORAGE_ADDRESSES_FILTER = "Status eq 'Open'";

  api = { ...ServerRoutes }

  formatter = { ...formatter };

  reportDialog: Dialog;

  /** Estado inicial do modelo `filter`, reaplicado por `clearFilters`. */
  private filterDefaults: object = {};

  /**
   * `defaults` é o estado inicial do filtro — necessário nos de múltipla seleção, cujo
   * `selectedKeys` precisa de um array para gravar. É copiado a cada criação para que limpar os
   * filtros não reaproveite o array que o MultiComboBox já preencheu.
   */
  createFilterModel(defaults: object = this.filterDefaults) {
    this.filterDefaults = defaults;
    const filterModel = new JSONModel(JSON.parse(JSON.stringify(defaults)) as object);
    this.getView().setModel(filterModel, "filter");
  }

  clearFilters() {
    this.createFilterModel();
  } 

  /**
   * Cria um binding usado só pelo export para Excel.
   *
   * O `sap.ui.export` lê direto do binding que recebe, então exportar numa ordem
   * diferente da que está na tela exige um binding próprio — reordenar o da tabela
   * mudaria o que o usuário está vendo. `orderby` entra como sorter estático
   * (vai em toda requisição) e `filter` é o mesmo `$filter` da filterbar.
   *
   * `$select`/`$expand` são derivados das colunas do export porque este binding não
   * tem nenhum controle ligado a ele: sem isso o `autoExpandSelect` não teria de
   * onde deduzir a navegação e as colunas como `Branch/ShortName` sairiam vazias.
   *
   * O `await` no fim não é opcional: o `sap.ui.export` chama `getDownloadUrl()` de
   * forma síncrona e essa variante estoura `Error: Result pending` enquanto a URL
   * não estiver resolvida. O binding da tabela já está carregado quando o usuário
   * clica; este nasce no clique e precisa ser aquecido antes.
   */
  protected async createExportBinding(path: string, columns: ExportColumn[], orderby: string, filter?: string) {
    const oModel = this.getModel() as ODataModel;
    const aSelect = new Set<string>(["Key"]);
    const mExpand = new Map<string, Set<string>>();

    columns.forEach((oColumn) => {
      const sProperty = oColumn.property as string;
      const iSlash = sProperty.indexOf("/");

      if (iSlash < 0) {
        aSelect.add(sProperty);
        return;
      }

      const sNavigation = sProperty.slice(0, iSlash);
      const sRest = sProperty.slice(iSlash + 1);

      if (!mExpand.has(sNavigation)) {
        mExpand.set(sNavigation, new Set<string>());
      }

      mExpand.get(sNavigation).add(sRest);
    });

    const mParameters: Record<string, string | boolean> = {
      $orderby: orderby,
      $select: [...aSelect].join(","),
      // O binding da tabela pede a contagem por conta própria (a barra de rolagem
      // precisa dela); este não. Sem ela o `sap.ui.export` abre um diálogo de
      // advertência perguntando se deve exportar "número desconhecido de linhas".
      $count: true,
    };

    if (mExpand.size > 0) {
      mParameters.$expand = [...mExpand]
        .map(([sNavigation, aProperties]) => `${sNavigation}($select=${[...aProperties].join(",")})`)
        .join(",");
    }

    if (filter) {
      mParameters.$filter = filter;
    }

    const oBinding = oModel.bindList(path, undefined, undefined, undefined, mParameters);

    // Uma leitura mínima antes de entregar o binding, por dois motivos: ela resolve
    // a URL de download (o `sap.ui.export` a lê de forma síncrona e estoura
    // `Error: Result pending` num binding que nunca buscou nada) e materializa o
    // `$count` — que só fica conhecido depois da primeira requisição, não por ter
    // sido pedido no parâmetro.
    await oBinding.requestContexts(0, 1);
    await oBinding.requestDownloadUrl();

    return oBinding;
  }

  bindElement(path: string, parameters:object = undefined) {
    this.getView().bindElement({
      path,
      parameters,
      events: {
        dataRequested: () => this.setBusy(true), 
        dataReceived: () => this.setBusy(false),
      }
    })
  }

  async getDocNumberInfoByTransaction(transaction: string): Promise<DocNumberInfo[]>{
    const oModel = this.getModel() as ODataModel;
    const func = oModel.bindContext("/DocNumberGetInfoByTransaction(...)");
    func.setParameter("Transaction", transaction);

    await func.invoke();
    const resultContext = func.getBoundContext();
    
    return resultContext.getObject() as DocNumberInfo[];
  }

  /**
   * Handler padrão do Select de série de numeração (`/DocNumbers`) nos formulários de criação.
   *
   * Série Manual: `ui>/docNumberManual` vira `true` e o Input do número passa a ser editável e
   * obrigatório. Ao voltar para uma série Automática, o código digitado é descartado — o backend
   * gera o número. O nome da propriedade do código vem do `customData` `codeProperty` do Select
   * (ex.: "Code", "CardCode").
   */
  public onDocNumberSeriesChange(event: Select$ChangeEvent): void {
    const item = event.getParameter("selectedItem");
    const isManual = (item?.getBindingContext() as Context | undefined)?.getProperty("IsManual") === true;
    const uiModel = this.getModel("ui") as JSONModel;
    const wasManual = uiModel.getProperty("/docNumberManual") === true;

    uiModel.setProperty("/docNumberManual", isManual);

    if (isManual || !wasManual) {
      return;
    }

    const select = event.getSource();
    const codeProperty = (select.getCustomData().find(
      (data: CustomData) => data.getKey() === "codeProperty"
    ))?.getValue() as string;
    const viewContext = this.getView().getBindingContext() as Context | undefined;

    if (codeProperty && viewContext) {
      void viewContext.setProperty(codeProperty, "");
    }
  }

  /**
   * Guarda do número manual: com a série Manual escolhida (`ui>/docNumberManual`), o campo do código
   * (`codeProperty` do Select de série) não pode ficar em branco. Avisa o usuário e retorna `true`
   * para o chamador abortar o salvamento.
   */
  protected isManualNumberMissing(codeProperty: string): boolean {
    const uiModel = this.getModel("ui") as JSONModel;
    if (uiModel.getProperty("/docNumberManual") !== true) {
      return false;
    }

    const viewContext = this.getView().getBindingContext() as Context | undefined;
    const value = viewContext?.getProperty(codeProperty) as string;
    if (value && value.trim() !== "") {
      return false;
    }

    MessageBox.warning("Informe o número para a série Manual.");
    return true;
  }

  /** Volta ao modo automático; chamar no `onRouteMatched` das telas Add/Edit que usam o Select de série. */
  protected resetDocNumberMode(): void {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/docNumberManual", false);
    uiModel.setProperty("/docNumberSeriesEditable", false);
  }

  /**
   * Entrada nas telas de criação (Add): volta ao modo automático e libera a troca de série.
   * Só na criação a série pode ser escolhida; o número de um registro existente é imutável.
   */
  protected startDocNumberCreate(): void {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/docNumberManual", false);
    uiModel.setProperty("/docNumberSeriesEditable", true);
  }

  async getResource<T>(resourceUrl: string) {
    if (!resourceUrl) {
      throw new Error("resource url is required.")
    }

    try{
      const requestModel = new RequestModel();
      return await requestModel
        .get(resourceUrl) as T    
    } catch(error) {
      const err = error as JQueryXHR;
      if (err.responseText) {
        MessageBox.error(err.responseText);
      } else {
        MessageBox.error(`${resourceUrl}\n${err.status} - ${err.statusText}`)
      }
    }
  }

  async onOpenReportReportViewerDialog() {
    this.reportDialog ??= await DialogHelper.createDialog(this, "siagrob1.view.reports.fragments.ReportViewer");
    this.reportDialog?.open();
  }

  onCloseReportViewerDialog() {
    this.reportDialog?.close();
  }

  /**
   * Diálogo de "Tributos e dimensões do item" (Entrada e Saída), criado a CADA abertura e destruído ao fechar.
   *
   * Não pode ser reaproveitado: o contexto explícito é uma linha da grade de itens, e ela morre
   * quando a view troca de documento. Com o contexto próprio destruído, o diálogo (dependente da
   * view) volta a herdar o contexto do documento, e cada campo relativo vira uma late property do
   * documento — `GET PurchaseInvoices(<id>)/ItemCode` → 404 "Communication error" ao abrir outro
   * documento. Destruir no `afterClose` tira o diálogo da view junto com o contexto morto.
   */
  protected async createItemFiscalDialog(name: string, itemContext: Context): Promise<Dialog> {
    const dialog = await DialogHelper.createDialog(this, name, itemContext);
    dialog.attachEventOnce("afterClose", () => dialog.destroy());
    return dialog;
  }

  /**
   * Abre um value help e aplica a propriedade escolhida ao Input de origem.
   *
   * Cancelar resolve com `undefined`, e nesse caso o valor atual é preservado.
   *
   * Quando o Input declara `<core:CustomData key="descriptionProperty" .../>`, a
   * descrição correspondente também é gravada na entidade - assim o campo de nome
   * ao lado acompanha a troca sem precisar de um formatter que vai ao servidor.
   *
   * `elementPath` liga o diálogo a um pai antes de abrir, para as listas que são
   * relativas a ele (ver `DialogHelper.openTableSelectDialog`).
   *
   * `staticFilter` é um `$filter` cru, para o que `sap.ui.model.Filter` não sabe
   * formatar (enum).
   */
  protected async applyValueHelp(
    ev: Input$ValueHelpRequestEvent,
    name: string,
    filters: string[],
    property: string,
    defaultFilters: Filter[] = [],
    elementPath?: string,
    staticFilter?: string,
    onSelected?: (oInput: Input) => void
  ) {
    const oInput = ev.getSource();

    // GAC-1196: num documento só entram cadastros ativos no SAP; num campo de filtro (lista,
    // relatório) o inativo continua disponível para consultar o histórico.
    const oContext = await DialogHelper.openTableSelectDialog(
      this, name, filters, defaultFilters, elementPath, staticFilter, this.isQueryInput(oInput));

    if (!oContext) {
      return;
    }

    // Roda antes de gravar o código: quem limpa campos mutuamente exclusivos precisa fazê-lo antes,
    // senão um update group que envia PATCH na hora manda os dois juntos e o servidor recusa.
    onSelected?.(oInput);
    oInput.setValue(oContext.getProperty(property) as string);

    await this.applyValueHelpDescription(oInput, oContext);
  }

  /** O Input é um campo de consulta (filtro de lista ou parâmetro de relatório)? */
  private isQueryInput(oInput: Input): boolean {
    const ancestorTypes: string[] = [];

    for (let oParent = oInput.getParent(); oParent; oParent = oParent.getParent()) {
      ancestorTypes.push(oParent.getMetadata().getName());
    }

    return isQueryField(this.getView().getViewName(), ancestorTypes);
  }

  /**
   * Copia a descrição do registro selecionado para a entidade bound.
   *
   * A gravação usa `null` como group ID: a descrição é desnormalizada
   * (`CardName`) ou vem de uma propriedade de navegação (`QualityAttrib/Name`),
   * e em ambos os casos quem manda é o servidor - `null` impede que ela entre
   * no PATCH e mantém a tela coerente até a próxima leitura.
   *
   * O caminho declarado é relativo à linha. Por padrão a origem no diálogo é o
   * **último segmento** do caminho: `CardName` lê `CardName` e `QualityAttrib/Name`
   * lê `Name`.
   *
   * Quando o nome da coluna de destino difere do nome no registro escolhido,
   * declare a origem depois de `:` — `destino:origem`. É o caso das colunas que
   * renomeiam o campo: `AgentName:Name` grava em `AgentName` lendo `Name` do
   * `Agent`, e `DeliveryLocationName:Name` faz o mesmo a partir do `Warehouse`.
   * Sem isso a leitura devolve `undefined` e o campo fica em branco em registro
   * novo (não há valor do servidor para mascarar o erro).
   *
   * Aceita mais de um caminho separado por vírgula (`Tax/Name,Tax/Rate`), para
   * quando a mesma escolha alimenta várias colunas da tela.
   *
   * Telas montadas sobre JSON model (o Input do código binda algo como
   * `viewModel>/StorageTransaction/WarehouseCode`) não têm contexto OData; nesse
   * caso a gravação vai para o **irmão** do caminho do código no mesmo model —
   * a mesma ideia do caso OData, onde o caminho é relativo à linha.
   */
  private async applyValueHelpDescription(oInput: Input, oSelected: Context) {
    const sDescriptionPaths = oInput.data("descriptionProperty") as string;

    if (!sDescriptionPaths) {
      return;
    }

    // O destino é decidido pelo model do binding de `value`, não pelo contexto herdado: um
    // diálogo com addDependent herda o element binding OData da página, mesmo quando o Input
    // está ligado a um JSON model (ex.: `billing>/DeliveryCardCode`).
    const oValueBinding = oInput.getBinding("value");

    if (oValueBinding?.getModel()?.isA("sap.ui.model.json.JSONModel")) {
      this.applyValueHelpDescriptionToJsonModel(oInput, oSelected, sDescriptionPaths);
      return;
    }

    const oTarget = oValueBinding?.getContext() ?? oInput.getBindingContext();

    if (!oTarget?.isA("sap.ui.model.odata.v4.Context")) {
      this.applyValueHelpDescriptionToJsonModel(oInput, oSelected, sDescriptionPaths);
      return;
    }

    await Promise.all(
      sDescriptionPaths
        .split(",")
        .map((sEntry) => sEntry.trim())
        .filter(Boolean)
        .map((sEntry) => {
          const [sPath, sSource] = sEntry.split(":").map((s) => s.trim());
          const sSourceProperty = sSource || sPath.split("/").pop();

          return (oTarget as Context).setProperty(
            sPath,
            oSelected.getProperty(sSourceProperty),
            null
          );
        })
    );
  }

  /**
   * Variante para telas em JSON model, onde não há contexto OData.
   *
   * O caminho do Input do código é absoluto (`/StorageTransaction/WarehouseCode`);
   * a descrição é gravada no irmão dele (`/StorageTransaction/WarehouseName`).
   */
  private applyValueHelpDescriptionToJsonModel(
    oInput: Input,
    oSelected: Context,
    sDescriptionPaths: string
  ) {
    const oValueBinding = oInput.getBinding("value");
    const oModel = oValueBinding?.getModel() as JSONModel;

    if (!oModel?.isA("sap.ui.model.json.JSONModel")) {
      return;
    }

    const sCodePath = oValueBinding.getPath();
    const sParentPath = sCodePath.slice(0, sCodePath.lastIndexOf("/"));

    sDescriptionPaths
      .split(",")
      .map((sEntry) => sEntry.trim())
      .filter(Boolean)
      .forEach((sEntry) => {
        const [sPath, sSource] = sEntry.split(":").map((s) => s.trim());
        const sSourceProperty = sSource || sPath.split("/").pop();

        oModel.setProperty(
          `${sParentPath}/${sPath}`,
          oSelected.getProperty(sSourceProperty)
        );
      });
  }

  openProcessingCostsListValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "ProcessingCostsListSelectDialog", ['Code', 'Description'], "Code");
  }

  openTruckDriversValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "TruckDriversSelectDialog", ['Code', 'Name'], "Code");
  }

  openTrucksValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "TrucksSelectDialog", ['Code', 'Model'], "Code");
  }

  /**
   * Escolha de veículo nos lançamentos (balança, romaneio, carga, notas): só tração ativa.
   * Os filtros de lista e os relatórios seguem com `openTrucksValueHelp`, que mostra todos.
   */
  openTractionTrucksValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "TrucksSelectDialog", ['Code', 'Model'], "Code",
      [], undefined, ACTIVE_TRACTION_TRUCKS_FILTER);
  }

  /** Reboque ativo, para o conjunto de veículos. */
  openTrailersValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "TrucksSelectDialog", ['Code', 'Model'], "Code",
      [], undefined, ACTIVE_TRAILERS_FILTER);
  }

  openBranchsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "BranchsSelectDialog", ['Code', 'BranchName', 'ShortName', 'TaxId'], "Code");
  }

  openSalesContractsDocTypesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "SalesContractsDocTypesSelectDialog", ['Code', 'Name', 'Serie'], "Code");
  }

  openDocTypesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "DocTypesSelectDialog", ['Code', 'Name', 'Serie'], "Code");
  }

  openStatesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "StatesSelectDialog", ['Code', 'Name', 'Abbreviation'], "Code");
  }

  /**
   * UF pela SIGLA (PR, SP), e não pelo código IBGE que o value help padrão grava.
   *
   * A resolução de CFOP compara a UF da filial com a do endereço do parceiro, e essa é
   * sigla. Gravar o código faria a comparação nunca bater e TODA operação sair com o CFOP
   * interestadual, sem erro nenhum na tela.
   */
  openStatesAbbreviationValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "StatesSelectDialog", ['Code', 'Name', 'Abbreviation'], "Abbreviation");
  }

  /**
   * Município do IBGE (NF-e STANDALONE). Grava o código; a descrição vai pelo
   * `descriptionProperty` do Input. Na filial e no endereço quem manda em cidade/UF é o
   * servidor, que as deriva do município.
   */
  openMunicipalitiesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "MunicipalitiesSelectDialog", ["Code", "Name", "StateAbbreviation"], "Code");
  }

  /** País do endereço do parceiro. Grava o ISO-2 (`BR`), que é o que o endereço guarda. */
  openCountriesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "CountriesSelectDialog", ["Code", "Name"], "Code");
  }

  openAgentsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "AgentsSelectDialog", ['Name'], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, "N") ]);
  }

  openLogisticRegionsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "LogisticRegionsSelectDialog", ['Code', 'Name'], "Code");
  }

  openBusinessPartnersValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "BusinessPartnersSelectDialog", ['CardCode', 'CardName', 'CardFName'], "CardCode");
  }

  openRoyaltyOriginValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "BusinessPartnersSelectDialog", ['CardCode', 'CardName', 'CardFName'], "CardCode");
  }

  openSuppliersValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "SuppliersSelectDialog", ['CardCode', 'CardName', 'CardFName'], "CardCode",
      [ new Filter("CardType", FilterOperator.EQ, 'S') ]);
  }

  openCostumersValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "CostumersSelectDialog", ['CardCode', 'CardName', 'CardFName'], "CardCode",
      [ new Filter("CardType", FilterOperator.EQ, 'C') ]);
  }

  /**
   * Linha de documento (entrada/saída): ao escolher o produto, a unidade de medida e a conta contábil vêm dele
   * (pedido de 22/10). Sobrescreve a unidade e a conta que a linha tinha; produto sem conta (sempre em SAPB1) mantém a
   * da linha. A unidade é a comercial do complemento do produto ou, sem ela, a padrão do sistema. Roda sem `await` no
   * chamador (no grupo deferido a Promise de `setProperty` só resolve no Save) e descarta a resposta de um produto que
   * já foi trocado na linha.
   */
  protected async applyProductDefaultsToLine(line: Context): Promise<void> {
    const requestedItemCode = line.getProperty("ItemCode") as string;
    if (!requestedItemCode) {
      return;
    }
    const model = this.getModel() as ODataModel;

    const complement = (async (): Promise<string> => {
      try {
        const func = model.bindContext(this.api.itemsGetComplement);
        func.setParameter("ItemCode", requestedItemCode);
        await func.invoke();
        return (func.getBoundContext().getObject() as { CommercialUnitOfMeasureCode?: string })?.CommercialUnitOfMeasureCode;
      } catch {
        return undefined; // sem complemento legível, cai na unidade padrão
      }
    })();
    const ledger = (async (): Promise<string> => {
      try {
        const item = await model.bindContext(
          `/Items('${requestedItemCode.replace(/'/g, "''")}')`, undefined, { $select: "LedgerAccountCode" }
        ).requestObject() as { LedgerAccountCode?: string };
        return item?.LedgerAccountCode;
      } catch {
        return undefined;
      }
    })();

    const defaults = lineProductDefaults(await complement, this.getSystemSetup().DefaultUoM, await ledger);

    if (line.getProperty("ItemCode") !== requestedItemCode) {
      return;
    }
    if (defaults.UnitOfMeasureCode) {
      void line.setProperty("UnitOfMeasureCode", defaults.UnitOfMeasureCode);
    }
    if (defaults.LedgerAccountCode) {
      void line.setProperty("LedgerAccountCode", defaults.LedgerAccountCode);
    }
  }

  openItemValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "ItemsSelectDialog", ["ItemCode", "ItemName"], "ItemCode");
  }

  openUnitsOfMeasureValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "UnitsOfMeasureSelectDialog", ["Code", "Description"], "Code",
      [ unlockedUnitsOfMeasureFilter() ]);
  }

  openHarvestSeasonsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "HarvestSeasonsSelectDialog", ["Code", "Name"], "Code");
  }

  openWarehouseValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "WarehousesSelectDialog", ["Code", "Name", "TaxId", "FName"], "Code");
  }

  /** Centro de custo que recebe lançamento: só analítico e ativo. */
  openCostCentersValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "CostCentersSelectDialog", ["Code", "Name"], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, false) ], undefined, "Class eq 'Analytic'");
  }

  /** Centro de custo superior: só sintético e ativo. */
  openSyntheticCostCentersValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "CostCentersSelectDialog", ["Code", "Name"], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, false) ], undefined, "Class eq 'Synthetic'");
  }

  /** Item contábil que recebe lançamento: só analítico e ativo. */
  openAccountingItemsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "AccountingItemsSelectDialog", ["Code", "Name"], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, false) ], undefined, "Class eq 'Analytic'");
  }

  /** Item contábil superior: só sintético e ativo. */
  openSyntheticAccountingItemsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "AccountingItemsSelectDialog", ["Code", "Name"], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, false) ], undefined, "Class eq 'Synthetic'");
  }

  /**
   * Limpa os campos irmãos de atribuição contábil do Input escolhido. Em contexto OData o irmão é uma
   * propriedade da mesma linha; em JSON model, o vizinho do caminho do código.
   */
  private clearAssignmentSiblings(oInput: Input, aNames: string[]) {
    const oBinding = oInput.getBinding("value");
    const oModel = oBinding?.getModel();

    if (oModel?.isA("sap.ui.model.json.JSONModel")) {
      // Binding relativo (diálogo com contexto "/"): o caminho absoluto vem da resolução, não de getPath().
      const sPath = oBinding.getResolvedPath?.() ?? oBinding.getPath();
      const sParent = sPath.slice(0, sPath.lastIndexOf("/"));
      aNames.forEach((sName) => (oModel as JSONModel).setProperty(`${sParent}/${sName}`, null));
      return;
    }

    const oContext = oBinding?.getContext() ?? oInput.getBindingContext();
    if (oContext?.isA("sap.ui.model.odata.v4.Context")) {
      aNames.forEach((sName) => void (oContext as Context).setProperty(sName, null));
    }
  }

  /**
   * Value help de atribuição contábil: ao escolher, limpa os irmãos exclusivos ANTES de gravar o
   * código escolhido (cancelar não limpa nada).
   */
  private applyAssignmentValueHelp(
    ev: Input$ValueHelpRequestEvent,
    name: string,
    aSiblingsToClear: string[],
    defaultFilters: Filter[],
    staticFilter?: string
  ) {
    void this.applyValueHelp(ev, name, ["Code", "Name"], "Code", defaultFilters, undefined, staticFilter,
      (oInput) => this.clearAssignmentSiblings(oInput, aSiblingsToClear));
  }

  /** Centro de custo da atribuição contábil: escolher um limpa o rateio. */
  openAssignmentCostCenterValueHelp(ev: Input$ValueHelpRequestEvent) {
    this.applyAssignmentValueHelp(ev, "CostCentersSelectDialog", ["DistributionRuleCode"],
      [ new Filter("Inactive", FilterOperator.EQ, false) ], "Class eq 'Analytic'");
  }

  /** Item contábil da atribuição contábil: escolher um limpa o rateio. */
  openAssignmentAccountingItemValueHelp(ev: Input$ValueHelpRequestEvent) {
    this.applyAssignmentValueHelp(ev, "AccountingItemsSelectDialog", ["DistributionRuleCode"],
      [ new Filter("Inactive", FilterOperator.EQ, false) ], "Class eq 'Analytic'");
  }

  /** Rateio ativo: escolher um limpa o centro de custo e o item contábil. */
  openAssignmentDistributionRuleValueHelp(ev: Input$ValueHelpRequestEvent) {
    this.applyAssignmentValueHelp(ev, "DistributionRulesSelectDialog", ["CostCenterCode", "AccountingItemCode"],
      [ new Filter("Inactive", FilterOperator.EQ, false) ]);
  }

  openLedgerAccountsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "LedgerAccountsSelectDialog", ["Code", "Name"], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, false) ]);
  }

  /** Conta contábil de lançamento: só ativa e que aceita lançamento (analítica). */
  openPostingLedgerAccountsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "LedgerAccountsSelectDialog", ["Code", "Name"], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, false),
        new Filter("AllowsPosting", FilterOperator.EQ, true) ]);
  }

  /** Conta superior no plano de contas: só sintética (não aceita lançamento). */
  openSyntheticLedgerAccountsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "LedgerAccountsSelectDialog", ["Code", "Name"], "Code",
      [ new Filter("Inactive", FilterOperator.EQ, false),
        new Filter("AllowsPosting", FilterOperator.EQ, false) ]);
  }

  openTaxesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "TaxesSelectDialog", ["Code", "Name"], "Code");
  }

  openQualityAttribsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "QualityAttribsSelectDialog", ["Code", "Name"], "Code");
  }

  openProcessingServicesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "ProcessingServicesSelectDialog", ["Code", "Description"], "Code");
  }

  /** Todos os lotes, inclusive encerrados — para filtros de relatório, fatura e reprocessamento. */
  openStorageAddressesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "StorageAddressesSelectDialog", ["Code", "Description"], "Code");
  }

  /**
   * Só lotes abertos — para telas que lançam movimento no lote. O lote encerrado deixou de
   * ser calculado e não recebe mais romaneio.
   */
  openOpenStorageAddressesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(
      ev, "StorageAddressesSelectDialog", ["Code", "Description"], "Code", [], undefined, CommonController.OPEN_STORAGE_ADDRESSES_FILTER);
  }

  openMenuItemsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "MenuItemsSelectDialog", ["Title", "Key"], "Key");
  }

  openPermissionsValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "PermissionsSelectDialog", ["Description", "Code"], "Code");
  }

  openTruckScalesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "TruckScalesSelectDialog", ["Name", "Code"], "Code");
  }

  openRolesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "RolesSelectDialog", ["Description", "Code"], "Code");
  }

  openProfilesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "ProfilesSelectDialog", ["Description", "Code"], "Code");
  }

  /** Empresas do deploy (COMMON). Só administradores abrem a tela de usuários, então a lista é visível aqui. */
  openCompaniesValueHelp(ev: Input$ValueHelpRequestEvent) {
    void this.applyValueHelp(ev, "CompaniesSelectDialog", ["Code", "CompanyName"], "Code");
  }

  /**
   * Natureza de devolução de compra de terceiro da filial (spec terceiro D3): só naturezas de Saída ativas ($filter
   * estático do enum). setProperty sem await: o grupo é diferido.
   */
  async openThirdPartyReturnUsageValueHelp(ev: Input$ValueHelpRequestEvent) {
    const oTarget = ev.getSource().getBindingContext() as Context;

    const oSelected = await DialogHelper.openTableSelectDialog(
      this, "UsagesSelectDialog", ["Name", "Description"],
      [new Filter("Inactive", FilterOperator.EQ, false)], undefined, "Direction eq 'Outgoing'");

    if (!oSelected) {
      return;
    }

    void oTarget.setProperty("ThirdPartyPurchaseReturnUsageCode", oSelected.getProperty("Code"));
    this.setThirdPartyReturnUsageDescription(oSelected.getProperty("Name") as string);
  }

  /** Nome da natureza ao lado do código no formulário da filial (spec terceiro §11). */
  protected setThirdPartyReturnUsageDescription(name: string) {
    (this.byId("thirdPartyReturnUsage") as Input)?.setDescription(name ?? "");
  }

  /** Lê o nome da natureza pelo código gravado na filial; sem código, limpa a descrição. */
  protected async loadThirdPartyReturnUsageDescription(code: number) {
    if (code === null || code === undefined) {
      this.setThirdPartyReturnUsageDescription("");
      return;
    }

    const usage = await (this.getView().getModel() as ODataModel)
      .bindContext(`/Usages(${code})`).requestObject() as { Name: string };
    this.setThirdPartyReturnUsageDescription(usage?.Name);
  }

    async formartCustomerTaxId(key: string){
      if (!key){
        return null;
      } 
  
      try {
        this.setBusy(true);
        const data = await this
          .getResource<BusinessPartner>(`${this.api.businessPartners}('${key}')`)
        
        return data?.TaxId;
      } finally {
        this.setBusy(false);
      }
  
    }

    async formartCustomerCity(key: string){
      if (!key){
        return null;
      } 
  
      try {
        this.setBusy(true);
        const data = await this
          .getResource<BusinessPartner>(`${this.api.businessPartners}('${key}')?$expand=Addresses($filter=AdresType eq 'S')`)
        
        return data?.Addresses[0]?.City
      } finally {
        this.setBusy(false);
      }
  
    }

     async formartCustomerState(key: string){
      if (!key){
        return null;
      } 
  
      try {
        this.setBusy(true);
        const data = await this
          .getResource<BusinessPartner>(`${this.api.businessPartners}('${key}')?$expand=Addresses($filter=AdresType eq 'S')`)
        
        return data?.Addresses[0]?.State
      } finally {
        this.setBusy(false);
      }
  
    }

  /**
   * Condição de pagamento (NF-e STANDALONE). O documento e o parceiro guardam só o código, sem
   * navegação: o nome vai para `ui>/paymentConditionName`. Só condições ativas aparecem.
   */
  async openPaymentConditionsValueHelp(ev: Input$ValueHelpRequestEvent) {
    const oInput = ev.getSource();
    const oContext = await DialogHelper.openTableSelectDialog(
      this, "PaymentConditionsSelectDialog", ["Name", "Days"], [], undefined, "Inactive eq false");

    if (!oContext) {
      return;
    }

    oInput.setValue(String(oContext.getProperty("Code")));
    (this.getModel("ui") as JSONModel).setProperty("/paymentConditionName", oContext.getProperty("Name"));
  }

  /** Nome da condição gravada (o campo guarda só o código). */
  protected async refreshPaymentConditionName(code?: number | string): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/paymentConditionName", "");

    // -1 é o marcador "sem condição própria" (a da NF citada, no complemento): não existe no SAP, não se pergunta.
    if (code == null || code === "" || Number(code) < 0) {
      return;
    }

    const result = await sendJson("GET", `${ServerRoutes.paymentConditions}(${code})`);
    uiModel.setProperty("/paymentConditionName", result.ok ? (result.data as { Name?: string })?.Name ?? "" : "");
  }

  /**
   * A filial calcula tributos e emite NF-e pelo Siagro (`TaxCalculationGate` no servidor)? Falha = false: quem
   * recalcula e trava continua sendo o servidor.
   */
  protected async isTaxCalculationActive(branchCode: string): Promise<boolean> {
    if (!branchCode) {
      return false;
    }

    try {
      const oModel = this.getView().getModel() as ODataModel;
      const oFunction = oModel.bindContext(ServerRoutes.taxCalculationIsActive);
      oFunction.setParameter("BranchCode", branchCode);
      await oFunction.invoke();
      return oFunction.getBoundContext().getProperty("value") === true;
    } catch {
      return false;
    }
  }

  /**
   * A filial emite NF-e pelo fluxo do Siagro, em qualquer modo (`NfeIssuanceGate` no servidor)? Diferente de
   * `isTaxCalculationActive`, que só vale no STANDALONE. Falha = false.
   */
  protected async isNfeIssuanceActive(branchCode: string): Promise<boolean> {
    if (!branchCode) {
      return false;
    }

    try {
      const oModel = this.getView().getModel() as ODataModel;
      const oFunction = oModel.bindContext(ServerRoutes.nfeIssuanceIsActive);
      oFunction.setParameter("BranchCode", branchCode);
      await oFunction.invoke();
      return oFunction.getBoundContext().getProperty("value") === true;
    } catch {
      return false;
    }
  }

  /**
   * `ui>/anyBranchIssuesNfe`: a coluna "Situação NF-e" só faz sentido se alguma filial emite NF-e
   * pelo Siagro. STANDALONE sem filial emissora (MH Agro) vê a lista como sempre foi.
   */
  protected async refreshAnyBranchIssuesNfe(): Promise<void> {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/anyBranchIssuesNfe", false);

    if (uiModel.getProperty("/standalone") !== true) {
      return;
    }

    try {
      const result = await sendJson("GET", "/odata/Branchs?$filter=IssuesNfe eq true&$top=1&$select=Code");
      const rows = result.ok ? odataCollection<unknown>(result.data) : [];
      uiModel.setProperty("/anyBranchIssuesNfe", rows.length > 0);
    } catch {
      uiModel.setProperty("/anyBranchIssuesNfe", false);
    }
  }
}
