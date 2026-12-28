import {
	defaultUsageCode, draftFutureDelivery, futureDeliveryMotherText, futureDeliveryRoleText, isFutureDeliveryMotherVisible,
	isFutureDeliveryVisible, needsDefaultUsage, requestDefaultUsage, usageDisplayText, withDefaultUsage,
} from "siagrob1/helpers/PurchaseFutureDeliveryHelpers";
import { normalizeCoverageOptions } from "siagrob1/helpers/FiscalCoverageHelpers";
import { draftItemRows } from "siagrob1/helpers/PurchaseInvoiceDraftHelpers";

QUnit.module("PurchaseFutureDeliveryHelpers");

const OPTIONS = normalizeCoverageOptions({
	Enabled: true, PurchaseEnabled: true, FutureDeliveryMotherUsageCode: 47, FutureDeliveryRemittanceUsageCode: 48,
});
const originalFetch = globalThis.fetch;

/** Responde toda leitura com o mesmo corpo e guarda as URLs. */
function stubFetch(status: number, body: unknown): string[] {
	const urls: string[] = [];
	(globalThis as { fetch: unknown }).fetch = (url: string) => {
		urls.push(url);
		return Promise.resolve({ ok: status < 300, status, text: () => Promise.resolve(JSON.stringify(body)) });
	};
	return urls;
}

function asyncTest(name: string, body: (assert: Assert) => Promise<void>): void {
	QUnit.test(name, function (assert) {
		const done = assert.async();
		void body(assert).catch((e: Error) => assert.ok(false, e?.message)).finally(() => {
			globalThis.fetch = originalFetch;
			done();
		});
	});
}

QUnit.test("rótulo do papel", function (assert) {
	assert.strictEqual(futureDeliveryRoleText("None"), "Não");
	assert.strictEqual(futureDeliveryRoleText("Mother"), "NF mãe");
	assert.strictEqual(futureDeliveryRoleText("Remittance"), "Remessa");
	assert.strictEqual(futureDeliveryRoleText(undefined), "Não");
	assert.strictEqual(futureDeliveryRoleText("Outro"), "Não");
});

QUnit.test("campo do papel: só com a cobertura de compra ligada, em NF-e Normal ou quando já há papel", function (assert) {
	assert.strictEqual(isFutureDeliveryVisible(true, "Normal", "Nfe", "None"), true);
	assert.strictEqual(isFutureDeliveryVisible(false, "Normal", "Nfe", "Mother"), false, "cobertura desligada");
	assert.strictEqual(isFutureDeliveryVisible(undefined, "Normal", "Nfe", "None"), false, "opções ainda não lidas");
	assert.strictEqual(isFutureDeliveryVisible(true, "Return", "Nfe", "None"), false);
	assert.strictEqual(isFutureDeliveryVisible(true, "Normal", "Cte", "None"), false);
	assert.strictEqual(isFutureDeliveryVisible(true, "Return", "Nfe", "Mother"), true, "dá para voltar a Não");
});

QUnit.test("campo da NF mãe: só na remessa", function (assert) {
	assert.strictEqual(isFutureDeliveryMotherVisible(true, "Remittance"), true);
	assert.strictEqual(isFutureDeliveryMotherVisible(true, "Mother"), false);
	assert.strictEqual(isFutureDeliveryMotherVisible(true, "None"), false);
	assert.strictEqual(isFutureDeliveryMotherVisible(false, "Remittance"), false);
});

QUnit.test("texto da NF mãe só vale para a chave do documento", function (assert) {
	assert.strictEqual(futureDeliveryMotherText("a", { key: "a", text: "123" }), "123");
	assert.strictEqual(futureDeliveryMotherText("b", { key: "a", text: "123" }), "", "texto do documento anterior não aparece");
	assert.strictEqual(futureDeliveryMotherText(null, { key: "a", text: "123" }), "", "mãe limpa");
	assert.strictEqual(futureDeliveryMotherText("a", undefined), "");
});

QUnit.test("utilização padrão do papel", function (assert) {
	assert.strictEqual(defaultUsageCode("Mother", OPTIONS, true), 47);
	assert.strictEqual(defaultUsageCode("Remittance", OPTIONS, true), 48);
	assert.strictEqual(defaultUsageCode("None", OPTIONS, true), null);
	assert.strictEqual(defaultUsageCode("Mother", normalizeCoverageOptions({ PurchaseEnabled: true }), true), null, "não configurada");
	assert.strictEqual(defaultUsageCode("Mother", normalizeCoverageOptions({ FutureDeliveryMotherUsageCode: 47 }), true), null,
		"cobertura de compra desligada");
	assert.strictEqual(defaultUsageCode("Mother", OPTIONS, false), null, "coluna Natureza escondida");
});

QUnit.test("opções: as duas utilizações nos dois formatos, nulas quando ausentes", function (assert) {
	const camel = normalizeCoverageOptions({ futureDeliveryMotherUsageCode: 5, futureDeliveryRemittanceUsageCode: null });
	assert.strictEqual(camel.FutureDeliveryMotherUsageCode, 5);
	assert.strictEqual(camel.FutureDeliveryRemittanceUsageCode, null);
	assert.strictEqual(normalizeCoverageOptions(null).FutureDeliveryMotherUsageCode, null);
});

QUnit.test("só a linha sem utilização é preenchida", function (assert) {
	assert.strictEqual(needsDefaultUsage(null), true);
	assert.strictEqual(needsDefaultUsage(undefined), true);
	assert.strictEqual(needsDefaultUsage(10), false);

	const [blank] = draftItemRows(undefined);
	const chosen = { ...blank, UsageCode: 10, UsageName: "Compra" };
	const rows = withDefaultUsage([blank, chosen], { code: 47, name: "Compra futura" });
	assert.deepEqual(rows.map(r => [r.UsageCode, r.UsageName]), [[47, "Compra futura"], [10, "Compra"]]);
	assert.strictEqual(blank.UsageCode, null, "a linha original não muda");

	const switched = withDefaultUsage(rows, { code: 48, name: "Remessa" });
	assert.deepEqual(switched.map(r => r.UsageCode), [47, 10], "trocar o papel depois não sobrescreve");
	assert.deepEqual(withDefaultUsage([blank], null), [blank], "sem utilização configurada");
});

QUnit.test("rascunho do XML: papel e NF mãe sugeridos", function (assert) {
	assert.deepEqual(draftFutureDelivery(
		{ FutureDeliveryRole: "Remittance", FutureDeliveryMotherKey: "k", FutureDeliveryMotherNumber: "123" }, true),
		{ role: "Remittance", mother: { key: "k", text: "123" } });
	assert.deepEqual(draftFutureDelivery({ FutureDeliveryRole: "Remittance" }, true),
		{ role: "Remittance", mother: { key: null, text: "" } }, "remessa sem mãe encontrada");
	assert.deepEqual(draftFutureDelivery({ FutureDeliveryRole: "Mother", FutureDeliveryMotherKey: "k" }, true),
		{ role: "Mother", mother: { key: null, text: "" } }, "só a remessa aponta mãe");
	const none = { role: "None", mother: { key: null as string, text: "" } };
	assert.deepEqual(draftFutureDelivery(undefined, true), none, "digitação manual");
	assert.deepEqual(draftFutureDelivery({ FutureDeliveryRole: "Mother" }, false), none, "cobertura desligada");
});

asyncTest("requestDefaultUsage lê o nome; sem configuração não consulta; falha não preenche", async (assert) => {
	assert.expect(7);
	const urls = stubFetch(200, { Code: 47, Name: "Compra futura" });
	assert.deepEqual(await requestDefaultUsage("Mother", OPTIONS, true), { code: 47, name: "Compra futura" });
	assert.deepEqual(urls, ["/odata/Usages(47)?$select=Name"]);

	assert.strictEqual(await requestDefaultUsage("None", OPTIONS, true), null);
	assert.strictEqual(urls.length, 1, "papel Não não consulta");
	assert.strictEqual(await requestDefaultUsage("Mother", OPTIONS, false), null);
	assert.strictEqual(urls.length, 1, "coluna Natureza escondida não consulta nem preenche");

	stubFetch(404, "");
	assert.strictEqual(await requestDefaultUsage("Mother", OPTIONS, true), null);
});

QUnit.test("texto da utilização na Integração SAP", function (assert) {
	assert.strictEqual(usageDisplayText(47, "Compra futura"), "47 - Compra futura");
	assert.strictEqual(usageDisplayText(47, ""), "47", "sem o nome ainda mostra o código gravado");
	assert.strictEqual(usageDisplayText(null, "x"), "");
});
