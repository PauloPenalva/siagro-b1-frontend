import { Link$PressEvent } from "sap/m/Link";
import MessageBox from "sap/m/MessageBox";
import JSONModel from "sap/ui/model/json/JSONModel";
import Context from "sap/ui/model/odata/v4/Context";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import Table from "sap/ui/table/Table";
import BaseController from "siagrob1/controller/BaseController";
import formatter from "siagrob1/model/formatter";
import MessageToast from "sap/m/MessageToast";
import {
	isIgnoredLegacyNfeNumber, legacyNfeFileActions, legacyNfeFileTooltip, LEGACY_NFE_NOTICE, legacyNfeListFilter, legacyNfeStatusState, legacyNfeStatusText, LegacyNfeFilterData,
} from "siagrob1/helpers/LegacyNfeHelpers";

/**
 * Histórico de NF-e do sistema legado: lista somente leitura (sem incluir, editar nem excluir).
 * @namespace siagrob1.controller.legacyNfes
 */
export default class Main extends BaseController {
	formatter = formatter;

	statusText = legacyNfeStatusText;

	statusState = legacyNfeStatusState;

	xmlIcon = (hasXml: boolean): string => (legacyNfeFileActions(hasXml).xml ? "sap-icon://accept" : "sap-icon://less");

	xmlTooltip = (hasXml: boolean): string => legacyNfeFileTooltip(hasXml, "XML disponível");

	onInit(): void {
		this.resetFilters();
		this.getView().setModel(new JSONModel({ notice: LEGACY_NFE_NOTICE }), "view");
		this.getRouter().getRoute("legacyNfes").attachPatternMatched(() => this.applyFilters());
	}

	private resetFilters(): void {
		this.getView().setModel(new JSONModel({ Status: [] as string[] }), "filter");
	}

	onClearFilters(): void {
		this.resetFilters();
		this.applyFilters();
	}

	onSearch(): void {
		this.applyFilters();
	}

	onRefresh(): void {
		(this.byId("tableLegacyNfes").getBinding("rows") as ODataListBinding).refresh();
	}

	private applyFilters(): void {
		const binding = this.byId("tableLegacyNfes").getBinding("rows") as ODataListBinding;
		const data = (this.getModel("filter") as JSONModel).getData() as LegacyNfeFilterData;
		if (isIgnoredLegacyNfeNumber(data.Number)) {
			MessageToast.show("O número deve ter apenas dígitos; o filtro de número foi ignorado.");
		}
		binding.changeParameters({ $filter: legacyNfeListFilter(data) });
	}

	onOpenLink(ev: Link$PressEvent): void {
		const ctx = ev.getSource().getBindingContext() as Context;
		this.navTo("legacyNfesDetail", { id: ctx.getProperty("Key") as string });
	}

	onDetail(): void {
		const table = this.byId("tableLegacyNfes") as Table;
		const index = table.getSelectedIndex();
		if (index < 0) {
			MessageBox.warning("Selecione um registro.");
			return;
		}
		this.navTo("legacyNfesDetail", { id: table.getContextByIndex(index).getProperty("Key") as string });
	}
}
