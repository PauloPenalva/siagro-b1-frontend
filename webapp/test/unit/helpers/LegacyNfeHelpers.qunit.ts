import { legacyNfeFileActions, legacyNfeListFilter, LEGACY_NFE_LIST_SELECT } from "siagrob1/helpers/LegacyNfeHelpers";

QUnit.module("LegacyNfeHelpers - histórico de NF-e do legado");

QUnit.test("botões desabilitados sem XML", function (assert) {
	assert.deepEqual(legacyNfeFileActions(false), { danfe: false, xml: false });
	assert.deepEqual(legacyNfeFileActions(undefined), { danfe: false, xml: false });
	assert.deepEqual(legacyNfeFileActions(true), { danfe: true, xml: true });
});

QUnit.test("filtro de período inclui o último dia", function (assert) {
	const filter = legacyNfeListFilter({ DateFrom: "2025-03-01", DateTo: "2025-03-31" });
	// "le" sobre a data digitada (meia-noite) devolve o próprio dia da ponta final.
	assert.strictEqual(filter, "IssueDate ge 2025-03-01 and IssueDate le 2025-03-31");
});

QUnit.test("filtros de texto, número e status (aspa dobrada, enum cru)", function (assert) {
	const filter = legacyNfeListFilter({
		Issuer: "D'Avila", Number: "123", Recipient: "Silva", Status: ["Authorized", "Cancelled"],
	});
	assert.ok(filter.includes("(contains(IssuerName,'D''Avila') or contains(IssuerTaxId,'D''Avila'))"));
	assert.ok(filter.includes("Number eq 123"));
	assert.ok(filter.includes("(contains(RecipientName,'Silva') or contains(RecipientTaxId,'Silva'))"));
	assert.ok(filter.includes("(Status eq 'Authorized' or Status eq 'Cancelled')"));
});

QUnit.test("número não numérico não quebra o $filter", function (assert) {
	assert.strictEqual(legacyNfeListFilter({ Number: "abc" }), undefined);
	assert.strictEqual(legacyNfeListFilter({}), undefined);
});

QUnit.test("lista não expõe ações de escrita", function (assert) {
	const done = assert.async();
	void fetch(sap.ui.require.toUrl("siagrob1/view/legacyNfes/Main.view.xml"))
		.then((response) => response.text())
		.then((xml) => {
			assert.notOk(/press="\.on(Create|Add|Edit|Delete|Remove|Save)/.test(xml), "sem botões de escrita");
			assert.notOk(/(^|,)Xml(,|$)/.test(LEGACY_NFE_LIST_SELECT), "a lista nunca pede o Xml");
			assert.ok(xml.includes("Histórico de NF-e"));
			done();
		});
});
