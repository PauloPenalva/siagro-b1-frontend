/**
 * GAC-1226 A2: o que so existe no XML das telas (dar entrada, documento adotado). Le o arquivo e confere a marcacao.
 */
QUnit.module("Entrada de NF-e recebida do SAP - views");

function xmlTest(name: string, path: string, check: (assert: Assert, elements: (tag: string) => Element[]) => void): void {
	QUnit.test(name, function (assert) {
		const done = assert.async();
		void fetch(sap.ui.require.toUrl(path)).then(r => r.text()).then(xml => {
			const document = new DOMParser().parseFromString(xml, "application/xml");
			check(assert, tag => Array.from(document.getElementsByTagNameNS("*", tag)));
		}).catch((e: Error) => assert.ok(false, e?.message)).finally(done);
	});
}

const DETAIL = "siagrob1/view/purchaseInvoices/Detail.view.xml";

/** Toda propriedade do documento entra na expressao com targetType any e comparacao estrita. */
function assertStrict(assert: Assert, expression: string, property: string): void {
	assert.ok(expression.includes(`\${path: '${property}', targetType: 'any'}`), `${property} com targetType any`);
	assert.notOk(/[^=!]==[^=]|!=[^=]/.test(expression), "so === e !==");
}

xmlTest("botao Confirmar e gerar contra-nota", DETAIL, (assert, elements) => {
	const button = elements("Button").find(b => b.getAttribute("text") === "Confirmar e gerar contra-nota");
	const visible = button?.getAttribute("visible") ?? "";

	assert.strictEqual(button?.getAttribute("press"), ".onConfirmWithCounterNote");
	assertStrict(assert, visible, "InvoiceStatus");
	assert.ok(visible.includes("${ui>/canConfirmWithCounterNote} === true"), "regra de canConfirmWithCounterNote");
	assert.strictEqual(button?.getAttribute("enabled"), "{= ${ui>/confirmingWithCounterNote} !== true }",
		"sem duplo envio");
});

xmlTest("Cancelar Documento some no documento adotado", DETAIL, (assert, elements) => {
	const button = elements("Button").find(b => b.getAttribute("text") === "Cancelar Documento");
	const visible = button?.getAttribute("visible") ?? "";

	assertStrict(assert, visible, "SapAdopted");
	assert.ok(visible.includes("${path: 'SapAdopted', targetType: 'any'} !== true"));
});

xmlTest("Estornar continua no documento adotado", DETAIL, (assert, elements) => {
	const button = elements("Button").find(b => b.getAttribute("text") === "Estornar");

	assert.notOk(button?.getAttribute("visible")?.includes("SapAdopted"));
});

xmlTest("cabecalho: Lancada pelo fiscal", DETAIL, (assert, elements) => {
	const status = elements("ObjectStatus").find(s => s.getAttribute("text") === "Lançada pelo fiscal");
	const visible = status?.getAttribute("visible") ?? "";

	assert.ok(visible.includes("formatter: '.isAdoptedNoteVisible'"));
	for (const property of ["SapAdopted", "SapDocEntry"]) {
		assert.ok(visible.includes(`{ path: '${property}', targetType: 'any' }`), `${property} no $select`);
	}
});

xmlTest("caixa: texto da atualizacao nao empurra os botoes e falha de leitura tem aviso proprio",
	"siagrob1/view/sapReceivedDfes/Main.view.xml", (assert, elements) => {
		const text = elements("Text").find(t => t.getAttribute("text") === "{view>/status}");
		assert.strictEqual(text?.getAttribute("wrapping"), "false");
		assert.strictEqual(text?.getAttribute("width"), "22rem");
		assert.strictEqual(text?.getAttribute("tooltip"), "{view>/status}");

		const strip = elements("MessageStrip").find(s => s.getAttribute("visible") === "{view>/readFailed}");
		assert.strictEqual(strip?.getAttribute("text"),
			"Não foi possível ler a configuração da cobertura fiscal. Recarregue a tela.");
	});
