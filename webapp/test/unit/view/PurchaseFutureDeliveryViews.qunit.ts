import { futureDeliveryRoleText } from "siagrob1/helpers/PurchaseFutureDeliveryHelpers";

/** GAC-1226 parte B: o que so existe no XML do formulario e do value help da NF mae. */
QUnit.module("Entrega futura na compra - views");

function xmlTest(name: string, path: string, check: (assert: Assert, elements: (tag: string) => Element[], xml: string) => void): void {
	QUnit.test(name, function (assert) {
		const done = assert.async();
		void fetch(sap.ui.require.toUrl(path)).then(r => r.text()).then(xml => {
			const document = new DOMParser().parseFromString(xml, "application/xml");
			check(assert, tag => Array.from(document.getElementsByTagNameNS("*", tag)), xml);
		}).catch((e: Error) => assert.ok(false, e?.message)).finally(done);
	});
}

xmlTest("seletor do papel: itens estaticos, sem selecao forcada e travado no confirmado",
	"siagrob1/view/purchaseInvoices/fragments/Form.fragment.xml", (assert, elements) => {
		const select = elements("Select").find(s => s.getAttribute("change") === ".onFutureDeliveryRoleChange");
		const items = Array.from(select?.getElementsByTagNameNS("*", "Item") ?? []);

		assert.strictEqual(select?.getAttribute("selectedKey"), "{path: 'FutureDeliveryRole', targetType: 'any'}");
		assert.strictEqual(select?.getAttribute("forceSelection"), "false");
		assert.ok(select?.getAttribute("editable")?.includes("${path: 'InvoiceStatus', targetType: 'any'} !== 'Confirmed'"));
		assert.deepEqual(items.map(i => i.getAttribute("key")), ["None", "Mother", "Remittance"]);
		for (const item of items) {
			assert.strictEqual(item.getAttribute("text"), futureDeliveryRoleText(item.getAttribute("key")));
		}

		const mother = elements("Input").find(i => i.getAttribute("valueHelpRequest") === ".openFutureDeliveryMotherValueHelp");
		assert.ok(mother?.getAttribute("value")?.includes("path: 'PurchaseInvoiceOriginKey', targetType: 'any'"), "chave no $select");
		assert.ok(mother?.getAttribute("editable")?.includes("!== 'Confirmed'"));
	});

xmlTest("value help da NF mae: maes confirmadas",
	"siagrob1/dialogs/fragments/FutureDeliveryMothersSelectDialog.fragment.xml", (assert, elements, xml) => {
		assert.strictEqual(elements("TableSelectDialog").length, 1, "XML valido");
		assert.ok(xml.includes("FutureDeliveryRole eq \\'Mother\\' and InvoiceStatus eq \\'Confirmed\\'"));
		for (const property of ["TaxDocumentNumber", "TaxDocumentSeries", "IssueDate", "TotalDocumentValue"]) {
			assert.ok(xml.includes(property), property);
		}
	});
