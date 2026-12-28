import MessageBox from "sap/m/MessageBox";
import Control from "sap/ui/core/Control";
import Fragment from "sap/ui/core/Fragment";
import Controller from "sap/ui/core/mvc/Controller";
import JSONModel from "sap/ui/model/json/JSONModel";
import ContractDetail from "siagrob1/controller/purchaseContracts/Detail.controller";
import Detail from "siagrob1/controller/purchaseInvoices/Detail.controller";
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

xmlTest("bloco do detalhe: botoes, quadro e remessas da mae",
	"siagrob1/view/purchaseInvoices/fragments/PurchaseInvoiceFutureDelivery.fragment.xml", (assert, elements) => {
		assert.strictEqual(elements("parsererror").length, 0, "XML valido");
		const buttons = elements("Button");
		assert.deepEqual(buttons.map(b => b.getAttribute("press")), [".onMarkAsFutureDeliveryMother", ".onCloseRemittancesOpen",
			".onReopenRemittances", ".onInformFutureDeliveryMother"]);
		for (const button of buttons) {
			assert.ok(button.getAttribute("visible")?.includes("coverage>/CanManage"), button.getAttribute("text"));
		}
		const items = elements("Table").map(t => t.getAttribute("items"));
		assert.deepEqual(items, ["{coverage>/FutureDelivery/Board}", "{coverage>/FutureDelivery/Lines}", "{coverage>/FutureDelivery/Remittances}"]);
	});

xmlTest("dialogo de vinculo: faixa de aviso quando a NF mae nao pode ser lida",
	"siagrob1/view/purchaseInvoices/fragments/PurchaseCoverageLinkDialog.fragment.xml", (assert, elements) => {
		const strip = elements("MessageStrip").find(s => s.getAttribute("text") === "{purchaseCoverageLink>/MotherWarning}");
		assert.strictEqual(strip?.getAttribute("type"), "Warning");
	});

xmlTest("dialogo de encerrar remessas pede motivo de ate 500 caracteres",
	"siagrob1/view/purchaseInvoices/fragments/CloseRemittancesDialog.fragment.xml", (assert, elements) => {
		const [reason] = elements("TextArea");
		assert.strictEqual(reason?.getAttribute("maxLength"), "500");
		assert.strictEqual(reason?.getAttribute("required"), "true");
	});

xmlTest("caixa: filtro multi pelos papeis, com os rotulos da coluna",
	"siagrob1/view/sapReceivedDfes/Main.view.xml", (assert, elements) => {
		const box = elements("MultiComboBox").find(b => b.getAttribute("selectedKeys") === "{filter>/FutureDeliveryRoles}");
		const items = Array.from(box?.getElementsByTagNameNS("*", "Item") ?? []);
		assert.deepEqual(items.map(i => [i.getAttribute("key"), i.getAttribute("text")]),
			["None", "Mother", "Remittance"].map(role => [role, futureDeliveryRoleText(role)]));
	});

xmlTest("contrato: tabela Entrega futura so com lista nao vazia",
	"siagrob1/view/purchaseContracts/fragments/PurchaseContractFiscalCoverage.fragment.xml", (assert, elements) => {
		const table = elements("Table").find(t => t.getAttribute("items") === "{coverage>/FutureDeliveries}");
		assert.ok(table?.getAttribute("visible")?.includes("${coverage>/FutureDeliveries}.length > 0"));
	});

function asyncTest(name: string, body: (assert: Assert) => Promise<void>): void {
	QUnit.test(name, function (assert) {
		const done = assert.async();
		void body(assert).catch((e: Error) => assert.ok(false, e?.message)).finally(done);
	});
}

asyncTest("fragmentos carregam: controles, propriedades e formatters conhecidos", async (assert) => {
	assert.expect(4);
	for (const name of ["purchaseInvoices.fragments.PurchaseInvoiceFutureDelivery", "purchaseInvoices.fragments.CloseRemittancesDialog",
		"purchaseInvoices.fragments.PurchaseCoverageLinkDialog", "purchaseContracts.fragments.PurchaseContractFiscalCoverage"]) {
		const control = await Fragment.load({ id: `fd-${name}`, name: `siagrob1.view.${name}`, controller: new Controller("fd") }) as Control;
		assert.ok(control, name);
		control.destroy();
	}
});

xmlTest("dialogo de vinculo: escolher o contrato dispara o evento do sap.m.Select (change)",
	"siagrob1/view/purchaseInvoices/fragments/PurchaseCoverageLinkDialog.fragment.xml", (assert, elements) => {
		const select = elements("Select").find(s => s.getAttribute("id") === "purchaseCoverageContractSelect");
		assert.strictEqual(select?.getAttribute("change"), ".onPurchaseCoverageContractChange");
		assert.notOk(select?.hasAttribute("selectionChange"), "evento que o controle nao tem");
	});

xmlTest("formulario: o rotulo NF mae aponta para o campo dentro do HBox",
	"siagrob1/view/purchaseInvoices/fragments/Form.fragment.xml", (assert, elements) => {
		const label = elements("Label").find(l => l.getAttribute("text") === "NF mãe");
		const input = elements("Input").find(i => i.getAttribute("valueHelpRequest") === ".openFutureDeliveryMotherValueHelp");
		assert.ok(input?.getAttribute("id"), "campo com id");
		assert.strictEqual(label?.getAttribute("labelFor"), input?.getAttribute("id"));
	});

xmlTest("caixa: filtro e coluna Entrega futura so com a cobertura de compra ligada",
	"siagrob1/view/sapReceivedDfes/Main.view.xml", (assert, elements) => {
		const filter = elements("FilterGroupItem").find(f => f.getAttribute("name") === "futureDelivery");
		const column = elements("Column").find(c => Array.from(c.getElementsByTagNameNS("*", "Label"))
			.some(l => l.getAttribute("text") === "Entrega futura"));
		assert.strictEqual(filter?.getAttribute("visible"), "{view>/enabled}");
		assert.strictEqual(column?.getAttribute("visible"), "{view>/enabled}");
	});

/** Colunas que ficam na linha com a tabela nessa largura (as outras descem para o pop-in), em rem. */
function inlineRem(table: Element, tablePx: number): number {
	return Array.from(table.getElementsByTagNameNS("*", "Column"))
		.filter(c => c.getAttribute("demandPopin") !== "true" || parseFloat(c.getAttribute("minScreenWidth")) <= tablePx)
		.reduce((sum, c) => sum + parseFloat(c.getAttribute("width")), 0);
}

for (const [id, path] of [
	["purchaseCoverageLinesTable", "purchaseInvoices/fragments/PurchaseInvoiceFiscalCoverage"],
	["futureDeliveryLinesTable", "purchaseInvoices/fragments/PurchaseInvoiceFutureDelivery"],
	["purchaseContractFutureDeliveryTable", "purchaseContracts/fragments/PurchaseContractFiscalCoverage"],
]) {
	xmlTest(`${id}: as colunas cabem na largura da tabela`, `siagrob1/view/${path}.fragment.xml`, (assert, elements) => {
		const table = elements("Table").find(t => t.getAttribute("id") === id);
		assert.strictEqual(table.getAttribute("contextualWidth"), "Auto", "mede a tabela, nao a janela (menu aberto)");
		for (const px of [1500, 1400, 1250, 1100, 1000, 900, 800]) {
			assert.ok(inlineRem(table, px) * 16 <= px, `${px}px: ${inlineRem(table, px)}rem`);
		}
	});
}

type ContractInternals = { onCloseContract(): Promise<void>; onReopenContract(): Promise<void> };

asyncTest("contrato: encerrar e reabrir releem a cobertura; recusado, nao", async (assert) => {
	assert.expect(3);
	const calls: string[] = [];
	const original = { confirm: MessageBox.confirm.bind(MessageBox),
		error: MessageBox.error.bind(MessageBox), ajax: jQuery.ajax.bind(jQuery) };
	let refuse = false;
	const ctx = { getProperty: () => "c1", refresh: () => calls.push("contrato") };
	const controller = Object.assign(Object.create(ContractDetail.prototype) as ContractInternals, {
		getView: () => ({ getBindingContext: () => ctx }),
		setBusy: (): void => undefined,
		api: { purchaseContractsClose: "/close", purchaseContractsReopen: "/reopen" },
		_coverage: { refresh: (key: string) => { calls.push(`cobertura ${key}`); return Promise.resolve(); } },
	});
	try {
		MessageBox.confirm = (_message, options) => (options as { onClose: (action: string) => void }).onClose("YES");
		MessageBox.error = (): void => undefined;
		jQuery.ajax = ((settings: { url: string; success: () => void; error: (e: object) => void }) => {
			if (refuse) {
				settings.error({});
			} else {
				settings.success();
			}
			return { done: (): void => undefined };
		}) as unknown as typeof jQuery.ajax;

		await controller.onCloseContract();
		assert.deepEqual(calls.splice(0), ["contrato", "cobertura c1"], "encerrar");
		await controller.onReopenContract();
		assert.deepEqual(calls.splice(0), ["contrato", "cobertura c1"], "reabrir");
		refuse = true;
		await controller.onCloseContract();
		assert.deepEqual(calls, [], "recusado");
	} finally {
		MessageBox.confirm = original.confirm;
		MessageBox.error = original.error;
		jQuery.ajax = original.ajax;
	}
});

type DetailInternals = { onCloseRemittancesConfirm(): Promise<void> };

/** Detalhe de mentira com os metodos reais: guarda o que foi chamado no modelo OData. */
function closeRemittances(reason: string, invoke: () => Promise<void>) {
	const calls: unknown[] = [];
	const model = new JSONModel({ Reason: reason, Touched: false, Busy: false });
	const ctx = {
		getModel: () => ({
			bindContext: (path: string, context: unknown) => {
				calls.push(["bind", path, context === ctx]);
				return { setParameter: (name: string, value: string) => calls.push([name, value]), invoke };
			},
		}),
	};
	const controller = Object.assign(Object.create(Detail.prototype) as DetailInternals, {
		getView: () => ({ getBindingContext: () => ctx }),
		coverageModel: () => model,
		setBusy: (): void => undefined,
		requestRefreshQuietly: () => { calls.push("refresh"); return Promise.resolve(); },
		refreshDetailNfe: () => Promise.resolve(),
		_closeRemittancesDialog: { close: () => calls.push("close") },
	});
	return { calls, model, controller };
}

asyncTest("encerrar remessas: acao ligada ao documento, com o motivo; recusada, o dialogo fica aberto", async (assert) => {
	assert.expect(4);
	const path = "Default.PurchaseInvoicesCloseFutureDeliveryRemittances(...)";

	const ok = closeRemittances(" acordo ", () => Promise.resolve());
	await ok.controller.onCloseRemittancesConfirm();
	assert.deepEqual(ok.calls, [["bind", path, true], ["Reason", "acordo"], "refresh", "close"]);

	const refused = closeRemittances("acordo", () => Promise.reject(Object.assign(new Error("recusa"), { status: 400 })));
	await refused.controller.onCloseRemittancesConfirm();
	assert.deepEqual(refused.calls, [["bind", path, true], ["Reason", "acordo"], "refresh"]);

	const empty = closeRemittances("  ", () => Promise.resolve());
	await empty.controller.onCloseRemittancesConfirm();
	assert.deepEqual(empty.calls, [], "sem motivo nao chama o servidor");
	assert.strictEqual(empty.model.getProperty("/Touched"), true);
});

asyncTest("encerrar remessas: duplo clique grava uma vez", async (assert) => {
	assert.expect(1);
	let release: () => void;
	const { calls, controller } = closeRemittances("acordo", () => new Promise<void>(resolve => { release = resolve; }));
	const first = controller.onCloseRemittancesConfirm();
	await controller.onCloseRemittancesConfirm();
	release();
	await first;
	assert.strictEqual(calls.filter(c => Array.isArray(c) && c[0] === "bind").length, 1);
});
