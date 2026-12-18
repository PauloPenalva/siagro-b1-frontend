import { ListItemBase$PressEvent } from "sap/m/ListItemBase";
import List from "sap/m/List";
import { ListBase$UpdateFinishedEvent } from "sap/m/ListBase";
import JSONModel from "sap/ui/model/json/JSONModel";
import Sorter from "sap/ui/model/Sorter";
import Context from "sap/ui/model/odata/v4/Context";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import ODataModel from "sap/ui/model/odata/v4/ODataModel";
import formatter from "siagrob1/model/formatter";
import { BaseController } from "./BaseController";
import { localIsoDate } from "siagrob1/helpers/DateHelpers";
import CustomListItem from "sap/m/CustomListItem";
import { requestFiscalCoverageOptions } from "siagrob1/helpers/FiscalCoverageHelpers";
import { ADVANCE_LANE_ID, PanelLane, laneFilter, panelLanes } from "siagrob1/helpers/ShipmentLoadPanelHelpers";

/**
 * Painel diário das cargas.
 *
 * Somente leitura: a situação é derivada do saldo faturado, então não há o que gravar ao mover
 * um cartão. Clicar abre o detalhe da carga, onde as ações existem.
 *
 * @namespace siagrob1.controller.shipmentLoads
 */
export default class Panel extends BaseController {

  formatter = formatter;

  private _branchesLoaded = false;

  onInit(): void {
    this.getView().setModel(new JSONModel([]), "branches");
    this.getView().setModel(new JSONModel({
      date: localIsoDate(new Date()),
      branchCode: "",
      advanceLaneVisible: false,
    }), "panel");

    this.getRouter().getRoute("shipmentLoadsPanel")
      .attachPatternMatched(() => {
        // this.getModel() só resolve o OData model depois que a rota casa.
        if (!this._branchesLoaded) {
          this._branchesLoaded = true;
          void this.loadBranches();
        }
        void this.refreshLanes();
      });
  }

  /**
   * GAC-1226: a raia Faturada antecipada só com a cobertura fiscal ligada (opções lidas uma vez por sessão). Desligada ou
   * STANDALONE, a raia some e a lista dela fica sem binding: nenhuma consulta a mais por atualização.
   */
  private async refreshLanes(): Promise<void> {
    const options = await requestFiscalCoverageOptions();
    (this.getModel("panel") as JSONModel).setProperty("/advanceLaneVisible", options.Enabled === true);
    this.applyFilters(panelLanes(options.Enabled));
  }

  /**
   * JSONModel estático em vez de bind direto em `/Branchs`: mesmo motivo documentado no
   * controller da Montagem de Carga — a FilterBar/Select com binding suspenso estoura
   * "Cannot resume a not suspended binding" no segundo render.
   */
  private async loadBranches(): Promise<void> {
    const oModel = this.getModel() as ODataModel;
    const contexts = await oModel.bindList("/Branchs", undefined, [new Sorter("Code")])
      .requestContexts(0, 100);
    const branches = contexts.map(ctx => ctx.getObject() as { Code: string; ShortName: string });
    (this.getView().getModel("branches") as JSONModel).setData(branches);
  }

  onFilterChange(): void {
    void this.refreshLanes();
  }

  onRefresh(): void {
    void this.refreshLanes();
  }

  /** Uma raia, um `$filter` (laneFilter). */
  private applyFilters(lanes: PanelLane[]): void {
    const panel = (this.getModel("panel") as JSONModel).getData() as {
      date?: string, branchCode?: string,
    };

    lanes.forEach((lane) => {
      const list = this.byId(lane.id) as List;
      const filter = laneFilter(lane.status, panel.date, panel.branchCode);
      const binding = list?.getBinding("items") as ODataListBinding;

      if (!binding) {
        // A raia antecipada nasce sem binding no XML: criado aqui, já com o filtro, na primeira vez com a cobertura ligada.
        if (lane.id === ADVANCE_LANE_ID) this.bindAdvanceLane(list, filter);
        return;
      }

      binding.changeParameters({ $filter: filter });
      binding.refresh();
    });
  }

  private bindAdvanceLane(list: List, filter: string): void {
    const template = this.byId("advanceLaneTemplate") as CustomListItem;
    if (!list || !template) return;

    list.bindItems({
      path: "/ShipmentLoads",
      parameters: { $orderby: "Code", $filter: filter },
      template: template.clone(),
    });
  }

  /**
   * Atualiza o contador do cabeçalho da raia.
   *
   * Vem do evento da lista, e não de um `requestContexts` logo após o `refresh()`: o refresh é
   * assíncrono, então ler o binding na sequência devolve o estado ANTERIOR — na primeira carga,
   * zero. O sintoma era um painel com cartões e todas as raias marcando "(0)".
   */
  onLaneUpdated(ev: ListBase$UpdateFinishedEvent): void {
    const lane = panelLanes(true).find(l => ev.getSource().getId().endsWith(`--${l.id}`));

    if (!lane) return;

    (this.getModel("panel") as JSONModel)
      .setProperty(`/${lane.count}`, ev.getParameter("total"));
  }

  onOpenLoad(ev: ListItemBase$PressEvent): void {
    const ctx = ev.getSource().getBindingContext() as Context;
    this.navTo("shipmentLoadsDetail", { id: ctx.getProperty("Key") as string });
  }
}
