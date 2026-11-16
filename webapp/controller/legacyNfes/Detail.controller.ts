import MessageBox from "sap/m/MessageBox";
import Table from "sap/m/Table";
import ColumnListItem from "sap/m/ColumnListItem";
import { Route$MatchedEvent } from "sap/ui/core/routing/Route";
import JSONModel from "sap/ui/model/json/JSONModel";
import Sorter from "sap/ui/model/Sorter";
import Context from "sap/ui/model/odata/v4/Context";
import BaseController from "siagrob1/controller/BaseController";
import { openAttachmentViewer } from "siagrob1/dialogs/AttachmentViewer";
import { readErrorMessage } from "siagrob1/helpers/FetchHelpers";
import { danfeViewerOptions } from "siagrob1/helpers/NfeHelpers";
import {
	LEGACY_NFE_NOTICE, legacyNfeEventText, legacyNfeFileActions, legacyNfeFileTooltip, legacyNfeStatusState, legacyNfeStatusText,
} from "siagrob1/helpers/LegacyNfeHelpers";
import formatter from "siagrob1/model/formatter";
import ServerRoutes from "siagrob1/model/ServerRoutes";

/**
 * Detalhe somente leitura de uma NF-e do legado: cabeçalho, itens e eventos.
 * Itens e eventos têm rotas próprias (a lista proíbe $expand), por isso as tabelas são ligadas aqui.
 * @namespace siagrob1.controller.legacyNfes
 */
export default class Detail extends BaseController {
	formatter = formatter;

	statusText = legacyNfeStatusText;

	statusState = legacyNfeStatusState;

	eventText = legacyNfeEventText;

	/** DANFE e XML dependem do mesmo helper testado (fonte única da regra). */
	filesEnabled = (hasXml: boolean): boolean => legacyNfeFileActions(hasXml).xml;

	danfeTooltip = (hasXml: boolean): string => legacyNfeFileTooltip(hasXml, "Abrir o DANFE");

	xmlTooltip = (hasXml: boolean): string => legacyNfeFileTooltip(hasXml, "Baixar o XML");

	onInit(): void {
		this.getView().setModel(new JSONModel({ notice: LEGACY_NFE_NOTICE }), "view");
		// Os templates saem das tabelas já aqui: enquanto ficam como filhos estáticos, o `{Description}`
		// resolveria contra o contexto da NF-e (leitura de /LegacyNfes(...)/Description = 404).
		["itemsTable", "eventsTable"].forEach((id) => this.detachTemplate(id));
		this.getRouter().getRoute("legacyNfesDetail").attachPatternMatched((ev) => this.routeMatched(ev));
	}

	private routeMatched(ev: Route$MatchedEvent): void {
		const { id } = ev.getParameter("arguments") as { id: string };
		// Sem Xml no $select: o autoExpandSelect só pede o que as views ligam.
		this.getView().bindElement({ path: `/LegacyNfes(${id})` });
		this.bindChild("itemsTable", `/LegacyNfes(${id})/Items`, "LineNumber");
		this.bindChild("eventsTable", `/LegacyNfes(${id})/Events`, "Sequence");
	}

	private readonly templates = new Map<string, ColumnListItem>();

	private detachTemplate(tableId: string): void {
		const table = this.byId(tableId) as Table;
		const template = table.getItems()[0] as ColumnListItem;
		table.removeItem(template);
		this.templates.set(tableId, template);
	}

	private bindChild(tableId: string, path: string, sortBy: string): void {
		(this.byId(tableId) as Table).bindItems({
			path, template: this.templates.get(tableId), templateShareable: true, sorter: new Sorter(sortBy),
		});
	}

	private context(): Context {
		return this.getView().getBindingContext() as Context;
	}

	private canUseFiles(ctx: Context): boolean {
		const actions = legacyNfeFileActions(ctx?.getProperty("HasXml") as boolean);
		return actions.danfe && actions.xml;
	}

	async onDanfe(): Promise<void> {
		const ctx = this.context();
		if (!ctx || !this.canUseFiles(ctx)) {
			return;
		}
		await openAttachmentViewer({
			url: `${ServerRoutes.legacyNfeDanfeReport}/${ctx.getProperty("Key") as string}/print`,
			method: "POST",
			errorMessage: "Falha ao gerar o DANFE.",
			...danfeViewerOptions({
				ChaveNFe: ctx.getProperty("AccessKey") as string,
				TaxDocumentNumber: String(ctx.getProperty("Number") ?? ""),
				TaxDocumentSeries: String(ctx.getProperty("Series") ?? ""),
			}),
		});
	}

	async onXml(): Promise<void> {
		const ctx = this.context();
		if (!ctx || !this.canUseFiles(ctx)) {
			return;
		}
		this.setBusy(true);
		try {
			const response = await fetch(`${ServerRoutes.legacyNfes}(${ctx.getProperty("Key") as string})/Xml`);
			if (!response.ok) {
				throw new Error((await readErrorMessage(response)) || "Falha ao baixar o XML.");
			}
			const link = document.createElement("a");
			link.href = URL.createObjectURL(await response.blob());
			link.download = `${(ctx.getProperty("AccessKey") as string) || "nfe"}.xml`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 60000);
		} catch (error) {
			MessageBox.error((error as Error)?.message || "Falha ao baixar o XML.");
		} finally {
			this.setBusy(false);
		}
	}
}
