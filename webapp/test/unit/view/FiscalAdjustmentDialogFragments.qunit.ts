import Fragment from "sap/ui/core/Fragment";
import Control from "sap/ui/core/Control";
import FormElement from "sap/ui/layout/form/FormElement";
import JSONModel from "sap/ui/model/json/JSONModel";

// GAC-1226 parte B (R-1): um controle que não é IFormContent (ex.: HBox) dentro de um FormElement com ColumnLayout só
// falha ao renderizar, e aí o diálogo não abre. O Fragment.load não acusa: o teste confere cada campo dos FormElements.
QUnit.module("Diálogos de ajuste fiscal - só conteúdo válido de Form");

const dialogs = [
	{ name: "siagrob1.view.salesFiscalAdjustments.fragments.CustomerReturnDialog", model: "customerReturn" },
	{ name: "siagrob1.view.salesFiscalAdjustments.fragments.AccountingAdjustmentDialog", model: "accountingAdjustment" }
];

dialogs.forEach(({ name, model }) => {
	QUnit.test(`${name}: todo campo de FormElement é IFormContent`, function (assert) {
		const done = assert.async();
		void Fragment.load({ name, controller: {} }).then(loaded => {
			const root: Control = Array.isArray(loaded) ? loaded[0] : loaded;
			root.setModel(new JSONModel({ Search: {} }), model);
			const elements = root.findAggregatedObjects(true, o => o.isA("sap.ui.layout.form.FormElement")) as FormElement[];
			assert.ok(elements.length > 0, "há FormElements");
			const invalid = elements
				.flatMap(e => e.getFields())
				.map(f => ({ name: f.getMetadata().getName(), valid: f.isA("sap.ui.core.IFormContent") }))
				.filter(f => !f.valid)
				.map(f => f.name);
			assert.deepEqual(invalid, [], "nenhum campo inválido");
			root.destroy();
			done();
		});
	});
});
