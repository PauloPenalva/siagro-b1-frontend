import InstanceManager from "sap/m/InstanceManager";
import TableSelectDialog from "sap/m/TableSelectDialog";
import EventProvider from "sap/ui/base/EventProvider";
import UIComponent from "sap/ui/core/UIComponent";
import Controller from "sap/ui/core/mvc/Controller";
import View from "sap/ui/core/mvc/View";
import XMLView from "sap/ui/core/mvc/XMLView";
import Router from "sap/ui/core/routing/Router";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import ListBinding from "sap/ui/model/ListBinding";
import JSONModel from "sap/ui/model/json/JSONModel";
import Context from "sap/ui/model/odata/v4/Context";
import DialogHelper from "siagrob1/dialogs/DialogHelper";

const DIALOG = "FutureDeliveryMothersSelectDialog";

/** Roteador de mentira: so o evento que antecede a troca de rota. */
class FakeRouter extends EventProvider {
	attachBeforeRouteMatched(handler: () => void): this {
		return this.attachEvent("beforeRouteMatched", handler);
	}

	detachBeforeRouteMatched(handler: () => void): this {
		return this.detachEvent("beforeRouteMatched", handler);
	}

	navigate(): void {
		this.fireEvent("beforeRouteMatched");
	}
}

const originalGetRouterFor = UIComponent.getRouterFor.bind(UIComponent);
let router: FakeRouter;
let view: View;
let controller: Controller;

const pause = (ms: number): Promise<string> => new Promise(resolve => setTimeout(() => resolve("sem resposta"), ms));

async function until(condition: () => boolean): Promise<void> {
	for (let i = 0; i < 100 && !condition(); i++) {
		await pause(20);
	}
}

const currentDialog = (): TableSelectDialog => view.getDependents()[0] as TableSelectDialog;

const items = (dialog: TableSelectDialog): ListBinding => dialog.getBinding("items") as ListBinding;

const openMothers = (cardCode: string): Promise<Context | undefined> =>
	DialogHelper.openTableSelectDialog(controller, DIALOG, ["TaxDocumentNumber"], [new Filter("CardCode", FilterOperator.EQ, cardCode)]);

function asyncTest(name: string, body: (assert: Assert) => Promise<void>): void {
	QUnit.test(name, function (assert) {
		const done = assert.async();
		void body(assert).catch((e: Error) => assert.ok(false, e?.message)).finally(done);
	});
}

QUnit.module("DialogHelper - value help aberto na navegacao", {
	beforeEach: function (assert) {
		const done = assert.async();
		router = new FakeRouter();
		UIComponent.getRouterFor = () => router as unknown as Router;
		void XMLView.create({ definition: '<mvc:View xmlns:mvc="sap.ui.core.mvc"/>' }).then(created => {
			view = created;
			view.setModel(new JSONModel({ PurchaseInvoices: [{ CardCode: "F1", TaxDocumentNumber: "1" }, { CardCode: "F2", TaxDocumentNumber: "2" }] }));
			controller = { getView: () => view } as unknown as Controller;
		}).finally(done);
	},
	afterEach: () => {
		UIComponent.getRouterFor = originalGetRouterFor;
		view.destroy();
	},
});

// Voltar tira a view da pagina e o UI5 refaz a lista sem o filtro do emitente: o dialogo nao pode sobreviver a troca de rota.
asyncTest("a troca de rota fecha o dialogo e responde como cancelado", async (assert) => {
	assert.expect(5);
	const pending = openMothers("F1");
	await until(() => InstanceManager.hasOpenDialog());
	const first = currentDialog();
	assert.strictEqual(items(first).getLength(), 1, "so as maes do emitente");

	router.navigate();
	assert.strictEqual(await Promise.race([pending, pause(1000)]), undefined, "responde sem escolha");
	assert.ok(first.isDestroyed(), "nao fica dialogo para voltar com a lista sem filtro");
	assert.notOk(InstanceManager.hasOpenDialog(), "nada aberto por cima da outra tela");

	const again = openMothers("F2");
	await until(() => InstanceManager.hasOpenDialog());
	assert.strictEqual((items(currentDialog()).getContexts(0, 5)[0].getObject() as { CardCode: string }).CardCode, "F2",
		"a abertura seguinte nasce com o filtro dela");
	currentDialog().fireCancel();
	await again;
});

asyncTest("cancelado, a navegacao seguinte nao mexe no dialogo reaproveitado", async (assert) => {
	assert.expect(3);
	const pending = openMothers("F1");
	await until(() => InstanceManager.hasOpenDialog());
	const dialog = currentDialog();
	dialog.fireCancel();
	assert.strictEqual(await pending, undefined);
	assert.notOk(router.hasListeners("beforeRouteMatched"), "ouvinte solto junto com os do dialogo");
	router.navigate();
	assert.notOk(dialog.isDestroyed());
});
