import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import Table from "sap/ui/table/Table";
import MessageBox from "sap/m/MessageBox";
import Dialog from "sap/m/Dialog";
import Context from "sap/ui/model/odata/v4/Context";
import ContractDraftsSectionController from "../common/ContractDraftsSectionController";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import JSONModel from "sap/ui/model/json/JSONModel";
import MessageToast from "sap/m/MessageToast";
import RequestModel from "siagrob1/model/RequestModel";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { sendJson } from "siagrob1/helpers/FetchHelpers";
import { calculateWashoutAmount, formatNumberPtBr } from "siagrob1/helpers/WashoutHelpers";
import { ALLOCATION_ORIGINS, parseOriginPurchases } from "siagrob1/helpers/AllocationOriginHelpers";
import { WashoutDialogState, WashoutFixationOption, WashoutReverseState } from "siagrob1/types/PurchaseContractWashout";
import { openAttachmentViewer } from "siagrob1/dialogs/AttachmentViewer";
import { Link$PressEvent } from "sap/m/Link";
import formatter from "siagrob1/model/formatter";
import {
  applyHistoryDepartmentFilter, clearHistoryDepartmentFilter, HISTORY_ALL_DEPARTMENTS, historyDepartmentOptions,
  mapReleaseHistory, ReleaseHistoryRow,
} from "siagrob1/helpers/DepartmentReleaseHelpers";
import { Select$ChangeEvent } from "sap/m/Select";
import { CheckBox$SelectEvent } from "sap/m/CheckBox";
import { PurchaseContractsTotals } from "siagrob1/types/PurchaseContractsTotal";

/**
 * @namespace siagrob1.controller.purchaseContracts
 */
export default abstract class PurchaseContractsBaseController extends ContractDraftsSectionController {

  /** Lado do contrato para a seção "Minutas" (ver ContractDraftsSectionController). */
  protected contractDraftType(): string {
    return "Purchase";
  }
  
  onUpload() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      throw new Error("Contexto não encontrado.");
    }

    const key = ctx.getProperty("Key") as string;
    this.navTo("purchaseContractsUpload", { id: key });
  }

  onDownload() {
    const table = this.byId("purchaseContractAttachmentsTable") as Table;
    const selected = table.getSelectedIndex();
    
    if (selected < 0) {
      MessageBox.alert("Selecione um item na tabela.");
      return;
    }

    const ctx = table.getContextByIndex(selected);
    const attachmentKey = ctx.getProperty("Key") as string;
    const fileName = ctx.getProperty("FileName") as string;

    const url =
            `/odata/PurchaseContractsAttachmentsDownload(Key=${attachmentKey})`;

        // Força download binário (sem OData serialization)
        fetch(url, {
            method: "GET"
        })
        .then(response => {
            if (!response.ok) {
                throw new Error("Erro ao baixar arquivo");
            }
            return response.blob();
        })
        .then(blob => {
            const downloadUrl = window.URL.createObjectURL(blob);
            const link = document.createElement("a");

            link.href = downloadUrl;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();

            link.remove();
            window.URL.revokeObjectURL(downloadUrl);
        })
        .catch(() => {
            MessageToast.show("Erro ao baixar o anexo");
        });
  }

  /** GAC-1171 (melhorias): visualiza o anexo selecionado, sem baixar. */
  async onViewAttachment(): Promise<void> {
    const table = this.byId("purchaseContractAttachmentsTable") as Table;
    const selected = table.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione um item na tabela.");
      return;
    }

    const ctx = table.getContextByIndex(selected);
    await this.viewContractAttachment(ctx.getProperty("Key") as string, ctx.getProperty("FileName") as string);
  }

  /** O Link da coluna Arquivo: usa o contexto da PRÓPRIA linha, não a seleção. */
  async onViewAttachmentFromRow(event: Link$PressEvent): Promise<void> {
    const ctx = event.getSource().getBindingContext("attachmentsModel");
    const key = ctx?.getProperty("Key") as string;

    if (!key) return;

    await this.viewContractAttachment(key, ctx.getProperty("FileName") as string);
  }

  private viewContractAttachment(key: string, fileName?: string): Promise<void> {
    return openAttachmentViewer({
      url: `/odata/PurchaseContractsAttachmentsDownload(Key=${key})`,
      fileName,
    });
  }

  async onDeleteAttachment() {
   
    const table = this.byId("purchaseContractAttachmentsTable") as Table;
    const selected = table.getSelectedIndex();
    
    if (selected < 0) {
      MessageBox.alert("Selecione um item na tabela.");
      return;
    }

    const ctx = table.getContextByIndex(selected);
    const attachmentKey = ctx.getProperty("Key") as string;

    const confirm = await DialogHelper.confirmDialog("Essa operação não podera ser desfeita.", "Deletar anexo",   )
    if (!confirm) {
      return;
    }

    await this.onDeleteAttachmentAction(attachmentKey);
  }

  async onDeleteAttachmentAction(attachmentKey: string) {
    const bindingContext = this.getView().getBindingContext() as Context;
    if (!bindingContext) {
      throw new Error("Contexto não encontrado.");
    }

    const key = bindingContext.getProperty("Key") as string;
    const requestModel = new RequestModel();

    try {
      this.setBusy(true);
      await requestModel.delete(`/odata/PurchaseContractsAttachments(${attachmentKey})`);
      this.getAttachments(key);
    } catch (e) {
      const err = e as Error;
      MessageBox.error(err.message);
    } finally {
      this.setBusy(false);
    }
  }


  onAddBroker() {
    const oTable = this.byId("purchaseContractsBrokersTable") as Table;
    const oBinding = oTable.getBinding("rows") as ODataListBinding;
    oBinding.create({}, false, true, false);
  }

  onRemoveBroker() {
    const oModel = this.getView().getModel() as ODataModel;
    const oTable = this.byId("purchaseContractsBrokersTable") as Table;
    const aSelectedIndices = oTable.getSelectedIndices();

    if (aSelectedIndices.length === 0) {
      MessageBox.alert("Selecione um item para remover.");
      return;
    }

    const index = aSelectedIndices[0];

    const oContext = oTable.getContextByIndex(index) as Context;

    void oContext.delete(oModel.getUpdateGroupId());
  }
  
  onAddTax() {
    const oTable = this.byId("purchaseContractsTaxesTable") as Table;
    const oBinding = oTable.getBinding("rows") as ODataListBinding;
    oBinding.create({}, false, true, false);
  }

  onRemoveTax() {
    const oModel = this.getView().getModel() as ODataModel;
    const oTable = this.byId("purchaseContractsTaxesTable") as Table;
    const aSelectedIndices = oTable.getSelectedIndices();

    if (aSelectedIndices.length === 0) {
      MessageBox.alert("Selecione um item para remover.");
      return;
    }

    const index = aSelectedIndices[0];

    const oContext = oTable.getContextByIndex(index) as Context;

    void oContext.delete(oModel.getUpdateGroupId());
  }

  private _priceFixationDialog: Dialog;
  private _priceFixationDetailsDialog: Dialog;
  private _washoutDialog: Dialog;
  private _washoutReverseDialog: Dialog;
  private _signatureStatusDialog: Dialog;
  private _paymentReleaseDialog: Dialog;

  /* ------------------------------------------------------------------ */
  /* Situação da assinatura                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Abre o diálogo da situação de assinatura. Sem guarda de status de propósito: assinatura é
   * fato documental e vale em qualquer status, inclusive encerrado e cancelado.
   */
  async onOpenSignatureStatusDialog() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.alert("Contrato não carregado.");
      return;
    }

    const viewModel = this.getModel("viewModel") as JSONModel;
    // "" e não null: o Select casa a chave por string, e null deixaria o item sem seleção.
    viewModel.setProperty("/signatureStatus", (ctx.getProperty("SignatureStatus") as string) ?? "");

    this._signatureStatusDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.purchaseContracts.fragments.PurchaseContractSignatureDialog"
    );

    this._signatureStatusDialog?.open();
  }

  onCloseSignatureStatusDialog() {
    this._signatureStatusDialog?.close();
  }

  /**
   * Grava pela action dedicada — o PATCH do cabeçalho recusaria o contrato fora de rascunho.
   * String vazia vira null: "não informado" é valor legítimo do campo.
   */
  async onConfirmSignatureStatus() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    const viewModel = this.getModel("viewModel") as JSONModel;
    const selected = (viewModel.getProperty("/signatureStatus") as string) || null;
    // requestProperty e não getProperty: o botão fica visível desde o primeiro render, e num
    // contexto ainda não resolvido getProperty devolve undefined - JSON.stringify omitiria a
    // chave e o binder do OData recusaria o corpo inteiro com "parameters field is required".
    const key = await oContext.requestProperty("Key") as string;

    this.setBusy(true);

    void jQuery.ajax({
      url: `${this.api.purchaseContractsSetSignatureStatus}`,
      method: 'POST',
      data: JSON.stringify({ Key: key, SignatureStatus: selected }),
      contentType: 'application/json',
      success: () => {
        this._signatureStatusDialog?.close();
        oContext.refresh();
        // O log de alterações tem `$$ownRequest` — o refresh do contexto não o alcança.
        this.refreshChangeLogs();
        MessageToast.show("Situação da assinatura atualizada.");
      },
      error: err => {
        this.setBusy(false);
        const message = (err.responseJSON as { error?: { message?: string } })?.error?.message;
        MessageBox.error(message ?? "Erro ao atualizar a situação da assinatura.");
      },
    })
    .done(() => this.setBusy(false));
  }


  /* ------------------------------------------------------------------ */
  /* Liberação de pagamento (GAC-1188)                                   */
  /* ------------------------------------------------------------------ */

  private static readonly PAYMENT_RELEASE_DEPARTMENTS: [string, string][] = [
    ["Board", "Lib. Diretoria"],
    ["Stock", "Lib. Estoque"],
    ["Legal", "Lib. Jurídico"],
    ["Fiscal", "Lib. Fiscal"],
    ["Royalties", "Lib. Royalties"],
    ["Financial", "Lib. Financeiro"],
    ["Store", "Lib. Loja"],
  ];

  /**
   * Lê o contrato do servidor (com as liberações por departamento) e monta o estado do diálogo
   * no viewModel. Lê por um binding próprio com $expand: o contexto da página não carrega
   * PaymentReleases, e o diálogo precisa do dado fresco depois de cada action.
   */
  private async loadPaymentReleaseState(): Promise<void> {
    const ctx = this.getView().getBindingContext() as Context;
    const key = await ctx.requestProperty("Key") as string;
    const model = ctx.getModel() as ODataModel;

    const binding = model.bindContext(`/PurchaseContracts(${key})`, undefined, {
      $select: "Key,PaymentReleaseStatus,EarlyPaymentAuthorized,IsBarter,IsOnWheels,SignatureStatus",
      $expand: { PaymentReleases: {}, PaymentReleaseHistory: { $orderby: "ChangedAt desc" } },
    });
    let contract: {
      Key: string;
      PaymentReleaseStatus?: string;
      EarlyPaymentAuthorized?: boolean;
      IsBarter?: boolean;
      IsOnWheels?: boolean;
      SignatureStatus?: string;
      PaymentReleases?: { Department: string; Released: boolean; ReleasedAt?: string; ReleasedBy?: string; Reason?: string }[];
      PaymentReleaseHistory?: ReleaseHistoryRow[];
    };
    try {
      contract = await binding.requestObject() as typeof contract;
    } finally {
      // Binding avulso: sem destruir, cada abertura do diálogo deixaria um listener vivo no modelo.
      binding.destroy();
    }

    const isOnWheels = !!contract.IsOnWheels;
    const isBarter = !!contract.IsBarter;
    const releases = contract.PaymentReleases ?? [];

    // Aprovado só para contrato normal; Pré-aprovado só para sobre rodas.
    const statusOptions = [
      { key: "Pending", text: "Pendente" },
      { key: "UnderReview", text: "Em análise" },
      { key: "IncompleteDocuments", text: "Documentação incompleta" },
      isOnWheels ? { key: "PreApproved", text: "Pré-aprovado" } : { key: "Approved", text: "Aprovado" },
    ];

    const departments = PurchaseContractsBaseController.PAYMENT_RELEASE_DEPARTMENTS.map(([code, label]) => {
      const row = releases.find(r => r.Department === code);
      const released = !!row?.Released;
      const when = row?.ReleasedAt ? formatter.formatDateTime(row.ReleasedAt) : "";
      const info = released && row?.ReleasedBy ? `${row.ReleasedBy}${when ? " em " + when : ""}` : "";
      const signature = code === "Legal" && contract.SignatureStatus
        ? `Assinatura: ${formatter.formatSignatureStatus(contract.SignatureStatus)}`
        : "";
      const reason = released ? (row?.Reason ?? "") : "";
      return { code, label, released, releasedText: released ? "Sim" : "Não", info, reason, signature, visible: code !== "Store" || isBarter };
    });

    (this.getModel("viewModel") as JSONModel).setProperty("/paymentRelease", {
      key: contract.Key ?? key,
      status: contract.PaymentReleaseStatus ?? "Pending",
      statusOptions,
      early: !!contract.EarlyPaymentAuthorized,
      departments,
      history: mapReleaseHistory(contract.PaymentReleaseHistory ?? []),
      historyDepartments: historyDepartmentOptions(),
      historyDepartment: HISTORY_ALL_DEPARTMENTS,
    });
  }

  async onOpenPaymentReleaseDialog() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.alert("Contrato não carregado.");
      return;
    }

    try {
      await this.loadPaymentReleaseState();
    } catch {
      MessageBox.error("Erro ao carregar a liberação de pagamento.");
      return;
    }

    this._paymentReleaseDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.purchaseContracts.fragments.PurchaseContractPaymentReleaseDialog"
    );

    clearHistoryDepartmentFilter(this._paymentReleaseDialog);
    this._paymentReleaseDialog?.open();
  }

  onPaymentReleaseHistoryDepartmentChange(ev: Select$ChangeEvent) {
    applyHistoryDepartmentFilter(ev.getSource());
  }

  onClosePaymentReleaseDialog() {
    this._paymentReleaseDialog?.close();
  }

  /** Chama uma action de liberação; em erro mostra a mensagem do servidor e recarrega o estado. */
  private callPaymentReleaseAction(url: string, body: object, errorFallback: string) {
    const oContext = this.getView().getBindingContext() as Context;
    this.setBusy(true);

    void jQuery.ajax({
      url,
      method: "POST",
      data: JSON.stringify(body),
      contentType: "application/json",
      success: () => {
        oContext.refresh();
        this.refreshChangeLogs();
        MessageToast.show("Liberação de pagamento atualizada.");
      },
      error: err => {
        const message = (err.responseJSON as { error?: { message?: string } })?.error?.message;
        MessageBox.error(message ?? errorFallback);
      },
    }).always(() => {
      this.setBusy(false);
      // Sucesso ou erro: o diálogo volta a refletir o que o servidor tem de fato.
      this.loadPaymentReleaseState().catch(() => {
        MessageBox.error("Erro ao carregar a liberação de pagamento.");
      });
    });
  }

  onPaymentReleaseStatusChange(ev: Select$ChangeEvent) {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const key = viewModel.getProperty("/paymentRelease/key") as string;
    const selected = ev.getParameter("selectedItem")?.getKey();
    this.callPaymentReleaseAction(
      this.api.purchaseContractsSetPaymentReleaseStatus,
      { Key: key, PaymentReleaseStatus: selected === "Pending" ? null : selected },
      "Erro ao atualizar a situação da liberação de pagamento."
    );
  }

  onEarlyPaymentAuthorizedChange(ev: CheckBox$SelectEvent) {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const key = viewModel.getProperty("/paymentRelease/key") as string;
    this.callPaymentReleaseAction(
      this.api.purchaseContractsSetEarlyPaymentAuthorized,
      { Key: key, Authorized: ev.getParameter("selected") },
      "Erro ao atualizar a antecipação."
    );
  }

  /**
   * Abre o diálogo somente-leitura com todos os dados da fixação selecionada,
   * inclusive vencimento financeiro, dados para pagamento e comentários da aprovação
   * — campos longos que não cabem bem na tabela. Funciona também em modo readonly.
   */
  async onViewPriceFixationDetails() {
    const oTable = this.byId("purchaseContractPriceFixationsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione uma fixação para ver os detalhes.");
      return;
    }

    const ctx = oTable.getContextByIndex(selected);

    this._priceFixationDetailsDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.purchaseContracts.fragments.PriceFixationDetailsDialog"
    );

    // Binding context da fixação selecionada: o diálogo usa caminhos relativos.
    this._priceFixationDetailsDialog.setBindingContext(ctx);
    this._priceFixationDetailsDialog.open();
  }

  onClosePriceFixationDetailsDialog() {
    this._priceFixationDetailsDialog?.close();
  }

  /**
   * Abre o diálogo de fixação de preço. Só faz sentido em contrato a fixar (PAF):
   * o botão que chama isto já é invisível em contrato de preço fixo.
   */
  async onOpenPriceFixationDialog() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.alert("Contrato não carregado.");
      return;
    }

    const viewModel = this.getModel("viewModel") as JSONModel;

    // O saldo vem de PurchaseContractsTotals, que Detail.controller já carrega
    // em /AvailableVolumeToPricing. É só um auxílio visual — a guarda real é
    // a do servidor, em PurchaseContractsPriceFixationsCreateService.
    viewModel.setProperty(
      "/fixationAvailableVolume",
      (viewModel.getProperty("/AvailableVolumeToPricing") as number) ?? 0
    );
    viewModel.setProperty("/fixationDate", new Date());
    viewModel.setProperty("/fixationVolume", 0);
    viewModel.setProperty("/fixationPrice", 0);
    viewModel.setProperty("/fixationFreightCost", 0);
    viewModel.setProperty("/fixationFinancialDueDate", null);
    viewModel.setProperty("/fixationPaymentDetails", "");

    this._priceFixationDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.purchaseContracts.fragments.PriceFixationDialog"
    );

    this._priceFixationDialog?.open();
  }

  onClosePriceFixationDialog() {
    this._priceFixationDialog?.close();
  }

  onConfirmPriceFixation() {
    const viewModel = this.getModel("viewModel") as JSONModel;

    const volume = (viewModel.getProperty("/fixationVolume") as number) ?? 0;
    const price = (viewModel.getProperty("/fixationPrice") as number) ?? 0;
    const available = (viewModel.getProperty("/fixationAvailableVolume") as number) ?? 0;

    if (volume <= 0) {
      MessageBox.error("Volume da fixação deve ser maior que zero.");
      return;
    }

    if (price <= 0) {
      MessageBox.error("Preço da fixação deve ser maior que zero.");
      return;
    }

    if (volume > available) {
      MessageBox.error(
        `Volume excede o saldo disponível para fixação (${available.toLocaleString("pt-BR")} kg).`
      );
      return;
    }

    const contractKey = (this.getView().getBindingContext() as Context)
      .getProperty("Key") as string;

    this.onClosePriceFixationDialog();
    this.setBusy(true);

    // Invoca a action PurchaseContractsPriceFixationCreate pelo ODataModel, no mesmo
    // padrão de aprovar/rejeitar/estornar. A entidade Fixation vai como parâmetro de
    // entidade; a action devolve a fixação criada e em seguida recarregamos a lista
    // para a linha nova aparecer sem recarregar a rota.
    this.invokePriceFixationCreate(contractKey, {
      FixationDate: viewModel.getProperty("/fixationDate") as Date,
      FixationVolume: volume,
      FixationPrice: price,
      FreightCost: (viewModel.getProperty("/fixationFreightCost") as number) ?? 0,
      FinancialDueDate: (viewModel.getProperty("/fixationFinancialDueDate") as Date) ?? null,
      PaymentDetails: (viewModel.getProperty("/fixationPaymentDetails") as string) ?? "",
    })
      .then(() => {
        MessageToast.show("Fixação enviada para aprovação da diretoria.");
        this.refreshContractTotals();
        this.refreshPriceFixationsList();
      })
      .catch((err: Error) => {
        MessageBox.error(err.message || "Erro ao registrar fixação.");
      })
      .finally(() => this.setBusy(false));
  }

  private async invokePriceFixationCreate(
    contractKey: string,
    fixation: {
      FixationDate: Date;
      FixationVolume: number;
      FixationPrice: number;
      FreightCost: number;
      FinancialDueDate: Date | null;
      PaymentDetails: string;
    }
  ): Promise<void> {
    const oModel = this.getView().getModel() as ODataModel;
    const action = oModel.bindContext(this.api.purchaseContractsPriceFixationCreate);
    action.setParameter("PurchaseContractKey", contractKey);
    action.setParameter("Fixation", fixation);
    await action.invoke();
  }

  /**
   * Recarrega a lista de fixações após uma action (criar/excluir/estornar) que grava
   * no servidor por fora do cache do modelo.
   *
   * A tabela de fixações usa `$$ownRequest: true` (ver o fragmento), então ela tem
   * cache próprio e pode ser refrescada isoladamente. Sem isso, `refresh()` na list
   * binding relativa não re-lê — foi o que motivou o antigo `model.refresh()`, que
   * atualizava mas arrastava TODAS as sap.ui.table.Table da tela e disparava, de forma
   * intermitente, o "Cannot read properties of undefined (reading 'slice')" — a corrida
   * do v4 quando o aContexts de outra tabela fica indefinido durante o render.
   * Refrescar só esta binding evita esse efeito colateral.
   */
  private refreshPriceFixationsList() {
    const oBinding = (this.byId("purchaseContractPriceFixationsTable") as Table)
      .getBinding("rows") as ODataListBinding;
    oBinding?.refresh();

    // Toda mutação de fixação passa por aqui, e todas geram linha no log — refrescar neste
    // ponto evita depender de lembrar do log em cada handler.
    this.refreshChangeLogs();
  }

  /**
   * Abre "Registrar Washout". As fixações e os washouts ativos do contrato são lidos antes de
   * abrir, para o Select nascer com os itens e o saldo de cada fixação já descontado. Os saldos
   * do cabeçalho vêm de PurchaseContractsTotals (viewModel). Tudo aqui é auxílio visual: as
   * travas reais são as do servidor (PurchaseContractsWashoutGuard).
   */
  async onOpenWashoutDialog() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.alert("Contrato não carregado.");
      return;
    }

    const contractKey = ctx.getProperty("Key") as string;
    const isPaf = (ctx.getProperty("Type") as string) === "ToBeDetermined";
    const viewModel = this.getModel("viewModel") as JSONModel;

    let fixations: WashoutFixationOption[];
    this.setBusy(true);
    try {
      fixations = await this.loadWashoutFixationOptions(contractKey);
    } catch (err) {
      MessageBox.error((err as Error).message || "Erro ao carregar as fixações do contrato.");
      return;
    } finally {
      this.setBusy(false);
    }

    const firstAvailable = fixations.find(f => f.Remaining > 0) ?? fixations[0];

    const state: WashoutDialogState = {
      contractKey,
      isPaf,
      fixations,
      priceFixationKey: firstAvailable?.Key ?? "",
      contractPrice: firstAvailable?.Price ?? 0,
      fixedVolume: 0,
      unfixedVolume: 0,
      marketPrice: 0,
      penaltyAmount: 0,
      amount: 0,
      dueDate: null,
      reason: "",
      availablePhysical: Number(viewModel.getProperty("/AvaiableVolume") ?? 0),
      availableToRelease: Number(viewModel.getProperty("/TotalAvailableToRelease") ?? 0),
      availableToPricing: isPaf ? Number(viewModel.getProperty("/AvailableVolumeToPricing") ?? 0) : 0,
    };
    viewModel.setProperty("/washout", state);

    this._washoutDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.purchaseContracts.fragments.WashoutDialog"
    );

    this._washoutDialog?.open();
  }

  onCloseWashoutDialog() {
    this._washoutDialog?.close();
  }

  /** Recalcula a prévia do valor sempre que fixação, volume, mercado ou multa mudam. */
  onWashoutValuesChange() {
    const viewModel = this.getModel("viewModel") as JSONModel;
    const state = viewModel.getProperty("/washout") as WashoutDialogState;
    const fixation = state.fixations.find(f => f.Key === state.priceFixationKey);
    const contractPrice = fixation?.Price ?? 0;

    viewModel.setProperty("/washout/contractPrice", contractPrice);
    viewModel.setProperty(
      "/washout/amount",
      calculateWashoutAmount(
        Number(state.marketPrice ?? 0),
        contractPrice,
        Number(state.fixedVolume ?? 0),
        Number(state.penaltyAmount ?? 0)
      )
    );
  }

  async onConfirmWashout() {
    this.onWashoutValuesChange();

    const viewModel = this.getModel("viewModel") as JSONModel;
    const state = viewModel.getProperty("/washout") as WashoutDialogState;
    const fixedVolume = Number(state.fixedVolume ?? 0);
    const unfixedVolume = state.isPaf ? Number(state.unfixedVolume ?? 0) : 0;
    const reason = (state.reason ?? "").trim();

    if (fixedVolume < 0 || unfixedVolume < 0) {
      MessageBox.error("Os volumes do washout não podem ser negativos.");
      return;
    }
    if (fixedVolume + unfixedVolume <= 0) {
      MessageBox.error("Informe o volume do washout.");
      return;
    }
    if (fixedVolume > 0 && !state.priceFixationKey) {
      MessageBox.error("Selecione a fixação de preço do volume fixado.");
      return;
    }
    if (!reason) {
      MessageBox.error("Informe o motivo do washout.");
      return;
    }
    if (state.amount > 0 && !state.dueDate) {
      MessageBox.error("Informe o vencimento do título a receber.");
      return;
    }

    // Pré-checagens de saldo: só um auxílio para não gastar uma ida ao servidor com um erro
    // óbvio. O servidor continua sendo a autoridade — inclusive numa guarda que o cliente
    // não consegue calcular sozinho.
    const selectedFixation = state.fixations.find(f => f.Key === state.priceFixationKey);
    if (fixedVolume > 0 && fixedVolume > (selectedFixation?.Remaining ?? 0)) {
      MessageBox.error(
        `Volume fixado excede o saldo da fixação (${formatNumberPtBr(selectedFixation?.Remaining ?? 0, 3)}).`
      );
      return;
    }
    if (state.isPaf && unfixedVolume > state.availableToPricing) {
      MessageBox.error(
        `Volume não fixado excede o saldo a fixar (${formatNumberPtBr(state.availableToPricing, 3)}).`
      );
      return;
    }
    if (fixedVolume + unfixedVolume > state.availablePhysical) {
      MessageBox.error(
        `Volume do washout excede o saldo físico do contrato (${formatNumberPtBr(state.availablePhysical, 3)}).`
      );
      return;
    }
    if (fixedVolume + unfixedVolume > state.availableToRelease) {
      MessageBox.error(
        `Volume do washout excede o saldo não liberado do contrato (${formatNumberPtBr(state.availableToRelease, 3)}). Cancele a liberação de entrega antes (reabra primeiro, se estiver finalizada): finalizar não devolve o saldo ao contrato.`
      );
      return;
    }

    // O diálogo fica ABERTO e ocupado durante o invoke: se o servidor recusar, o usuário não
    // perde a fixação escolhida, os volumes, os preços, o vencimento nem o motivo digitados.
    this._washoutDialog?.setBusy(true);
    this.setBusy(true);

    // Mesmo padrão da criação de fixação: action com parâmetro de entidade, invocada pelo
    // ODataModel; em seguida refrescamos a lista e os totais.
    const oModel = this.getView().getModel() as ODataModel;
    const action = oModel.bindContext(this.api.purchaseContractsWashoutCreate);
    action.setParameter("PurchaseContractKey", state.contractKey);
    action.setParameter("Washout", {
      PriceFixationKey: fixedVolume > 0 ? state.priceFixationKey : null,
      FixedVolume: fixedVolume,
      UnfixedVolume: unfixedVolume,
      MarketPrice: Number(state.marketPrice ?? 0),
      PenaltyAmount: Number(state.penaltyAmount ?? 0),
      DueDate: state.dueDate ?? null,
      Reason: reason,
    });

    try {
      await action.invoke();
      MessageToast.show("Washout enviado para aprovação.");
      this.onCloseWashoutDialog();
      this.refreshContractTotals();
      this.refreshWashoutsList();
    } catch (err) {
      MessageBox.error((err as Error).message || "Erro ao registrar washout.");
    } finally {
      this._washoutDialog?.setBusy(false);
      this.setBusy(false);
    }
  }

  async onReverseWashout() {
    const oTable = this.byId("purchaseContractWashoutsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione um washout para estornar.");
      return;
    }

    const ctx = oTable.getContextByIndex(selected);

    if ((ctx.getProperty("Status") as string) !== "Approved") {
      MessageBox.error(
        "Só é possível estornar washout aprovado. Washout em aprovação é rejeitado na tela de aprovação."
      );
      return;
    }

    const amount = Number(ctx.getProperty("Amount") ?? 0);
    const fixedVolume = Number(ctx.getProperty("FixedVolume") ?? 0);
    // O provisório da fixação só é restaurado quando havia volume fixado: um washout
    // só de volume não fixado nunca tocou o provisório, e a frase ficaria falsa.
    const restoresFixation = fixedVolume > 0;
    const clauses: string[] = ["o volume volta ao saldo"];
    if (restoresFixation) {
      clauses.push("o provisório da fixação é restaurado");
    }
    if (amount > 0) {
      clauses.push(`o título a receber de R$ ${formatNumberPtBr(amount, 2)} é cancelado`);
    }
    const summaryBody =
      clauses.length === 1
        ? clauses[0]
        : `${clauses.slice(0, -1).join(", ")} e ${clauses[clauses.length - 1]}`;
    const state: WashoutReverseState = {
      key: ctx.getProperty("Key") as string,
      summary: `WO-${ctx.getProperty("Sequence") as number}: ${summaryBody}.`,
      reason: "",
    };
    (this.getModel("viewModel") as JSONModel).setProperty("/washoutReverse", state);

    this._washoutReverseDialog ??= await DialogHelper.createDialog(
      this,
      "siagrob1.view.purchaseContracts.fragments.WashoutReverseDialog"
    );

    this._washoutReverseDialog?.open();
  }

  onCloseWashoutReverseDialog() {
    this._washoutReverseDialog?.close();
  }

  async onConfirmWashoutReverse() {
    const state = (this.getModel("viewModel") as JSONModel).getProperty("/washoutReverse") as WashoutReverseState;
    const reason = (state.reason ?? "").trim();

    if (!reason) {
      MessageBox.error("Informe o motivo do estorno.");
      return;
    }

    // Mesmo padrão do registro: diálogo aberto e ocupado durante o invoke, para não perder o
    // motivo digitado se o servidor recusar.
    this._washoutReverseDialog?.setBusy(true);
    this.setBusy(true);

    const oModel = this.getView().getModel() as ODataModel;
    const action = oModel.bindContext(this.api.purchaseContractsWashoutReverse);
    action.setParameter("Key", state.key);
    action.setParameter("Reason", reason);

    try {
      await action.invoke();
      MessageToast.show("Washout estornado.");
      this.onCloseWashoutReverseDialog();
      this.refreshContractTotals();
      this.refreshWashoutsList();
    } catch (err) {
      MessageBox.error((err as Error).message || "Erro ao estornar washout.");
    } finally {
      this._washoutReverseDialog?.setBusy(false);
      this.setBusy(false);
    }
  }

  /**
   * Fixações confirmadas do contrato com o saldo lavável de cada uma (volume menos washouts em
   * aprovação e aprovados). Lido por fetch, fora do modelo: é dado de diálogo, não de tela, e
   * o filtro é feito aqui para não depender de $filter sobre enum.
   */
  private async loadWashoutFixationOptions(contractKey: string): Promise<WashoutFixationOption[]> {
    type FixationRow = { Key: string; FixationDate?: string; FixationVolume: number | string; FixationPrice: number | string; Status: string };
    type WashoutRow = { PriceFixationKey?: string; FixedVolume: number | string; Status: string };

    const [fixations, washouts] = await Promise.all([
      sendJson("GET", `/odata/PurchaseContracts(${contractKey})/PriceFixations`),
      sendJson("GET", `/odata/PurchaseContracts(${contractKey})/Washouts`),
    ]);

    if (!fixations.ok) throw new Error(fixations.message);
    if (!washouts.ok) throw new Error(washouts.message);

    const activeWashouts = ((washouts.data as { value?: WashoutRow[] })?.value ?? [])
      .filter(w => w.Status === "InApproval" || w.Status === "Approved");

    return ((fixations.data as { value?: FixationRow[] })?.value ?? [])
      .filter(f => f.Status === "Confirmed")
      .map(f => {
        const volume = Number(f.FixationVolume ?? 0);
        const price = Number(f.FixationPrice ?? 0);
        const washed = activeWashouts
          .filter(w => w.PriceFixationKey === f.Key)
          .reduce((sum, w) => sum + Number(w.FixedVolume ?? 0), 0);
        const remaining = volume - washed;
        const date = f.FixationDate ? new Date(f.FixationDate).toLocaleDateString("pt-BR") : "";

        return {
          Key: f.Key,
          Price: price,
          Remaining: remaining,
          Text: `${date} · ${formatNumberPtBr(volume, 3)} @ ${formatNumberPtBr(price, 8)} · saldo ${formatNumberPtBr(remaining, 3)}`,
        };
      });
  }

  /** Mesmo motivo de refreshPriceFixationsList: a tabela tem $$ownRequest e cache próprio. */
  private refreshWashoutsList() {
    const oBinding = (this.byId("purchaseContractWashoutsTable") as Table)
      .getBinding("rows") as ODataListBinding;
    oBinding?.refresh();

    this.refreshChangeLogs();
  }

  /**
   * Recarrega o log de alterações. A tabela usa `$$ownRequest`, então tem cache próprio e
   * pode ser refrescada isoladamente. Silencioso onde a tabela não existe (Add/Edit) — o
   * fragmento do log só está no Detail.
   */
  refreshChangeLogs() {
    const oBinding = (this.byId("purchaseContractChangeLogsTable") as Table)
      ?.getBinding("rows") as ODataListBinding;
    oBinding?.refresh();
  }

  /* ------------------------------------------------------------------ */
  /* Comentários                                                         */
  /* ------------------------------------------------------------------ */

  private _commentDialog: Dialog;

  /**
   * Comentário selecionado, ou `null` (já avisando o usuário) quando não há seleção.
   */
  private selectedCommentContext(): Context | null {
    const oTable = this.byId("purchaseContractCommentsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione um comentário.");
      return null;
    }

    return oTable.getContextByIndex(selected) as Context;
  }

  /**
   * Só o autor altera ou exclui o próprio comentário; administrador pode qualquer um. Quem
   * decide de fato é o servidor (ContractCommentRules) — isto só evita oferecer uma ação que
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
      MessageBox.alert("Contrato não carregado.");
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
      "siagrob1.view.purchaseContracts.fragments.PurchaseContractCommentDialog"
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
    const contractKey = (this.getView().getBindingContext() as Context)
      ?.getProperty("Key") as string;

    this.onCloseCommentDialog();
    this.setBusy(true);

    try {
      const oModel = this.getView().getModel() as ODataModel;

      if (commentKey) {
        const action = oModel.bindContext(this.api.purchaseContractsCommentUpdate);
        action.setParameter("Key", commentKey);
        action.setParameter("Text", text);
        await action.invoke();
        MessageToast.show("Comentário alterado.");
      } else {
        const action = oModel.bindContext(this.api.purchaseContractsCommentCreate);
        action.setParameter("ContractKey", contractKey);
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
      const action = oModel.bindContext(this.api.purchaseContractsCommentDelete);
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
    const oBinding = (this.byId("purchaseContractCommentsTable") as Table)
      ?.getBinding("rows") as ODataListBinding;
    oBinding?.refresh();

    this.refreshChangeLogs();
  }

  /**
   * Estorna uma fixação confirmada: desfaz a aprovação e a devolve para "Em Aprovação".
   * Fixação já em aprovação não se estorna — é rejeitada pela diretoria na fila, ou
   * excluída aqui.
   */
  async onCancelPriceFixation() {
    const oTable = this.byId("purchaseContractPriceFixationsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione uma fixação para estornar.");
      return;
    }

    const ctx = oTable.getContextByIndex(selected);
    const status = ctx.getProperty("Status") as string;

    if (status !== "Confirmed") {
      MessageBox.error(
        "Só é possível estornar fixação confirmada. " +
        "Fixação em aprovação deve ser rejeitada pela diretoria ou excluída."
      );
      return;
    }

    const confirmed = await confirmDialog(
      "Confirma o estorno desta fixação? Ela volta para a fila de aprovação da diretoria.",
      "Estornar Fixação"
    );

    if (!confirmed) {
      return;
    }

    this.setBusy(true);

    // bindContext + invoke em vez de jQuery.ajax: a action roda através do ODataModel,
    // que reconhece a mudança e atualiza a linha na tabela sem recarregar a rota.
    const oModel = this.getView().getModel() as ODataModel;
    const action = oModel.bindContext(this.api.purchaseContractsPriceFixationCancel);
    action.setParameter("Key", ctx.getProperty("Key") as string);

    try {
      await action.invoke();
      // Recarrega a lista (não só a linha): a action grava por fora do cache, e o
      // refresh da binding com $$ownRequest re-lê o status "Em Aprovação" na hora.
      MessageToast.show("Fixação estornada — voltou para aprovação.");
      this.refreshPriceFixationsList();
      this.refreshContractTotals();
    } catch (err) {
      MessageBox.error((err as Error).message || "Erro ao estornar fixação.");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Exclui uma fixação ainda em aprovação, devolvendo o volume ao saldo a fixar.
   * Fixação confirmada não se exclui — estorna-se primeiro, o que a devolve
   * para InApproval e a torna excluível.
   */
  async onDeletePriceFixation() {
    const oTable = this.byId("purchaseContractPriceFixationsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione uma fixação para excluir.");
      return;
    }

    const ctx = oTable.getContextByIndex(selected);
    const status = ctx.getProperty("Status") as string;

    if (status !== "InApproval") {
      MessageBox.error(
        "Só é possível excluir fixação em aprovação. " +
        "Estorne a fixação confirmada antes de excluí-la."
      );
      return;
    }

    const volume = Number(ctx.getProperty("FixationVolume") ?? 0);
    const confirmed = await confirmDialog(
      `Excluir a fixação de ${volume.toLocaleString("pt-BR", { minimumFractionDigits: 3 })} kg? ` +
      "O volume volta para o saldo a fixar.",
      "Excluir Fixação"
    );

    if (!confirmed) {
      return;
    }

    const fixationKey = ctx.getProperty("Key") as string;

    this.setBusy(true);

    // Invoca a action PurchaseContractsPriceFixationDelete pelo ODataModel, no mesmo
    // padrão de criar/estornar/aprovar. A action exclui no servidor; em seguida
    // recarregamos a lista para a linha sumir sem recarregar a rota.
    try {
      const oModel = this.getView().getModel() as ODataModel;
      const action = oModel.bindContext(this.api.purchaseContractsPriceFixationDelete);
      action.setParameter("Key", fixationKey);
      await action.invoke();

      MessageToast.show("Fixação excluída.");
      this.refreshContractTotals();
      this.refreshPriceFixationsList();
    } catch (err) {
      MessageBox.error((err as Error).message || "Erro ao excluir fixação.");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Gera o espelho da fixação selecionada em PDF: comprovante enviado ao produtor
   * confirmando o preço fixado. Só faz sentido para fixação confirmada — o backend
   * recusa as demais, mas checamos antes para dar mensagem melhor que um 400.
   */
  async onPrintPriceFixation() {
    const oTable = this.byId("purchaseContractPriceFixationsTable") as Table;
    const selected = oTable.getSelectedIndex();

    if (selected < 0) {
      MessageBox.alert("Selecione uma fixação para emitir o espelho.");
      return;
    }

    const ctx = oTable.getContextByIndex(selected);

    if ((ctx.getProperty("Status") as string) !== "Confirmed") {
      MessageBox.error(
        "O espelho só é emitido para fixação confirmada — é um comprovante de " +
        "compromisso firmado com o produtor."
      );
      return;
    }

    const key = ctx.getProperty("Key") as string;

    try {
      this.setBusy(true);

      const response = await fetch(`${this.api.priceFixationReport}/${key}/print`, {
        method: "POST",
      });

      if (!response.ok) {
        throw new Error(await response.text() || "Falha ao gerar o espelho de fixação.");
      }

      const blob = await response.blob();
      const fileURL = URL.createObjectURL(blob);
      window.open(fileURL, "_blank");
      setTimeout(() => URL.revokeObjectURL(fileURL), 60000);
    } catch (error) {
      MessageBox.error((error as Error)?.message ?? "Falha ao gerar o espelho de fixação.");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Grava no viewModel os totais do contrato. Porta única: Detail, Aprovação e o refresh pós-ação liam cada um
   * a sua lista de campos e a da Aprovação já tinha esquecido o WashedOutVolume.
   */
  protected applyContractTotals(viewModel: JSONModel, data: PurchaseContractsTotals) {
    viewModel.setProperty("/TotalPrice", data.TotalPrice ?? 0);
    viewModel.setProperty("/TotalTax", data.TotalTax ?? 0);
    viewModel.setProperty("/AvailableVolumeToPricing", data.AvailableVolumeToPricing ?? 0);
    viewModel.setProperty("/FixedVolume", data.FixedVolume ?? 0);
    viewModel.setProperty("/TotalVolume", data.TotalVolume ?? 0);
    viewModel.setProperty("/TotalStandard", data.TotalStandard ?? 0);
    viewModel.setProperty("/TotalShipmentReleases", data.TotalShipmentReleases ?? 0);
    viewModel.setProperty("/TotalAvailableToRelease", data.TotalAvailableToRelease ?? 0);
    viewModel.setProperty("/AvaiableVolume", data.AvaiableVolume ?? 0);
    viewModel.setProperty("/WashedOutVolume", data.WashedOutVolume ?? 0);
  }

  /**
   * Recarrega apenas os TOTAIS do contrato (Total Fixado, Volume fixado, Volume a
   * fixar). Eles não vêm do binding OData do contrato: são carregados à parte, de
   * PurchaseContractsTotals, para o viewModel — então uma mudança nas fixações não
   * os atualiza sozinha.
   *
   * A TABELA de fixações não é recarregada aqui: as operações passam pelo ODataModel
   * (create/delete/bindContext), que já atualiza as linhas. Recarregar a lista à mão
   * poderia atropelar mudanças pendentes do modelo.
   *
   * Os erros são exibidos de propósito: a versão anterior engolia a falha e o usuário
   * ficava vendo número desatualizado sem nenhum aviso de que a atualização falhara.
   */
  protected refreshContractTotals() {
    const ctx = this.getView().getBindingContext() as Context;
    if (!ctx) {
      MessageBox.error(
        "Contrato não está carregado: os saldos podem estar desatualizados. Recarregue a tela."
      );
      return;
    }

    const viewModel = this.getModel("viewModel") as JSONModel;
    const requestModel = new RequestModel({ Key: ctx.getProperty("Key") as string });

    requestModel.post(this.api.purchaseContractsTotals)
      .then((data: PurchaseContractsTotals) => this.applyContractTotals(viewModel, data))
      .fail((err: JQuery.jqXHR) => {
        MessageBox.error(
          this.extractErrorMessage(err, "Falha ao atualizar os saldos do contrato.") +
          " Recarregue a tela para ver os valores corretos."
        );
      });
  }

  /**
   * O backend devolve a mensagem de negócio como texto puro no corpo do 400
   * (BadRequest(ex.Message)), não como JSON — daí o fallback em cascata.
   */
  private extractErrorMessage(err: JQuery.jqXHR, fallback: string): string {
    const json = err.responseJSON as { error?: { message?: string }; message?: string };
    return json?.error?.message ?? json?.message ?? err.responseText ?? fallback;
  }

  onAddQualityParameter() {
    const oTable = this.byId("purchaseContractQualityParameterTable") as Table;
    const oBinding = oTable.getBinding("rows") as ODataListBinding;
    oBinding.create({}, false, true, false);
  }

  onRemoveQualityParameter() {
    const oModel = this.getView().getModel() as ODataModel;
    const oTable = this.byId("purchaseContractQualityParameterTable") as Table;
    const aSelectedIndices = oTable.getSelectedIndices();

    if (aSelectedIndices.length === 0) {
      MessageBox.alert("Selecione um item para remover.");
      return;
    }

    const index = aSelectedIndices[0];

    const oContext = oTable.getContextByIndex(index) as Context;

    void oContext.delete(oModel.getUpdateGroupId());
  }

  async onWithdrawApproval() {
    const oView = this.getView();
    const oContext = oView.getBindingContext() as Context;
    if (!oContext) {
      return;
    }
    const bConfirm = await confirmDialog("Retirar contrato da aprovação ?");
    if (bConfirm) {
    
      const key = oContext.getProperty("Key") as string;
      const sUrl = `${this.api.purchaseContractsWithdrawApproval}`

      this.setBusy(true);

      void jQuery.ajax({
        url: sUrl,
        method: 'POST',
        data: JSON.stringify({Key: key}),
        contentType: 'application/json',
        success: () => { 
          oContext.refresh();
        },
        error: err => {
          this.setBusy(false);
          MessageBox.error((err.responseJSON as { error?: { message?: string } })?.error?.message);
        },
      })
      .done(() => this.setBusy(false))
    }
  }

  async onSendToApproval() {
    const oView = this.getView();
    const oContext = oView.getBindingContext() as Context;
    if (!oContext) {
      return;
    }
    const bConfirm = await confirmDialog("Enviar contrato para aprovação ?");
    if (bConfirm) {
    
      const key = oContext.getProperty("Key") as string;
      const sUrl = `${this.api.purchaseContractsSendToApproval}`

      this.setBusy(true);

      void jQuery.ajax({
        url: sUrl,
        method: 'POST',
        data: JSON.stringify({Key: key}),
        contentType: 'application/json',
        success: () => { 
          oContext.refresh();
        },
        error: err => {
          this.setBusy(false);
          MessageBox.error((err.responseJSON as { error?: { message?: string } })?.error?.message);
        },
      })
      .done(() => this.setBusy(false))
    }
  }

  /** Depois de encerrar ou reabrir: a tela que mostra dados calculados do contrato os relê aqui. */
  protected onContractStatusChanged?(key: string): void;

  async onCloseContract() {
    const oView = this.getView();
    const oContext = oView.getBindingContext() as Context;
    if (!oContext) {
      return;
    }
    const bConfirm = await confirmDialog("Encerrar o contrato ? Após encerrado não será possível movimentá-lo.");
    if (bConfirm) {

      const key = oContext.getProperty("Key") as string;
      const sUrl = `${this.api.purchaseContractsClose}`

      this.setBusy(true);

      void jQuery.ajax({
        url: sUrl,
        method: 'POST',
        data: JSON.stringify({Key: key}),
        contentType: 'application/json',
        success: () => {
          oContext.refresh();
          this.onContractStatusChanged?.(key);
        },
        error: err => {
          this.setBusy(false);
          const message = (err.responseJSON as { error?: { message?: string } })?.error?.message;
          MessageBox.error(message ?? "Erro ao encerrar o contrato.");
        },
      })
      .done(() => this.setBusy(false))
    }
  }

  async onReopenContract() {
    const oView = this.getView();
    const oContext = oView.getBindingContext() as Context;
    if (!oContext) {
      return;
    }
    const bConfirm = await confirmDialog("Reabrir o contrato ? Ele voltará a aceitar movimentação.");
    if (bConfirm) {

      const key = oContext.getProperty("Key") as string;
      const sUrl = `${this.api.purchaseContractsReopen}`

      this.setBusy(true);

      void jQuery.ajax({
        url: sUrl,
        method: 'POST',
        data: JSON.stringify({Key: key}),
        contentType: 'application/json',
        success: () => {
          oContext.refresh();
          this.onContractStatusChanged?.(key);
        },
        error: err => {
          this.setBusy(false);
          const message = (err.responseJSON as { error?: { message?: string } })?.error?.message;
          MessageBox.error(message ?? "Erro ao reabrir o contrato.");
        },
      })
      .done(() => this.setBusy(false))
    }
  }

  /** Abre a Conciliação Fiscal de Compras já filtrada pelo fornecedor, produto e código deste contrato. */
  onOpenFiscalReconciliation(): void {
    const contract = this.getView().getBindingContext()?.getObject() as { CardCode?: string; ItemCode?: string; Code?: string };
    if (!contract?.CardCode || !contract.ItemCode) {
      MessageBox.information("Contrato sem fornecedor ou produto.");
      return;
    }

    this.getRouter().navTo("purchaseFiscalReconciliations", {
      "?query": { cardCode: contract.CardCode, itemCode: contract.ItemCode, contractCode: contract.Code ?? "" },
    });
  }

  /** GAC-1233: o número do romaneio na aba Entregas abre o detalhe dele. */
  onOpenAllocationTransaction(event: Link$PressEvent): void {
    const key = event.getSource().getBindingContext("allocationModel")?.getProperty("StorageTransactionKey") as string;
    if (key) this.navTo("storageTransactionsDetail", { id: key });
  }

  /** GAC-1233: abre o romaneio de compra que baixou o contrato pelo volume da saída de transbordo. */
  onOpenOriginPurchase(event: Link$PressEvent): void {
    const key = event.getSource().getBindingContext("allocationModel")?.getProperty("key") as string;
    if (key) this.navTo("storageTransactionsDetail", { id: key });
  }

  getAllocations(key: string){
    const oView = this.getView();
    const allocationModel = new JSONModel();
    const oModel = this.getModel() as ODataModel;
    const funcImport = oModel.bindContext("/PurchaseContractsGetAllocationsByContract(...)");
    funcImport.setParameter("PurchaseContractKey", key);

    oView.setModel(allocationModel, "allocationModel");
    // Legenda das origens da entrega (GAC-1164): normal x perda de conferência de armazém.
    oView.setModel(new JSONModel(ALLOCATION_ORIGINS), "allocationOrigins");

    this.setBusy(true);
    void funcImport.invoke()
      .then(() => {
        const resultContext = funcImport.getBoundContext();
        const viewModel = this.getModel("allocationModel") as JSONModel
        const result = resultContext.getObject() as {
          allocations?: { OriginPurchaseKeys?: string; OriginPurchaseCodes?: string; OriginPurchases?: unknown }[];
        };
        // GAC-1233: a coluna "Compra original" mostra um link por romaneio de compra de origem.
        (result?.allocations ?? []).forEach((row) => {
          row.OriginPurchases = parseOriginPurchases(row.OriginPurchaseKeys, row.OriginPurchaseCodes);
        });
        viewModel.setData(result);
      })
      .finally(() => this.setBusy(false))
  }

  getAttachments(key: string){
    const oView = this.getView();
    const attachmentsModel = new JSONModel();
    const oModel = this.getModel() as ODataModel;
    const funcImport = oModel.bindContext("/PurchaseContractsAttachmentsListByContract(...)");
    funcImport.setParameter("ContractKey", key);

    oView.setModel(attachmentsModel, "attachmentsModel");

    this.setBusy(true);
    void funcImport.invoke()
      .then(() => {
        const resultContext = funcImport.getBoundContext();
        const viewModel = this.getModel("attachmentsModel") as JSONModel
        viewModel.setData(resultContext.getObject() as object);
      })
      .finally(() => this.setBusy(false))
  }
}
