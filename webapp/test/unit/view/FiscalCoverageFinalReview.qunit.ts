/**
 * GAC-1226 revisão final (F-I2, F-I3, F-M1, F-M3, F-M4, F-M5): o que só existe no XML das telas. Lê o arquivo e confere
 * a marcação, como ShipmentLoadFiscalAlertStrip.
 */
QUnit.module("Cobertura fiscal - revisão final das views");

function xmlOf(path: string): Promise<string> {
	return fetch(sap.ui.require.toUrl(path)).then(r => r.text());
}

function xmlTest(name: string, path: string, check: (assert: Assert, xml: string) => void): void {
	QUnit.test(name, function (assert) {
		const done = assert.async();
		void xmlOf(path).then(xml => check(assert, xml)).catch((e: Error) => assert.ok(false, e?.message)).finally(done);
	});
}

xmlTest("F-I2: prazo de cancelamento é Input Number (o StepInput arredondava 1,5 para 1 em silêncio)",
	"siagrob1/view/sapIntegrationSettings/Main.view.xml", (assert, xml) => {
		const bound = (tag: string) => elements(xml, tag)
			.find(e => e.getAttribute("value") === "{sap>/NfeCancellationDeadlineHours}");
		assert.notOk(bound("StepInput"), "sem StepInput no prazo");
		const input = bound("Input");
		assert.ok(input, "Input ligado ao prazo");
		assert.strictEqual(input?.getAttribute("type"), "Number");
		assert.strictEqual(input?.getAttribute("width"), "10rem");
	});

/** Elementos com o atributo pedido (o XML é lido de verdade: `>` dentro de "{ui>/...}" não engana). */
function elements(xml: string, tag: string): Element[] {
	return Array.from(new DOMParser().parseFromString(xml, "application/xml").getElementsByTagNameNS("*", tag));
}

xmlTest("F-I3: raia antecipada só com a cobertura ligada e sem binding no XML",
	"siagrob1/view/shipmentLoads/Panel.view.xml", (assert, xml) => {
		const panel = elements(xml, "Panel").find(p => (p.getAttribute("headerText") ?? "").includes("countAdvanceInvoiced"));
		assert.strictEqual(panel?.getAttribute("visible"), "{= ${panel>/advanceLaneVisible} === true }", "visible da raia");
		const list = elements(xml, "List").find(l => l.getAttribute("id") === "listAdvanceInvoiced");
		assert.ok(list, "lista da raia");
		assert.notOk(list?.hasAttribute("items"), "o binding da raia é criado pelo controller, só com a cobertura ligada");
		assert.ok(elements(xml, "CustomListItem").some(i => i.getAttribute("id") === "advanceLaneTemplate"), "modelo do cartão");
	});

xmlTest("F-M1: prazo da filial só aparece em SAPB1 (undefined não conta como verdadeiro)",
	"siagrob1/view/branchs/fragments/Form.fragment.xml", (assert, xml) => {
		const label = elements(xml, "Label").find(l => l.getAttribute("text") === "Prazo de cancelamento da NF-e (horas)");
		const input = elements(xml, "Input").find(i => i.getAttribute("id") === "branchNfeCancellationDeadlineHours");
		assert.strictEqual(label?.getAttribute("visible"), "{= ${ui>/sapMode} === true }", "Label");
		assert.strictEqual(input?.getAttribute("visible"), "{= ${ui>/sapMode} === true }", "Input");
	});

xmlTest("F-M3: o comentário do Vincular NF do SAP diz a condição de verdade",
	"siagrob1/view/shipmentLoads/Detail.view.xml", (assert, xml) => {
		assert.notOk(xml.includes("mesma condição do Faturar"), "comentário velho saiu");
	});

xmlTest("F-M4 e F-M5: carga com vínculos vigentes, aviso de entregas anteriores e kg sem casas fixas",
	"siagrob1/view/shipmentLoads/fragments/ShipmentLoadFiscalCoverage.fragment.xml", (assert, xml) => {
		assert.ok(/items="\{coverage>\/CurrentLinks\}"/.test(xml), "vínculos vigentes");
		assert.notOk(xml.includes("coverage>/Summary/Links"), "nada da lista com estornados");
		assert.ok(/text="\{coverage>\/OlderText\}"/.test(xml), "mesmo texto do contrato");
		assert.notOk(/decimals: 3/.test(xml), "kg sem três casas fixas");
	});

["siagrob1/view/salesContracts/fragments/SalesContractFiscalCoverage.fragment.xml",
	"siagrob1/view/salesInvoices/fragments/SalesInvoiceFiscalCoverage.fragment.xml"].forEach(path => {
	xmlTest(`F-M5: kg num formato só (${path.split("/").pop()})`, path, (assert, xml) => {
		assert.notOk(/decimals: 3/.test(xml), "kg sem três casas fixas");
		assert.ok(/maxFractionDigits: 3/.test(xml), "até três casas");
	});
});

["siagrob1/view/salesContracts/Detail.view.xml", "siagrob1/view/salesInvoices/Detail.view.xml"].forEach(path => {
	xmlTest(`F-M5: título "Cobertura fiscal" (${path})`, path, (assert, xml) => {
		assert.notOk(xml.includes("Cobertura Fiscal"), "sem F maiúsculo");
		// No documento de saída o título é uma expressão (vira "Rateio do ajuste fiscal" no complemento / devolução fiscal).
		assert.ok(xml.includes('title="Cobertura fiscal"') || xml.includes(": 'Cobertura fiscal' }"));
	});
});
