import { openPdfReport } from "siagrob1/helpers/PdfReportHelpers";
import SalesContractsBaseController from "./SalesContractsBaseController";
import Context from "sap/ui/model/odata/v4/Context";
import JSONModel from "sap/ui/model/json/JSONModel";
import RequestModel from "siagrob1/model/RequestModel";
import { SalesContractsTotals } from "siagrob1/types/SalesContractsTotal";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import { SalesContractRecalcResult } from "siagrob1/types/SalesContractRecalcResult";
import Dialog from "sap/m/Dialog";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import SessionService from "siagrob1/services/SessionService";
import { Link$PressEvent } from "sap/m/Link";
import { Button$PressEvent } from "sap/m/Button";
import { odataCollection, sendJson } from "siagrob1/helpers/FetchHelpers";
import { FinancialDocumentByContract } from "siagrob1/types/FinancialDocumentByContract";
import { contractFinancialSummary, visibleContractFinancialRows } from "siagrob1/helpers/ContractFinancialSummaryHelpers";
import { loadPaymentConditionOptions, selectKeyToInt, withCurrentOption } from "siagrob1/helpers/SapOptions";
import { fiscalComplementUsageFilter } from "siagrob1/helpers/NfeHelpers";
import ContractMarketSection from "siagrob1/helpers/ContractMarketSection";
import FiscalCoverageSection from "siagrob1/helpers/FiscalCoverageSection";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import {
  ContractCoverageView, contractCoverageView, FiscalCoverageDelivery,
} from "siagrob1/helpers/FiscalCoverageHelpers";

/** Complemento fiscal do contrato (DTO PascalCase da function; vem nulo quando ainda não existe). */
type FiscalComplement = {
  UsageCode?: number,
  UsageName?: string,
  PaymentConditionCode?: number,
  PaymentConditionName?: string,
  AdditionalInfo?: string,
  CustomerOrderNumber?: string,
  CustomerOrderItem?: string,
  UpdatedAt?: string,
  UpdatedBy?: string,
  IsComplete?: boolean,
}

type FiscalComplementDialogData = FiscalComplement & { PaymentConditionKey?: string };

type DetailRouteArgs = { id: string; "?query"?: { readonly?: string } };

/**
 * @namespace siagrob1.controller.salesContracts
 */
export default class Detail extends SalesContractsBaseController {
  /** Seção "Mercado" (só com o módulo ligado); inserida antes de ligar o contrato. */
  private marketSection: ContractMarketSection;

  private _fiscalContractKey: string;
  private _fiscalComplementDialog: Dialog;
  private _fiscalSaving = false;
  private _financialContractKey: string;
  /** Cobertura fiscal (GAC-1226 §9): modelo `coverage`; desligada, só as opções da sessão. */
  private _coverage: FiscalCoverageSection<ContractCoverageView>;

	onInit(): void  {	
		this.getView().setModel(new JSONModel({}), "fiscalComplement");
		this.getView().setModel(new JSONModel({}), "fiscalComplementDialog");
		this.getView().setModel(new JSONModel([]), "paymentConditionOptions");
		// Flag do value help compartilhado de naturezas: só esta view a declara (as outras telas não mudam).
		this.getView().setModel(new JSONModel({ hideCfop: false }), "usageValueHelp");
		this.getView().setModel(new JSONModel({ rows: [], summary: contractFinancialSummary([]) }), "contractFinancial");
		this.initContractDrafts();
		this._coverage = new FiscalCoverageSection(this.getView(), ServerRoutes.fiscalCoverageForContract, contractCoverageView,
			"Não foi possível ler a cobertura fiscal do contrato");
    this.marketSection = new ContractMarketSection(this.getView(), this.getRouter(), "salesContractsDetail");
		this.getRouter().getRoute("salesContractsDetail").attachPatternMatched((ev) => {
      // Os argumentos são lidos já: o evento do roteador é reaproveitado depois do disparo.
      const args = ev.getParameter("arguments") as DetailRouteArgs;
      this.marketSection.whenReady(() => this.detailRouteMatched(args));
    });
	}

	private detailRouteMatched(args: DetailRouteArgs) {
    this.resetDocNumberMode();
		const id = args.id;
    const viewModel = this.getModel("viewModel") as JSONModel;
    const uiModel = this.getModel("ui") as JSONModel;

		if (id != null) {

      // O Salvar dos Locais de Entrega submete o update group diferido inteiro, que é
      // compartilhado pelo app. Entrar aqui nunca tem alteração pendente legítima, então
      // limpar garante que aquele submitBatch só carregue o que esta tela produziu - mesmo
      // que o descarte global do Component tenha sido pulado por um $batch em voo.
      this.resetModelChanges();

      uiModel.setProperty("/editable", false);
      uiModel.setProperty("/typeEditable", false);

      // Modo somente-leitura: acionado por ?readonly=true quando o aprovador abre o
      // contrato a partir da fila de aprovação de fixações. Nenhuma ação de mutação
      // (editar, aprovar/retirar, fixar/estornar/excluir, anexar/remover) fica acessível.
      uiModel.setProperty("/readonly", args["?query"]?.readonly === "true");

			const sPath = `/SalesContracts(${id})`;
			this.bindElement(sPath);
      this.getInvoices(id);
      void this.loadContractFinancial(id);
      void this._coverage.open(id);
      this.getAttachments(id);
      void this.reloadContractDrafts(id);
      void this.applyPostApprovalEditable(sPath);

      this._fiscalContractKey = id;
      (this.getModel("fiscalComplement") as JSONModel).setData({});
      void this.refreshStandaloneFlag()
        .then(() => this.loadFiscalComplement(id))
        .catch(() => { /* sem systemInfo a seção fica oculta/vazia; nada depende disso */ });

      const requestModel = new RequestModel({Key: id});
      requestModel.get<SalesContractsTotals>(this.api.salesContractsGetTotals.replace("$", id))
        .then((data: SalesContractsTotals) => {
          viewModel.setProperty("/TotalPrice", data.TotalPrice ?? 0)
          viewModel.setProperty("/TotalVolume", data.TotalVolume ?? 0)
        });

			return;
		}

	}

  /** Seção "Financeiro" (spec 2026-10-15, firmes a receber): provisórios, firmes, devoluções e adiantamentos do contrato. */
  private async loadContractFinancial(contractKey: string): Promise<void> {
    this._financialContractKey = contractKey;
    const model = this.getModel("contractFinancial") as JSONModel;
    model.setData({ rows: [], summary: contractFinancialSummary([]) });

    const result = await sendJson("GET",
      `${this.api.financialDocumentsGetByContract}(ContractType='Sales',ContractKey=${contractKey})`);
    if (contractKey !== this._financialContractKey) return;

    if (!result.ok) {
      MessageBox.error(result.message);
      return;
    }

    const rows = odataCollection<FinancialDocumentByContract>(result.data);
    model.setData({ rows: visibleContractFinancialRows(rows), summary: contractFinancialSummary(rows) });
  }

  /** A NF da entrega abre o documento de saída (GAC-1226 §9). */
  onOpenCoverageInvoice(ev: Link$PressEvent): void {
    const row = ev.getSource().getBindingContext("coverage")?.getObject() as FiscalCoverageDelivery;
    if (row?.SalesInvoiceKey) this.navTo("salesInvoicesDetail", { id: row.SalesInvoiceKey });
  }

  onOpenCoverageLoad(ev: Link$PressEvent): void {
    const row = ev.getSource().getBindingContext("coverage")?.getObject() as FiscalCoverageDelivery;
    if (row?.ShipmentLoadKey) this.navTo("shipmentLoadsDetail", { id: row.ShipmentLoadKey });
  }

  /** "Ajuste contábil" de uma entrega (GAC-1226 parte B): o diálogo e a releitura são da seção (FiscalCoverageSection). */
  onCoverageAccountingAdjust(ev: Button$PressEvent): void {
    const row = ev.getSource().getBindingContext("coverage")?.getObject() as FiscalCoverageDelivery;
    void this._coverage.openAccountingAdjustment(row);
  }

  onOpenContractFinancialDocument(ev: Link$PressEvent): void {
    const row = ev.getSource().getBindingContext("contractFinancial").getObject() as FinancialDocumentByContract;
    this.navTo("financialDocumentsDetail", { id: row.Key });
  }

  /**
   * Seção "Complemento Fiscal": existe nos dois modos (GAC-1226: em SAPB1 alimenta a nota criada
   * no SAP). Só é chamada depois de `refreshStandaloneFlag`. A function devolve null quando o contrato ainda não tem complemento -
   * isso é o caso comum, vira objeto vazio (e o aviso de "incompleto" aparece).
   */
  private async loadFiscalComplement(contractKey: string): Promise<void> {
    const model = this.getModel("fiscalComplement") as JSONModel;

    await SessionService.whenReady();

    try {
      const func = (this.getModel() as ODataModel).bindContext(this.api.salesContractsGetFiscalComplement);
      func.setParameter("Key", contractKey);
      await func.invoke();

      const data = (func.getBoundContext().getObject() as FiscalComplement) ?? {};
      // Resposta atrasada de outro contrato (troca rápida de rota) não pode sobrescrever a tela.
      if (contractKey !== this._fiscalContractKey) {
        return;
      }

      model.setData({
        ...data,
        UpdatedAtText: data.UpdatedAt ? new Date(data.UpdatedAt).toLocaleString("pt-BR") : "",
        canEdit: SessionService.hasPermission("SALES_CONTRACT_FISCAL_EDIT"),
      });
    } catch {
      // O handler global do OData já mostra o erro do servidor. Falha tardia de outro contrato não mexe na tela.
      if (contractKey !== this._fiscalContractKey) {
        return;
      }
      model.setData({ canEdit: false });
    }
  }

  async onOpenFiscalComplementDialog() {
    const current = (this.getModel("fiscalComplement") as JSONModel).getData() as FiscalComplement;

    (this.getModel("fiscalComplementDialog") as JSONModel).setData({
      UsageCode: current.UsageCode ?? null,
      UsageName: current.UsageName ?? "",
      PaymentConditionCode: current.PaymentConditionCode ?? null,
      PaymentConditionName: current.PaymentConditionName ?? "",
      // SAPB1: chave de Select (texto) da condição; "" = sem condição. O código pode ser 0 ou negativo.
      PaymentConditionKey: current.PaymentConditionCode === null || current.PaymentConditionCode === undefined
        ? "" : String(current.PaymentConditionCode),
      AdditionalInfo: current.AdditionalInfo ?? "",
      CustomerOrderNumber: current.CustomerOrderNumber ?? "",
      CustomerOrderItem: current.CustomerOrderItem ?? "",
    });

    // SAPB1: as condições vêm do SAP (Select num JSONModel carregado ANTES de abrir, senão o
    // selectedKey casa com itens que ainda não existem e o campo renderiza vazio).
    if (SessionService.isSapMode()) {
      const loaded = await loadPaymentConditionOptions();
      if (!loaded.ok) {
        MessageBox.error(loaded.message);
        return;
      }
      (this.getModel("paymentConditionOptions") as JSONModel).setData(withCurrentOption([{ Key: "", Code: null, Name: "" }, ...loaded.options],
        current.PaymentConditionCode === null || current.PaymentConditionCode === undefined
          ? null : String(current.PaymentConditionCode))); // item vazio: permite limpar a condição
    }

    this._fiscalComplementDialog ??= await DialogHelper.createDialog(
      this, "siagrob1.view.salesContracts.fragments.FiscalComplementDialog");

    this._fiscalComplementDialog.open();
  }

  onCloseFiscalComplementDialog() {
    this._fiscalComplementDialog?.close();
  }

  /**
   * Naturezas ativas; no STANDALONE só as de Saída ($filter estático do enum, como na devolução de terceiro). Em SAPB1
   * a natureza do SAP não tem direção e o filtro esvaziaria a lista (ver `fiscalComplementUsageFilter`).
   */
  async openFiscalComplementUsageValueHelp() {
    // SAPB1: a natureza do SAP não traz CFOP; as duas colunas viriam vazias em quase todas as linhas.
    (this.getModel("usageValueHelp") as JSONModel).setProperty("/hideCfop", SessionService.isSapMode());
    const selected = await DialogHelper.openTableSelectDialog(
      this, "UsagesSelectDialog", ["Name", "Description"],
      [new Filter("Inactive", FilterOperator.EQ, false)], undefined,
      fiscalComplementUsageFilter(SessionService.isSapMode()));

    if (!selected) {
      return;
    }

    const model = this.getModel("fiscalComplementDialog") as JSONModel;
    model.setProperty("/UsageCode", selected.getProperty("Code"));
    model.setProperty("/UsageName", selected.getProperty("Name"));
  }

  async openFiscalComplementPaymentConditionValueHelp() {
    const selected = await DialogHelper.openTableSelectDialog(
      this, "PaymentConditionsSelectDialog", ["Name", "Days"], [], undefined, "Inactive eq false");

    if (!selected) {
      return;
    }

    const model = this.getModel("fiscalComplementDialog") as JSONModel;
    model.setProperty("/PaymentConditionCode", selected.getProperty("Code"));
    model.setProperty("/PaymentConditionName", selected.getProperty("Name"));
  }

  onClearFiscalComplementUsage() {
    const model = this.getModel("fiscalComplementDialog") as JSONModel;
    model.setProperty("/UsageCode", null);
    model.setProperty("/UsageName", "");
  }

  onClearFiscalComplementPaymentCondition() {
    const model = this.getModel("fiscalComplementDialog") as JSONModel;
    model.setProperty("/PaymentConditionCode", null);
    model.setProperty("/PaymentConditionName", "");
  }

  async onSaveFiscalComplement() {
    // Trava antes do primeiro await: duplo clique não pode disparar duas actions.
    if (this._fiscalSaving) {
      return;
    }
    this._fiscalSaving = true;

    try {
      const form = (this.getModel("fiscalComplementDialog") as JSONModel).getData() as FiscalComplement;
      // Int do EDM: número ou null, nunca string (o binder do OData recusa o corpo inteiro).
      const toInt = (value: unknown): number =>
        value === null || value === undefined || value === "" ? null : Number(value);
      const toText = (value: string): string => (value ?? "").trim() || null;

      const action = (this.getModel() as ODataModel).bindContext(this.api.salesContractsSetFiscalComplement);
      action.setParameter("Key", this._fiscalContractKey);
      action.setParameter("UsageCode", toInt(form.UsageCode));
      // SAPB1: o código é o `Code` do SAP (pode ser 0 ou negativo, ex. -1 "À Vista"); null só se vazio.
      const paymentConditionCode = SessionService.isSapMode()
        ? selectKeyToInt((form as FiscalComplementDialogData).PaymentConditionKey)
        : toInt(form.PaymentConditionCode);
      action.setParameter("PaymentConditionCode", paymentConditionCode);
      action.setParameter("AdditionalInfo", toText(form.AdditionalInfo));
      action.setParameter("CustomerOrderNumber", toText(form.CustomerOrderNumber));
      action.setParameter("CustomerOrderItem", toText(form.CustomerOrderItem));

      this._fiscalComplementDialog.setBusy(true);
      try {
        await action.invoke();
      } catch {
        // Recusa do servidor (400 em pt-BR) já foi exibida pelo handler global; diálogo segue aberto.
        return;
      } finally {
        this._fiscalComplementDialog.setBusy(false);
      }

      this._fiscalComplementDialog.close();
      MessageToast.show("Complemento fiscal salvo.");
      await this.loadFiscalComplement(this._fiscalContractKey);
    } finally {
      this._fiscalSaving = false;
    }
  }

	onEdit() {
    const oContext = this.getView().getBindingContext() as Context
    if (oContext) {
      this.navTo("salesContractsEdit", {id: oContext.getProperty("Key") as string });
    }
  }

  /**
   * Contrato aprovado continua imutável em quase tudo, mas locais de entrega e anexos seguem
   * editáveis: sem isso um contrato já faturado nunca conseguiria cadastrar o local de entrega
   * que a liberação de entrega exige — ele também não pode voltar para rascunho. A mesma regra
   * é validada no servidor (SalesContractsPostApprovalGuard).
   *
   * A observação NÃO entra aqui: continua editável apenas em rascunho, pela tela de edição.
   *
   * O status é lido do próprio contrato depois que ele carrega; `readonly` (fila de
   * aprovação de fixações) vence sempre.
   */
  private async applyPostApprovalEditable(sPath: string) {
    const uiModel = this.getModel("ui") as JSONModel;
    const oModel = this.getModel() as ODataModel;

    uiModel.setProperty("/postApprovalEditable", false);
    uiModel.setProperty("/postApprovalSaveVisible", false);

    if (uiModel.getProperty("/readonly")) {
      return;
    }

    try {
      const status = await oModel.bindContext(sPath).getBoundContext()
        .requestProperty("Status") as string;

      const editable = status === "Draft" || status === "Approved";
      uiModel.setProperty("/postApprovalEditable", editable);
      uiModel.setProperty("/postApprovalSaveVisible", editable);
    } catch {
      // Sem o status não dá para liberar a edição: o servidor recusaria de qualquer forma,
      // e deixar os botões ativos só produziria erro na cara do usuário.
    }
  }

  /**
   * AllocatedVolume é persistido-derivado e pode dessincronizar do ledger de alocações.
   * Este botão reconcilia UM contrato a partir do ledger — mesmo cálculo do recálculo em
   * lote da tela de conciliação.
   *
   * O Saldo do header está ligado direto em AvaiableVolume da entidade, então o refresh do
   * contexto já repinta o número: não há viewModel para atualizar (diferente da tela de
   * compra, que lê os totais de um endpoint separado).
   */
  async onRecalculateBalance() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    if (!await confirmDialog("Recalcular o saldo do contrato a partir das alocações ?")) {
      return;
    }

    const action = (this.getModel() as ODataModel)
      .bindContext(this.api.salesContractsRecalculateBalance);
    action.setParameter("Key", oContext.getProperty("Key") as string);

    this.setBusy(true);
    try {
      await action.invoke();
      const result = action.getBoundContext().getObject() as SalesContractRecalcResult;

      const fmt = (v: number) =>
        Number(v ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

      if (result.Changed) {
        MessageBox.information(
          `Saldo recalculado.\n\n` +
          `Alocado: ${fmt(result.PreviousAllocatedVolume)} → ${fmt(result.NewAllocatedVolume)}\n` +
          `Disponível: ${fmt(result.PreviousAvaiableVolume)} → ${fmt(result.NewAvaiableVolume)}`
        );
      } else {
        MessageToast.show("Saldo já estava correto.");
      }

      oContext.refresh();
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * O servidor recusa encerrar contrato faturado além do volume contratado (saldo negativo);
   * a mensagem da trava chega ao usuário por este MessageBox.
   */
  async onCloseContract() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    if (!await confirmDialog("Encerrar o contrato ? Após encerrado não será possível movimentá-lo.")) {
      return;
    }

    const key = oContext.getProperty("Key") as string;

    this.setBusy(true);

    void jQuery.ajax({
      url: `${this.api.salesContractsClose}`,
      method: 'POST',
      data: JSON.stringify({ Key: key }),
      contentType: 'application/json',
      success: () => {
        oContext.refresh();
      },
      error: err => {
        this.setBusy(false);
        const message = (err.responseJSON as { error?: { message?: string } })?.error?.message;
        MessageBox.error(message ?? "Erro ao encerrar o contrato.");
      },
    })
    .done(() => this.setBusy(false));
  }

  async onReopenContract() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    if (!await confirmDialog("Reabrir o contrato ? Ele voltará a aceitar movimentação.")) {
      return;
    }

    const key = oContext.getProperty("Key") as string;

    this.setBusy(true);

    void jQuery.ajax({
      url: `${this.api.salesContractsReopen}`,
      method: 'POST',
      data: JSON.stringify({ Key: key }),
      contentType: 'application/json',
      success: () => {
        oContext.refresh();
      },
      error: err => {
        this.setBusy(false);
        const message = (err.responseJSON as { error?: { message?: string } })?.error?.message;
        MessageBox.error(message ?? "Erro ao reabrir o contrato.");
      },
    })
    .done(() => this.setBusy(false));
  }

  /** Extrato do contrato (equivalente ao AGRR062A do Protheus) em nova aba. */
  async onPrintContractStatement() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    try {
      this.setBusy(true);
      await openPdfReport(`${this.api.contractStatementReport}/sales/${oContext.getProperty("Key") as string}/print`, {});
    } catch (error) {
      MessageBox.error((error as Error)?.message ?? "Falha ao gerar o extrato do contrato.");
    } finally {
      this.setBusy(false);
    }
  }
}
