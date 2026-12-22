import { Column, EdmType, SpreadsheetSettings } from "sap/ui/export/library";
import Spreadsheet from "sap/ui/export/Spreadsheet";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import Table from "sap/ui/table/Table";
import Dialog from "sap/m/Dialog";
import MessageBox from "sap/m/MessageBox";
import Context from "sap/ui/model/odata/v4/Context";
import JSONModel from "sap/ui/model/json/JSONModel";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import { Input$ValueHelpRequestEvent } from "sap/m/Input";
import { InputBase$ChangeEvent } from "sap/m/InputBase";
import MessageToast from "sap/m/MessageToast";
import Sorter from "sap/ui/model/Sorter";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import CommonController from "siagrob1/controller/common/CommonController";
import { summarizeInvoiceTaxes, TaxLine } from "siagrob1/helpers/InvoiceTaxTotalsHelpers";
import { chargeLineOf, formatAmount, summarizeInvoiceCharges } from "siagrob1/helpers/InvoiceChargeTotalsHelpers";
import { bindSimpleFormGroupVisible } from "siagrob1/helpers/SimpleFormGroupHelpers";
import SimpleForm from "sap/ui/layout/form/SimpleForm";
import Title from "sap/ui/core/Title";
import { SalesInvoiceListRow, isLegacyRow, rowTotal } from "siagrob1/helpers/SalesInvoiceListRowHelpers";
import { isFiscalOnlyInvoice } from "siagrob1/helpers/FiscalAdjustmentHelpers";

export abstract class BaseController extends CommonController {

  /** Resolve quando `ui>/standalone` e `ui>/sapMode` refletem o servidor (ver `refreshNfeHeaderFromContext`). */
  protected modeReady: Promise<void> = Promise.resolve();

  /** Value help do PRODUTO da linha: além do código e da descrição, a unidade e a conta contábil vêm do produto. */
  async openLineItemValueHelp(ev: Input$ValueHelpRequestEvent) {
    const line = ev.getSource().getBindingContext() as Context;
    const previousItemCode = line?.getProperty("ItemCode") as string;

    await this.applyValueHelp(ev, "ItemsSelectDialog", ["ItemCode", "ItemName"], "ItemCode");

    if (line && line.getProperty("ItemCode") !== previousItemCode) {
      void this.applyProductDefaultsToLine(line).catch((): void => undefined);
    }
  }

    private itemFiscalDialog: Dialog;

    private itemChangeLogsDialog: Dialog;

    private documentTotalAttached = false;

    /**
     * O grupo Transporte do formulário some inteiro no complemento de ICMS e no complemento / devolução fiscal do GAC-1226
     * (documentos só fiscais: sem mercadoria nem transporte). O Title do
     * SimpleForm não tem visible, então o visible vai no grupo que ele cria — sem isso a coluna ficava vazia no meio.
     * Chamado no onInit das telas que mostram documento gravado (Detail e Edit); a Add só cria Normal.
     */
    protected bindTransportGroupVisibility(): void {
        const form = this.byId("formSalesInvoice") as SimpleForm | undefined;
        const title = this.byId("titleSalesInvoiceTransport") as unknown as Title | undefined;
        if (!form || !title) return;
        bindSimpleFormGroupVisible(form, title, {
            path: "InvoiceType",
            targetType: "any",
            formatter: (type: string) => type !== "IcmsComplement" && !isFiscalOnlyInvoice(type),
        });
    }

    /**
     * Filtro server-side das duas telas de conferência de entrega (Conferência e Estorno).
     * Mora aqui, e não em cada controller, pelo mesmo motivo do fragmento
     * `ReconciliationFilterbar` ser compartilhado: as duas telas são espelho, os campos são
     * os mesmos, e divergir seria bug. O que cada uma traz de próprio é o `scope`.
     *
     * O valor é escapado antes de entrar no literal — uma aspa simples no nome do cliente ou
     * da transportadora quebraria o $filter inteiro.
     *
     * Cliente, transportadora e produto casam contra código OU nome: o value help grava o
     * código, mas quem digita à mão digita o nome.
     */
    protected applyReconciliationFilters(tableId: string, scope: string): void {
      const oBinding = this.byId(tableId).getBinding("rows") as ODataListBinding;
      const filterData = (this.getModel("filter") as JSONModel).getData() as Record<string, string>;
      const filters: string[] = [scope];

      const esc = (value: string) => value.replace(/'/g, "''");

      Object.keys(filterData ?? {}).forEach((key) => {
        const value = filterData[key];
        if (!value) return;

        const v = esc(value);

        switch (key) {
          case "BranchCode":
            filters.push(`SalesInvoice/BranchCode eq '${v}'`);
            break;
          case "InvoiceNumber":
            filters.push(`contains(SalesInvoice/InvoiceNumber, '${v}')`);
            break;
          case "DateFrom":
            filters.push(`SalesInvoice/InvoiceDate ge ${v}`);
            break;
          case "DateTo":
            filters.push(`SalesInvoice/InvoiceDate le ${v}`);
            break;
          case "TaxDocumentNumber":
            filters.push(`contains(SalesInvoice/TaxDocumentNumber, '${v}')`);
            break;
          case "TruckCode":
            filters.push(`contains(SalesInvoice/TruckCode, '${v}')`);
            break;
          case "TruckingCompanyCode":
            filters.push(`(contains(SalesInvoice/TruckingCompanyCode, '${v}') or contains(SalesInvoice/TruckingCompanyName, '${v}'))`);
            break;
          case "CardCode":
            filters.push(`(contains(SalesInvoice/CardCode, '${v}') or contains(SalesInvoice/CardName, '${v}'))`);
            break;
          case "ContractCode":
            filters.push(`contains(SalesContract/Code, '${v}')`);
            break;
          case "ItemCode":
            filters.push(`(contains(ItemCode, '${v}') or contains(ItemName, '${v}'))`);
            break;
          default:
            filters.push(`contains(${key}, '${v}')`);
        }
      });

      oBinding.changeParameters({ $filter: filters.join(" and ") });
    }

    /**
     * Dados fiscais da linha num diálogo, e não em colunas do grid: são dezesseis campos
     * por item, e a tabela de itens ficaria com mais de vinte colunas roláveis.
     *
     * O diálogo é ligado ao contexto da LINHA selecionada — os campos usam caminho relativo
     * (`{Ncm}`, `{IcmsBase}`, ...) e escrevem direto no item.
     */
    /**
     * Pergunta ao servidor se a filial do documento calcula tributos (NF-e STANDALONE). A regra
     * mora no servidor (`TaxCalculationGate`); a tela só a consulta e trava os campos. Falha =
     * trava desligada: quem recalcula e sobrescreve continua sendo o servidor.
     */
    protected async refreshTaxLock(branchCode: string): Promise<boolean> {
      const uiModel = this.getModel("ui") as JSONModel;
      uiModel.setProperty("/taxLocked", false);
      uiModel.setProperty("/nfeFlow", false);

      if (!branchCode) {
        return false;
      }

      const [locked, nfeFlow] = await Promise.all([
        this.isTaxCalculationActive(branchCode), this.isNfeIssuanceActive(branchCode),
      ]);
      uiModel.setProperty("/taxLocked", locked);
      // `ui>/nfeFlow`: a filial emite NF-e pelo Siagro (qualquer modo); `taxLocked` segue sendo só "Siagro calcula tributos".
      uiModel.setProperty("/nfeFlow", nfeFlow);
      return locked;
    }

    /** Mesma consulta, com a filial do documento ligado à view (Edit/Detail). */
    protected async refreshTaxLockFromContext() {
      // Zera antes de esperar a filial: um true velho não pode aparecer no documento de outra filial.
      const uiModel = this.getModel("ui") as JSONModel;
      uiModel.setProperty("/taxLocked", false);
      uiModel.setProperty("/nfeFlow", false);
      const oContext = this.getView().getBindingContext() as Context;
      const branchCode = oContext ? await oContext.requestProperty("BranchCode") as string : undefined;

      await this.refreshTaxLock(branchCode);
    }

    /** Modo (campos da NF-e) e nome da condição de pagamento do documento ligado à view. */
    protected async refreshNfeHeaderFromContext() {
      // Quem precisa do modo resolvido (Detail) espera `modeReady`; `refreshStandaloneFlag` grava `ui>/sapMode` só
      // depois da resposta.
      this.modeReady = this.refreshStandaloneFlag();
      const oContext = this.getView().getBindingContext() as Context;
      const code = oContext ? await oContext.requestProperty("PaymentConditionCode") as number : undefined;
      await this.refreshPaymentConditionName(code);
    }

    /** Devolução com NF-e própria (criada pelo Devolver): a grade trava produto, preço e natureza. */
    protected async refreshNfeReturnFromContext() {
      const uiModel = this.getModel("ui") as JSONModel;
      uiModel.setProperty("/nfeReturn", false);
      const oContext = this.getView().getBindingContext() as Context;
      const nfeReturn = oContext ? await oContext.requestProperty("IsNfeReturn") === true : false;
      uiModel.setProperty("/nfeReturn", nfeReturn);
    }

    /**
     * Complemento de ICMS (criado pelo "Complementar ICMS" da venda autorizada): a grade troca quantidade, preço e
     * encargos por Base ICMS / ICMS e não aceita incluir nem remover linha. Zera antes de esperar o tipo: um true
     * velho não pode aparecer no documento seguinte.
     */
    protected async refreshIcmsComplementFromContext() {
      const uiModel = this.getModel("ui") as JSONModel;
      uiModel.setProperty("/icmsComplement", false);
      const oContext = this.getView().getBindingContext() as Context;
      const invoiceType = oContext ? await oContext.requestProperty("InvoiceType") as string : undefined;
      uiModel.setProperty("/icmsComplement", invoiceType === "IcmsComplement");
    }

    /**
     * Base ICMS / ICMS da linha do complemento: o tipo Double do OData não tem mínimo e o servidor grava o que vier,
     * então o negativo volta a zero aqui, com aviso.
     */
    onIcmsComplementAmountChange(ev: InputBase$ChangeEvent) {
      const oInput = ev.getSource();
      const oContext = oInput.getBindingContext() as Context;
      const path = oInput.getBinding("value")?.getPath();

      if (oContext && path && Number(oContext.getProperty(path)) < 0) {
        void oContext.setProperty(path, 0);
        MessageToast.show("O valor do ICMS não pode ser negativo.");
      }
    }

    async onOpenItemFiscal() {
      const oTable = this.byId("tableSalesInvoicesItems") as Table;
      const i = oTable.getSelectedIndex();

      if (i < 0) {
        MessageBox.alert("Selecione um item.");
        return;
      }

      const oItemContext = oTable.getContextByIndex(i) as Context;

      this.itemFiscalDialog = await this.createItemFiscalDialog(
        "siagrob1.view.salesInvoices.fragments.ItemFiscalDialog", oItemContext);
      this.itemFiscalDialog.open();
    }

    onCloseItemFiscal() {
      this.itemFiscalDialog?.close();
    }

    /**
     * Log de modificações da conferência de UMA linha, no diálogo compartilhado pelas duas
     * telas espelho (Conferência de entregas e Estorno).
     *
     * Recebe o contexto da linha do PRÓPRIO botão, e não a linha selecionada da tabela:
     * clicar no ícone não seleciona a linha, e pela seleção o diálogo mostraria o log de
     * outra linha (ou reclamaria de nenhuma seleção).
     *
     * O binding é feito aqui, e não no fragmento, porque o `$filter` depende da chave. Vai
     * como string inteira, o padrão do projeto para chave. `bindRows` a cada abertura, e não
     * refresh: o filtro muda de linha para linha, e reaproveitar o binding mostraria o log da
     * linha aberta antes.
     */
    protected async openItemChangeLogs(oContext: Context) {
      if (!oContext) {
        MessageBox.alert("Selecione uma linha.");
        return;
      }

      const key = oContext.getProperty("Key") as string;

      this.itemChangeLogsDialog ??= await DialogHelper.createDialog(
        this, "siagrob1.view.salesInvoices.fragments.SalesInvoiceItemChangeLogsDialog");

      // Pelo conteúdo do diálogo, e não por Fragment.byId: o DialogHelper prefixa os ids
      // com `viewId_nomeDoFragmento`, e reproduzir esse prefixo aqui quebraria calado se ele
      // mudasse lá.
      const oLogTable = this.itemChangeLogsDialog.getContent()[0] as Table;

      oLogTable.bindRows({
        path: "/SalesInvoicesChangeLogs",
        parameters: { $filter: `SalesInvoiceItemKey eq ${key}`, $$ownRequest: true },
        sorter: new Sorter("ChangedAt", true),
      });

      this.itemChangeLogsDialog.open();
    }

    onCloseItemChangeLogs() {
      this.itemChangeLogsDialog?.close();
    }

    /**
     * Total geral do documento (itens + frete + seguro + outras despesas − desconto, spec 2026-10-05 D2), somado NO
     * CLIENTE, e a seção "Totais" do Detail (`/chargeTotals`).
     *
     * `GrandTotal` é [NotMapped]: só existe depois que o servidor responde, então num documento em digitação não haveria
     * total nenhum. Aqui a soma acompanha a grade.
     *
     * Percorre `getAllCurrentContexts()` e não as linhas visíveis: a sap.ui.table é virtualizada, e somar o que está na
     * tela daria um total menor conforme a rolagem.
     *
     * Recalcula também o quadro "Tributos" do Detail (`/taxTotals`), que soma as mesmas linhas.
     */
    protected refreshDocumentTotal() {
      const oTable = this.byId("tableSalesInvoicesItems") as Table;
      const oBinding = oTable?.getBinding("rows") as ODataListBinding;
      const uiModel = this.getModel("ui") as JSONModel;

      if (!oBinding || !uiModel) {
        return;
      }

      const contexts = oBinding.getAllCurrentContexts();
      const charges = summarizeInvoiceCharges(contexts.map((ctx) => chargeLineOf(ctx)));

      uiModel.setProperty("/documentTotal", formatAmount(charges.grandTotal));
      uiModel.setProperty("/chargeTotals", charges);
      // Saída de devolução/retorno é crédito na apuração; venda normal é débito (spec 2026-10-17 §3, decisão 7).
      const header = oBinding.getContext() as Context | undefined;
      const isReturn = header?.getProperty("InvoiceType") === "Return" || header?.getProperty("IsNfeReturn") === true;
      uiModel.setProperty("/taxTotals", summarizeInvoiceTaxes(contexts.map((ctx) => ctx.getObject() as TaxLine), {
        direction: "Outgoing", isReturn, branchSimples: false, pisCofinsRegime: "Cumulative", purposeOf: () => "ResaleOrInput",
      }));
    }

    /** Quantidade, preço ou um dos quatro valores da linha mudou: o total geral acompanha. */
    onItemAmountChange() {
      this.refreshDocumentTotal();
    }

    /**
     * Recalcula o total quando a grade recebe dados — é o que faz o número aparecer nas telas
     * de edição e visualização, onde os itens chegam do servidor e não da digitação.
     * Idempotente: navegar de novo não empilha listeners.
     *
     * O listener vai na TABELA (`rowsUpdated`), não no binding das linhas: cada `bindElement` de outro documento
     * troca o binding relativo `{Items}` por um objeto novo, e um `change` anexado ao primeiro morria com ele —
     * do segundo documento aberto em diante, Totais e Tributos ficavam zerados até um F5.
     */
    protected attachDocumentTotalRefresh() {
      if (this.documentTotalAttached) {
        return;
      }

      const oTable = this.byId("tableSalesInvoicesItems") as Table;

      if (!oTable) {
        return;
      }

      oTable.attachRowsUpdated(() => this.refreshDocumentTotal());
      this.documentTotalAttached = true;
    }

    /**
     * Value help da natureza de operação da LINHA.
     *
     * Não usa o `applyValueHelp` genérico porque são dois valores: o Input mostra o nome
     * (`UsageName`, desnormalizado na linha) e quem vale para o servidor é o `UsageCode`.
     * O helper genérico grava a descrição com group id `null` — certo para descrição vinda
     * do servidor, errado para a CHAVE, que precisa entrar no batch.
     */
    async openUsageValueHelp(ev: Input$ValueHelpRequestEvent) {
      const oInput = ev.getSource();
      const oTarget = oInput.getBindingContext() as Context;

      const outgoingOnly = await this.outgoingUsagesFilter();

      const oSelected = await DialogHelper.openTableSelectDialog(
        this, "UsagesSelectDialog", ["Name", "Description"],
        [ new Filter("Inactive", FilterOperator.EQ, false) ], undefined, outgoingOnly);

      // Cancelar resolve undefined: não mexer no que já estava preenchido.
      if (!oSelected) {
        return;
      }

      oInput.setValue(oSelected.getProperty("Name") as string);
      await oTarget.setProperty("UsageCode", oSelected.getProperty("Code"));

      await this.previewCfop(oTarget, oSelected.getProperty("Code") as number);
    }

    /**
     * Em STANDALONE o documento de saída só aceita natureza de Saída. O enum vai por $filter
     * estático (o Filter do UI5 não formata enum). Teste POSITIVO do modo, como no servidor: em
     * SAPB1 (o OUSG não tem tipo, Direction vem nulo) ou se a consulta falhar, nenhum filtro —
     * filtrar ali esconderia todas as naturezas.
     */
    private async outgoingUsagesFilter(): Promise<string> {
      try {
        const erp = (await this.getSystemInfo())?.erp;
        return erp?.toUpperCase() === "STANDALONE" ? "Direction eq 'Outgoing'" : undefined;
      } catch {
        return undefined;
      }
    }

    /**
     * Mostra o CFOP assim que a natureza é escolhida.
     *
     * Só antecipação: quem grava e congela é o servidor, com a mesma regra. Sem isto o campo
     * ficava vazio durante a digitação, porque o valor só passava a existir depois de salvar.
     *
     * Falha silenciosa de propósito — filial ou UF ainda não preenchidas são um estado normal
     * no meio do preenchimento, e a recusa de verdade vem na gravação, com mensagem.
     */
    private async previewCfop(oItem: Context, usageCode: number) {
      const oInvoice = this.getView().getBindingContext() as Context;

      const branchCode = oInvoice?.getProperty("BranchCode") as string;
      const cardCode = oInvoice?.getProperty("CardCode") as string;

      if (!branchCode || !cardCode) {
        return;
      }

      try {
        const oModel = this.getView().getModel() as ODataModel;

        // Função OData v4 se liga com `(...)` e recebe os parâmetros por setParameter —
        // embutir os valores na URL não é invocação, é caminho de entidade, e o modelo
        // recusa.
        const oFunction = oModel.bindContext("/SalesInvoicesResolveCfop(...)");
        oFunction.setParameter("UsageCode", usageCode);
        oFunction.setParameter("BranchCode", branchCode);
        oFunction.setParameter("CardCode", cardCode);

        await oFunction.invoke();

        const cfop = oFunction.getBoundContext()?.getProperty("value") as string;

        if (cfop) {
          await oItem.setProperty("Cfop", cfop);
        }
      } catch {
        // Sem CFOP resolvível ainda: a gravação dirá o porquê.
      }
    }


    private createColumnConfig() {
      const aCols: Column[] = [];

      aCols.push({
        label: "Filial",
        property: "Branch/ShortName",
        type: EdmType.String,
      });

      aCols.push({
        label: "Numero",
        property: "InvoiceNumber",
        type: EdmType.String,
      });

      aCols.push({
        label: "Origem",
        property: "Origin",
        type: EdmType.Enumeration,
        valueMap: { "Siagro": "Siagro", "Legacy": "Legado" },
      });

      aCols.push({
        label: "Tipo",
        property: "InvoiceType",
        type: EdmType.Enumeration,
        valueMap: {
          "Normal": "Normal",
          "Return": "Retorno",
          "IcmsComplement": "Complemento de ICMS",
          "Complement": "Complemento",
          "FiscalReturn": "Devolução fiscal",
          "Legacy": "Legado",
        }
      });
      
      aCols.push({
        label: "Emissão",
        property: "InvoiceDate",
        // InvoiceDate carrega a HORA da emissão: EdmType.Date converte para o dia em UTC e a nota
        // emitida depois das 21h (Brasília) saía com o dia seguinte. utc: false = dia da tela.
        type: EdmType.DateTime,
        utc: false,
        format: "dd/mm/yyyy",
      });
      
      aCols.push({
        label: "Status",
        property: "InvoiceStatus",
        type: EdmType.Enumeration,
        // "Retornado" É atribuído no documento de SAÍDA (diferente da entrada, onde o valor
        // existe no enum compartilhado mas nenhum serviço o usa). Sem ele no mapa, todo
        // documento retornado saía com a coluna Situação EM BRANCO na planilha.
        valueMap: {
          "Pending": "Pendente",
          "Confirmed": "Confirmado",
          "Cancelled": "Cancelado",
          "Returned": "Retornado",
        }
      });

      aCols.push({
        label: "Cod.Cliente",
        property: "CardCode",
        type: EdmType.String,
      });

      aCols.push({
        label: "Cliente",
        property: "CardName",
        type: EdmType.String,
      });
      
      aCols.push({
        label: "Valor Produtos",
        property: "TotalInvoiceItems",
        type: EdmType.Number,
        scale: 2,
        delimiter: true
      });

      aCols.push({
        label: "Total geral",
        property: "GrandTotal",
        type: EdmType.Number,
        scale: 2,
        delimiter: true
      });

      aCols.push({
        label: "Placa",
        property: "TruckCode",
        type: EdmType.String
      });

      aCols.push({
        label: "Peso Bruto",
        property: "GrossWeight",
        type: EdmType.Number,
        scale: 3,
        delimiter: true,
      });

      // GAC-1195: pesos de descarga e conferência, os mesmos da lista na tela.
      aCols.push({
        label: "Peso Efetivo",
        property: "EffectiveQuantity",
        type: EdmType.Number,
        scale: 3,
        delimiter: true,
      });

      aCols.push({
        label: "Peso Ticket",
        property: "TicketDeliveredQuantity",
        type: EdmType.Number,
        scale: 3,
        delimiter: true,
      });

      aCols.push({
        label: "Qtd. Entregue",
        property: "DeliveredQuantity",
        type: EdmType.Number,
        scale: 3,
        delimiter: true,
      });

      aCols.push({
        label: "Nota Fiscal",
        property: "TaxDocumentNumber",
        type: EdmType.String,
      });

      aCols.push({
        label: "Série",
        property: "TaxDocumentSeries",
        type: EdmType.String,
      });

      aCols.push({
        label: "Situação NF-e",
        property: "NfeStatus",
        type: EdmType.Enumeration,
        valueMap: {
          "None": "", "Processing": "Em processamento", "Authorized": "Autorizada",
          "Rejected": "Rejeitada", "Denied": "Denegada", "Cancelled": "Cancelada", "Voided": "Inutilizada",
        },
      });

      aCols.push({ label: "Cancelada em", property: "NfeCancelledAt", type: EdmType.DateTime });

      aCols.push({
        label: "Chave NF-e",
        property: "ChaveNFe",
        type: EdmType.String,
      });

      aCols.push({
        label: "Sem Nota Fiscal",
        property: "WithoutTaxDocument",
        type: EdmType.Boolean,
        trueValue: "Sim",
        falseValue: "Não",
      });

      aCols.push({
        label: "Observações",
        property: "Comments",
        type: EdmType.String,
      });

      return aCols;
    }
      
    /**
     * Linha da lista unificada achatada para a planilha: os campos do Siagro saem da navegação
     * `SalesInvoice` (nula no legado) para o nível da linha, com os mesmos nomes de antes; o Total
     * geral vem da origem certa e o Tipo do legado é "Legacy" (rótulo "Legado").
     */
    private flattenListRow(row: Record<string, unknown>): Record<string, unknown> {
      const invoice = (row.SalesInvoice ?? {}) as Record<string, unknown>;
      const legacy = isLegacyRow(row as { Origin?: string });
      return {
        ...invoice,
        ...row,
        SalesInvoice: undefined,
        // Literal e aninhado (Branch segue no objeto): serve qualquer que seja a leitura do caminho.
        "Branch/ShortName": (row.Branch as { ShortName?: string })?.ShortName,
        InvoiceType: legacy ? "Legacy" : invoice.InvoiceType,
        GrandTotal: rowTotal({
          Origin: row.Origin as string,
          LegacyTotalAmount: Number(row.LegacyTotalAmount ?? 0),
          SalesInvoice: { GrandTotal: Number(invoice.GrandTotal ?? 0) },
        } as SalesInvoiceListRow),
      };
    }

    async onExcel() {
      const table = this.byId("tableSalesInvoices") as Table;
      const binding = table.getBinding("rows") as ODataListBinding
      // A planilha segue a ordem em que o usuário deixou as colunas na tela (GAC-1163).
      const cols = this.orderExportColumns(table, this.createColumnConfig());

      // Lista unificada: o Total geral vem de propriedades diferentes conforme a origem, o que a
      // exportação direta do binding não sabe fazer. Lê todas as linhas pelo próprio binding
      // (mesmos filtros e ordem da tela) e exporta o array achatado.
      this.setBusy(true);
      let rows: Record<string, unknown>[];
      try {
        const contexts = await binding.requestContexts(0, Infinity);
        rows = contexts.map(ctx => this.flattenListRow(ctx.getObject() as Record<string, unknown>));
      } catch (e) {
        MessageBox.error((e as Error).message);
        return;
      } finally {
        this.setBusy(false);
      }

      const setting: SpreadsheetSettings = {
        dataSource: rows,
        fileName: 'Documentos de saida.xlsx',
        workbook: {
          columns: cols,
          hierarchyLevel: "Level",
          context: {
            sheetName: 'Documentos de saída'
          }
        }
      };
  
      const oSheet = new Spreadsheet(setting);
      void oSheet.build().finally(function() {
        oSheet.destroy();
      });
    }
    
}
