import {
	isIgnoredLegacyNfeNumber, legacyNfeFileActions, legacyNfeFileTooltip, legacyNfeListFilter, LEGACY_NFE_LIST_SELECT,
} from "siagrob1/helpers/LegacyNfeHelpers";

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

const loadView = (name: string): Promise<string> =>
	fetch(sap.ui.require.toUrl(`siagrob1/view/legacyNfes/${name}.view.xml`)).then((response) => response.text());

/** Falha do fetch ou de uma asserção vira falha do teste, e não timeout. */
const settle = (assert: Assert, done: () => void) => (error: unknown) => {
	assert.ok(false, (error as Error)?.message ?? "falha");
	done();
};

QUnit.test("lista não expõe ações de escrita", function (assert) {
	const done = assert.async();
	void loadView("Main").then((xml) => {
		assert.notOk(/press="\.on(Create|Add|Edit|Delete|Remove|Save)/.test(xml), "sem botões de escrita");
		assert.ok(xml.includes("Histórico de NF-e"));
		done();
	}).catch(settle(assert, done));
});

QUnit.test("o $select real da lista é a constante e nunca pede Xml nem $expand", function (assert) {
	const done = assert.async();
	void loadView("Main").then((xml) => {
		const select = /\$select: '([^']*)'/.exec(xml)?.[1];
		assert.strictEqual(select, LEGACY_NFE_LIST_SELECT, "view e constante coincidem");
		assert.notOk(/(^|,)Xml(,|$)/.test(select), "a lista nunca pede o Xml");
		assert.notOk(xml.includes("$expand"), "lista sem $expand");
		assert.notOk(/\{Xml\}|path: 'Xml'/.test(xml), "nenhuma coluna liga o Xml");
		done();
	}).catch(settle(assert, done));
});

QUnit.test("detalhe não pede Xml nem $expand", function (assert) {
	const done = assert.async();
	void loadView("Detail").then((xml) => {
		assert.notOk(xml.includes("$expand"), "detalhe sem $expand");
		assert.notOk(/\{Xml\}|path: 'Xml'/.test(xml), "detalhe não liga o Xml");
		done();
	}).catch(settle(assert, done));
});

QUnit.test("os botões DANFE/XML do detalhe e o indicador da lista passam pelo helper", function (assert) {
	const done = assert.async();
	void Promise.all([loadView("Detail"), loadView("Main")]).then(([detail, main]) => {
		const buttons = detail.match(/<Button id="(danfe|xml)Button"[\s\S]*?\/>/g) ?? [];
		assert.strictEqual(buttons.length, 2, "os dois botões existem");
		buttons.forEach((button) => {
			assert.ok(button.includes("formatter: '.filesEnabled'"), "enabled vem do formatter do helper");
			assert.notOk(/enabled="\{=/.test(button), "sem expressão inline");
		});
		assert.ok(main.includes("formatter: '.xmlIcon'"), "indicador da lista vem do formatter");
		done();
	}).catch(settle(assert, done));
});

QUnit.test("número não numérico é sinalizado como ignorado", function (assert) {
	assert.strictEqual(isIgnoredLegacyNfeNumber("abc"), true);
	assert.strictEqual(isIgnoredLegacyNfeNumber("123"), false);
	assert.strictEqual(isIgnoredLegacyNfeNumber(""), false);
	assert.strictEqual(isIgnoredLegacyNfeNumber(undefined), false);
});

QUnit.test("tooltip indica nota sem XML", function (assert) {
	assert.strictEqual(legacyNfeFileTooltip(true, "Baixar o XML"), "Baixar o XML");
	assert.strictEqual(legacyNfeFileTooltip(false, "Baixar o XML"), "Nota sem XML (anterior a 2026)");
});
