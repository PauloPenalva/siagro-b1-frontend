/**
 * GAC-1226 §8: faixa "NF cancelada no SAP" no detalhe da carga. No modelo OData V4 a parte `${FiscalAlert}` de uma
 * expression binding é formatada para o tipo da propriedade do controle; em `visible` (boolean) o texto do aviso virava
 * erro "... is not a valid boolean value" na cara do usuário (verificação ponta a ponta de 17/12). A parte precisa de
 * `targetType: 'any'`, como as demais expressões da mesma view.
 */
QUnit.module("Detalhe da carga - faixa do aviso fiscal");

QUnit.test("visible da faixa lê FiscalAlert com targetType any", function (assert) {
	const done = assert.async();
	const url = sap.ui.require.toUrl("siagrob1/view/shipmentLoads/Detail.view.xml");

	void fetch(url).then(r => r.text()).then(xml => {
		const strip = /<MessageStrip[^>]*text="\{FiscalAlert\}"[^>]*>/.exec(xml);
		assert.ok(strip, "faixa do aviso fiscal encontrada na view");

		const visible = /visible="([^"]*)"/.exec(strip?.[0] ?? "")?.[1] ?? "";
		assert.ok(/\$\{\s*path:\s*'FiscalAlert',\s*targetType:\s*'any'\s*\}/.test(visible),
			`visible usa targetType 'any': ${visible}`);
		assert.notOk(/\$\{FiscalAlert\}/.test(visible), "sem ${FiscalAlert} cru no visible");
		done();
	});
});
