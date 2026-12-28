import { openPdfReport } from "siagrob1/helpers/PdfReportHelpers";
import PurchaseContractsBaseController from "./PurchaseContractsBaseController";
import Context from "sap/ui/model/odata/v4/Context";
import RequestModel from "siagrob1/model/RequestModel";
import { PurchaseContractsTotals } from "siagrob1/types/PurchaseContractsTotal";
import { PurchaseContractRecalcResult } from "siagrob1/types/PurchaseContractRecalcResult";
import JSONModel from "sap/ui/model/json/JSONModel";
import MessageBox from "sap/m/MessageBox";
import MessageToast from "sap/m/MessageToast";
import { confirmDialog } from "siagrob1/helpers/DialogHelpers";
import { Link$PressEvent } from "sap/m/Link";
import { odataCollection, sendJson } from "siagrob1/helpers/FetchHelpers";
import { FinancialDocumentByContract } from "siagrob1/types/FinancialDocumentByContract";
import { contractFinancialSummary, visibleContractFinancialRows } from "siagrob1/helpers/ContractFinancialSummaryHelpers";
import ContractMarketSection from "siagrob1/helpers/ContractMarketSection";
import FiscalCoverageSection from "siagrob1/helpers/FiscalCoverageSection";
import {
  normalizePurchaseContractSummary, purchaseContractCoverageView, purchaseDeliveryLinks, PurchaseContractCoverageView,
} from "siagrob1/helpers/PurchaseCoverageHelpers";
import ServerRoutes from "siagrob1/model/ServerRoutes";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { Button$PressEvent } from "sap/m/Button";
import Popover from "sap/m/Popover";

type DetailRouteArgs = { id: string; "?query"?: { readonly?: string } };

/**
 * @namespace siagrob1.controller.purchaseContracts
 */
export default class Detail extends PurchaseContractsBaseController {
  /** Seção "Mercado" (só com o módulo ligado); inserida antes de ligar o contrato. */
  private marketSection: ContractMarketSection;

  /** Contrato cuja seção Financeiro a tela mostra; descarta resposta atrasada de outro contrato. */
  private _financialContractKey: string;

  /** Cobertura fiscal da compra (GAC-1226 A1): modelo `coverage`; desligada, só as opções da sessão (nenhuma requisição). */
  private _coverage: FiscalCoverageSection<PurchaseContractCoverageView, ReturnType<typeof normalizePurchaseContractSummary>>;
  private _deliveryLinksPopover?: Popover;

	onInit(): void  {	
    this._coverage = new FiscalCoverageSection(this.getView(), ServerRoutes.purchaseCoverageForContract, purchaseContractCoverageView,
      "Não foi possível ler a cobertura fiscal do contrato", normalizePurchaseContractSummary,
      (options) => ({ ...options, Enabled: options.PurchaseEnabled }));
    this.getView().setModel(new JSONModel({ Code: "", Links: [] }), "deliveryCoverage");
		this.getView().setModel(new JSONModel({ rows: [], summary: contractFinancialSummary([]) }), "contractFinancial");
		this.initContractDrafts();
    this.marketSection = new ContractMarketSection(this.getView(), this.getRouter(), "purchaseContractsDetail");
		this.getRouter().getRoute("purchaseContractsDetail").attachPatternMatched((ev) => {
      // Os argumentos são lidos já: o evento do roteador é reaproveitado depois do disparo.
      const args = ev.getParameter("arguments") as DetailRouteArgs;
      this.marketSection.whenReady(() => this.detailRouteMatched(args));
    });
	}

  /** Encerrar e reabrir mudam a situação das NFs mãe do contrato: a seção relê o resumo. */
  protected onContractStatusChanged(key: string): void {
    void this._coverage.refresh(key);
  }

  /** Botão de linha da entrega: lista as NFs vigentes do romaneio (vínculos do resumo do contrato). */
  async onOpenDeliveryCoverageLinks(ev: Button$PressEvent): Promise<void> {
    const button = ev.getSource();
    const row = button.getBindingContext("allocationModel")?.getObject() as { StorageTransactionKey?: string; StorageTransactionCode?: string };
    if (!row?.StorageTransactionKey) return;

    const summary = (this.getView().getModel("coverage") as JSONModel).getProperty("/Links") as { StorageTransactionKey: string }[];
    (this.getView().getModel("deliveryCoverage") as JSONModel).setData({
      Code: row.StorageTransactionCode ?? "",
      Links: purchaseDeliveryLinks(summary ?? [], row.StorageTransactionKey),
    });
    this._deliveryLinksPopover ??= await DialogHelper.createDialog(
      this, "siagrob1.view.purchaseContracts.fragments.PurchaseContractDeliveryLinksPopover") as unknown as Popover;
    this._deliveryLinksPopover.openBy(button);
  }

  /** Link da tabela "Entrega futura" para o documento da NF mãe. */
  onOpenFutureDeliveryMother(ev: Link$PressEvent): void {
    const key = ev.getSource().getBindingContext("coverage")?.getProperty("MotherKey") as string;
    if (key) this.navTo("purchaseInvoicesDetail", { id: key });
  }

	private detailRouteMatched(args: DetailRouteArgs) {
    this.resetDocNumberMode();
		const id = args.id;
    const uiModel = this.getModel("ui") as JSONModel;

    const viewModel = this.getModel("viewModel") as JSONModel;

		if (id != null) {

      uiModel.setProperty("/editable", false);
      uiModel.setProperty("/typeEditable", false);

      // Modo somente-leitura: acionado por ?readonly=true, usado quando o aprovador
      // abre o contrato a partir da fila de aprovação de fixações. Nenhuma ação sobre
      // o contrato pode ser executada nesse modo.
      uiModel.setProperty("/readonly", args["?query"]?.readonly === "true");

      void this.applyPreContractPrintVisibility();

			const sPath = `/PurchaseContracts(${id})`;
			this.bindElement(sPath);

      this.getAllocations(id);
      void this._coverage.open(id);
      this.getAttachments(id);
      void this.reloadContractDrafts(id);

      void this.refreshStandaloneFlag();
      void this.loadContractFinancial(id);

      const requestModel = new RequestModel({Key: id});
      requestModel.post(this.api.purchaseContractsTotals)
        .then((data: PurchaseContractsTotals) => this.applyContractTotals(viewModel, data));

			return;
		}

	}

  /** Seção "Financeiro" (spec 2026-10-13, títulos firmes): provisórios, firmes e devoluções do contrato. */
  private async loadContractFinancial(contractKey: string): Promise<void> {
    this._financialContractKey = contractKey;
    const model = this.getModel("contractFinancial") as JSONModel;
    model.setData({ rows: [], summary: contractFinancialSummary([]) });

    const result = await sendJson("GET",
      `${this.api.financialDocumentsGetByContract}(ContractType='Purchase',ContractKey=${contractKey})`);
    if (contractKey !== this._financialContractKey) return;

    if (!result.ok) {
      MessageBox.error(result.message);
      return;
    }

    const rows = odataCollection<FinancialDocumentByContract>(result.data);
    model.setData({ rows: visibleContractFinancialRows(rows), summary: contractFinancialSummary(rows) });
  }

  onOpenContractFinancialDocument(ev: Link$PressEvent): void {
    const row = ev.getSource().getBindingContext("contractFinancial").getObject() as FinancialDocumentByContract;
    this.navTo("financialDocumentsDetail", { id: row.Key });
  }

	onEdit() {
    const oContext = this.getView().getBindingContext() as Context
    if (oContext) {
      this.navTo("purchaseContractsEdit", {id: oContext.getProperty("Key") as string });
    }
  }

  async onRecalculateBalance() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    const bConfirm = await confirmDialog("Recalcular o saldo do contrato a partir das alocações ?");
    if (!bConfirm) {
      return;
    }

    const key = oContext.getProperty("Key") as string;
    const viewModel = this.getModel("viewModel") as JSONModel;

    this.setBusy(true);

    void jQuery.ajax({
      url: `${this.api.purchaseContractsRecalculateBalance}`,
      method: "POST",
      data: JSON.stringify({ Key: key }),
      contentType: "application/json",
      success: (data: PurchaseContractRecalcResult) => {
        viewModel.setProperty("/AvaiableVolume", data.NewAvaiableVolume ?? 0);

        const fmt = (v: number) =>
          Number(v ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

        if (data.Changed) {
          MessageBox.information(
            `Saldo recalculado.\n\n` +
            `Alocado: ${fmt(data.PreviousAllocatedVolume)} → ${fmt(data.NewAllocatedVolume)}\n` +
            `Disponível: ${fmt(data.PreviousAvaiableVolume)} → ${fmt(data.NewAvaiableVolume)}`
          );
        } else {
          MessageToast.show("Saldo já estava correto.");
        }

        oContext.refresh();
      },
      error: err => {
        this.setBusy(false);
        const message = (err.responseJSON as { error?: { message?: string } })?.error?.message;
        MessageBox.error(message ?? "Erro ao recalcular o saldo.");
      },
    })
    .done(() => this.setBusy(false));
  }

  /**
   * O pré-contrato é uma personalização do cliente Yokotobi e lê campos que só existem
   * no banco do SAP Business One, então o botão só aparece em SAPB1 — o backend recusa
   * a impressão nos demais modos. Inicializar como `false` evita a armadilha do `visible`
   * com binding indefinido, que valeria true e exibiria o botão até a resposta chegar.
   */
  private async applyPreContractPrintVisibility() {
    const uiModel = this.getModel("ui") as JSONModel;
    uiModel.setProperty("/preContractPrintVisible", false);

    const systemInfo = await this.getSystemInfo();
    uiModel.setProperty("/preContractPrintVisible", systemInfo?.erp === "SAPB1");
  }

  /**
   * Gera o pré-contrato de compra em PDF, documento preliminar encaminhado ao
   * departamento jurídico para a confecção do contrato definitivo.
   */
  async onPrintPreContract() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    const key = oContext.getProperty("Key") as string;

    try {
      this.setBusy(true);

      const response = await fetch(`${this.api.prePurchaseContractReport}/${key}/print`, {
        method: "POST",
      });

      if (!response.ok) {
        throw new Error(await response.text() || "Falha ao gerar o pré-contrato.");
      }

      const blob = await response.blob();
      const fileURL = URL.createObjectURL(blob);
      window.open(fileURL, "_blank");
      setTimeout(() => URL.revokeObjectURL(fileURL), 60000);
    } catch (error) {
      MessageBox.error((error as Error)?.message ?? "Falha ao gerar o pré-contrato.");
    } finally {
      this.setBusy(false);
    }
  }

  /** Extrato do contrato (equivalente ao AGRR062A do Protheus) em nova aba. */
  async onPrintContractStatement() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    try {
      this.setBusy(true);
      await openPdfReport(`${this.api.contractStatementReport}/purchase/${oContext.getProperty("Key") as string}/print`, {});
    } catch (error) {
      MessageBox.error((error as Error)?.message ?? "Falha ao gerar o extrato do contrato.");
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Extrato com Lotes (GAC-1198): o extrato do contrato precedido do detalhado dos lotes de
   * armazenagem que chegaram ao contrato por transferência de titularidade.
   */
  async onPrintContractLotStatement() {
    const oContext = this.getView().getBindingContext() as Context;
    if (!oContext) {
      return;
    }

    try {
      this.setBusy(true);
      await openPdfReport(`${this.api.contractStatementReport}/purchase/${oContext.getProperty("Key") as string}/lots/print`, {});
    } catch (error) {
      MessageBox.error((error as Error)?.message ?? "Falha ao gerar o extrato do contrato com lotes.");
    } finally {
      this.setBusy(false);
    }
  }
}
