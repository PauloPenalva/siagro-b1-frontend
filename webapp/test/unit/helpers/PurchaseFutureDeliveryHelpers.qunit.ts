import {
	canCloseRemittances, canInformMother, canMarkAsMother, canReopenRemittances, defaultUsageCode, draftFutureDelivery,
	futureDeliveryMotherText, futureDeliveryRoleText, futureDeliverySituationState, futureDeliverySituationText, futureDeliveryView,
	isFutureDeliveryBlockVisible, isFutureDeliveryMotherVisible, isFutureDeliveryVisible, needsDefaultUsage,
	normalizeFutureDeliveryBalance, requestDefaultUsage, usageDisplayText, withDefaultUsage,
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

QUnit.module("PurchaseFutureDeliveryHelpers - saldo da NF mãe");

const MOTHER = {
	MotherKey: "m1", MotherNumber: "500", Situation: "InProgress", ClosedManually: false, ClosedAt: null as string,
	ClosedBy: null as string, ClosedReason: null as string,
	Lines: [
		{ ItemKey: "i1", ItemCode: "SOJA", InvoicedKg: 1000.1, InvoicedAmount: 2000.1, RemittedKg: 400, RemittedAmount: 800, BalanceKg: 600.1, BalanceAmount: 1200.1 },
		{ ItemKey: "i2", ItemCode: "MILHO", InvoicedKg: "500.2", InvoicedAmount: "1000.2", RemittedKg: 0, RemittedAmount: 0, BalanceKg: 500.2, BalanceAmount: 1000.2 },
	],
	Remittances: [
		{ Key: "r1", Number: "501", IssueDate: "2026-12-20T00:00:00", Status: "Confirmed", Kg: 400, Amount: 800 },
		{ Key: "r2", Number: null, IssueDate: null, Status: "Cancelled", Kg: 10, Amount: 20 },
	],
};

QUnit.test("situação: texto e estado; as duas pendências chamam atenção", function (assert) {
	const names = ["NoRemittance", "InProgress", "Complete", "PendingComplement", "PendingReturn"];
	assert.deepEqual(names.map(futureDeliverySituationText),
		["Sem remessa", "Em andamento", "Concluída", "Pendente de complemento", "Pendente de devolução"]);
	assert.deepEqual(names.map(futureDeliverySituationState), ["None", "Information", "Success", "Error", "Warning"]);
	assert.strictEqual(futureDeliverySituationText(undefined), "");
	assert.strictEqual(futureDeliverySituationState("Outra"), "None");
});

QUnit.test("resposta: sem saldo é null; PascalCase e camelCase valem", function (assert) {
	assert.strictEqual(normalizeFutureDeliveryBalance(null), null);
	assert.strictEqual(normalizeFutureDeliveryBalance({}), null);
	assert.strictEqual(futureDeliveryView(null), null);
	const camel = normalizeFutureDeliveryBalance({ motherKey: "m1", motherNumber: "500", situation: "Complete", lines: [{ invoicedKg: 5 }] });
	assert.deepEqual([camel.MotherKey, camel.MotherNumber, camel.Situation, camel.Lines[0].InvoicedKg], ["m1", "500", "Complete", 5]);
	assert.deepEqual(camel.Remittances, []);
});

QUnit.test("totais somam as linhas da mãe, sem sobra de ponto flutuante", function (assert) {
	const view = futureDeliveryView(normalizeFutureDeliveryBalance(MOTHER));
	assert.deepEqual(view.Board, [
		{ Label: "Faturado", Quantity: 1500.3, Amount: 3000.3 },
		{ Label: "Remetido", Quantity: 400, Amount: 800 },
		{ Label: "A remeter", Quantity: 1100.3, Amount: 2200.3 },
	]);
	assert.deepEqual([view.InvoicedKg, view.RemittedKg, view.BalanceKg], [1500.3, 400, 1100.3]);
	assert.deepEqual([view.InvoicedAmount, view.RemittedAmount, view.BalanceAmount], [3000.3, 800, 2200.3]);
	assert.strictEqual(view.MotherText, "NF mãe nº 500");
	assert.strictEqual(view.BalanceText, "1.100,3 kg e R$ 2.200,30");
	assert.strictEqual(view.ClosedText, "");
});

QUnit.test("saldo por linha: guarda o produto, com o nome que a tela já tiver", function (assert) {
	const balance = normalizeFutureDeliveryBalance(MOTHER);
	assert.deepEqual(balance.Lines.map(l => l.ItemCode), ["SOJA", "MILHO"]);
	assert.deepEqual(futureDeliveryView(balance, [{ ItemCode: "SOJA", ItemName: "Soja em grãos" }]).Lines.map(l => [l.ItemCode, l.ItemName, l.BalanceKg]),
		[["SOJA", "Soja em grãos", 600.1], ["MILHO", "", 500.2]]);
});

QUnit.test("saldo por linha só aparece na mãe com mais de uma", function (assert) {
	const shown = (count: number) => futureDeliveryView(normalizeFutureDeliveryBalance({ ...MOTHER, Lines: MOTHER.Lines.slice(0, count) })).ShowLines;
	assert.deepEqual([shown(0), shown(1), shown(2)], [false, false, true]);
});

QUnit.test("linha remetida a maior, em kg ou R$, fica no estado da pendência de complemento", function (assert) {
	const states = (lines: object[]) => futureDeliveryView(normalizeFutureDeliveryBalance({ ...MOTHER, Lines: lines })).Lines.map(l => [l.OverRemitted, l.State]);
	const alert = [true, futureDeliverySituationState("PendingComplement")];
	assert.deepEqual(states([{ BalanceKg: 900, BalanceAmount: 1800 }, { BalanceKg: -10, BalanceAmount: 0 }, { BalanceKg: 0, BalanceAmount: -5 }]),
		[[false, "None"], alert, alert]);
	assert.deepEqual(states([{ BalanceKg: -0.001, BalanceAmount: -0.01 }]), [[false, "None"]], "a folga do servidor conta como fechada");
});

QUnit.test("saldo de kg zero não vira concluída: a situação é a do servidor", function (assert) {
	const view = futureDeliveryView(normalizeFutureDeliveryBalance({
		...MOTHER, Lines: [{ InvoicedKg: 0, InvoicedAmount: 10, RemittedAmount: 5, BalanceKg: 0, BalanceAmount: 5 }],
	}));
	assert.deepEqual([view.BalanceKg, view.SituationText, view.SituationState], [0, "Em andamento", "Information"]);
});

QUnit.test("remessas: todas as situações, com número para o link; encerramento por extenso", function (assert) {
	const view = futureDeliveryView(normalizeFutureDeliveryBalance({
		...MOTHER, ClosedManually: true, ClosedAt: "2026-12-26T14:05:00", ClosedBy: "ana", ClosedReason: "acordo",
	}));
	assert.deepEqual(view.Remittances.map(r => [r.Key, r.NumberText, r.Status, r.Kg, r.Amount]),
		[["r1", "501", "Confirmed", 400, 800], ["r2", "(sem número)", "Cancelled", 10, 20]]);
	assert.strictEqual(view.ClosedText, "Remessas encerradas por ana em 26/12/2026 14:05. Motivo: acordo");
});

QUnit.module("PurchaseFutureDeliveryHelpers - ações");

QUnit.test("marcar como NF mãe: NF-e Normal confirmada e sem papel", function (assert) {
	assert.strictEqual(canMarkAsMother(true, true, "None", "Confirmed", "Normal", "Nfe"), true);
	assert.strictEqual(canMarkAsMother(false, true, "None", "Confirmed", "Normal", "Nfe"), false, "cobertura desligada");
	assert.strictEqual(canMarkAsMother(true, false, "None", "Confirmed", "Normal", "Nfe"), false, "sem permissão");
	assert.strictEqual(canMarkAsMother(true, true, "Mother", "Confirmed", "Normal", "Nfe"), false);
	assert.strictEqual(canMarkAsMother(true, true, "None", "Pending", "Normal", "Nfe"), false);
	assert.strictEqual(canMarkAsMother(true, true, "None", "Confirmed", "Return", "Nfe"), false);
	assert.strictEqual(canMarkAsMother(true, true, "None", "Confirmed", "Normal", "Cte"), false);
	assert.strictEqual(canMarkAsMother(true, true, undefined, undefined, undefined, undefined), false, "documento ainda não lido");
});

QUnit.test("encerrar e reabrir remessas", function (assert) {
	const open = { ClosedManually: false };
	const closed = { ClosedManually: true };
	assert.strictEqual(canCloseRemittances(true, true, "Mother", "Confirmed", open), true);
	assert.strictEqual(canCloseRemittances(true, true, "Mother", "Confirmed", closed), false);
	assert.strictEqual(canCloseRemittances(true, true, "Mother", "Pending", open), false);
	assert.strictEqual(canCloseRemittances(true, true, "Remittance", "Confirmed", open), false, "o saldo da remessa é o da mãe");
	assert.strictEqual(canCloseRemittances(true, false, "Mother", "Confirmed", open), false);
	assert.strictEqual(canCloseRemittances(true, true, "Mother", "Confirmed", null), false, "saldo ainda não lido");

	assert.strictEqual(canReopenRemittances(true, true, "Mother", closed), true, "também na mãe que voltou a pendente");
	assert.strictEqual(canReopenRemittances(true, true, "Mother", open), false);
	assert.strictEqual(canReopenRemittances(true, true, "Remittance", closed), false);
	assert.strictEqual(canReopenRemittances(true, false, "Mother", closed), false);
	assert.strictEqual(canReopenRemittances(false, true, "Mother", closed), false);
	assert.strictEqual(canReopenRemittances(true, true, "Mother", null), false);
});

QUnit.test("informar NF mãe: remessa adotada, confirmada e sem mãe", function (assert) {
	assert.strictEqual(canInformMother(true, true, "Remittance", "Confirmed", true, null), true);
	assert.strictEqual(canInformMother(true, true, "Remittance", "Confirmed", false, null), false);
	assert.strictEqual(canInformMother(true, true, "Remittance", "Confirmed", true, "m1"), false);
	assert.strictEqual(canInformMother(true, true, "Remittance", "Pending", true, null), false);
	assert.strictEqual(canInformMother(true, true, "None", "Confirmed", true, null), false);
	assert.strictEqual(canInformMother(true, false, "Remittance", "Confirmed", true, null), false);
	assert.strictEqual(canInformMother(false, true, "Remittance", "Confirmed", true, null), false);
});

QUnit.test("bloco: com papel, ou quando dá para marcar", function (assert) {
	assert.strictEqual(isFutureDeliveryBlockVisible(true, false, "Mother", "Confirmed", "Normal", "Nfe"), true);
	assert.strictEqual(isFutureDeliveryBlockVisible(true, false, "Remittance", "Pending", "Normal", "Nfe"), true);
	assert.strictEqual(isFutureDeliveryBlockVisible(true, true, "None", "Confirmed", "Normal", "Nfe"), true);
	assert.strictEqual(isFutureDeliveryBlockVisible(true, false, "None", "Confirmed", "Normal", "Nfe"), false);
	assert.strictEqual(isFutureDeliveryBlockVisible(false, true, "Mother", "Confirmed", "Normal", "Nfe"), false);
});
