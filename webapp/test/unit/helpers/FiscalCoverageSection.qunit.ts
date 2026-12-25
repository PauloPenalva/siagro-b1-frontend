import JSONModel from "sap/ui/model/json/JSONModel";
import View from "sap/ui/core/mvc/View";
import FiscalCoverageSection from "siagrob1/helpers/FiscalCoverageSection";
import {
	FiscalCoverageSummary, LoadCoverageView, cachedFiscalCoverageOptions, invalidateFiscalCoverageOptions, loadCoverageView,
	normalizeCoverageOptions, requestFiscalCoverageOptions,
} from "siagrob1/helpers/FiscalCoverageHelpers";
import { normalizePurchaseContractSummary, purchaseContractCoverageView } from "siagrob1/helpers/PurchaseCoverageHelpers";

// O stub troca o fetch global: devolve o original depois de cada teste, senão quem roda depois herda o stub.
const originalFetch = globalThis.fetch;

type Pending = { url: string; resolve: (status: number, body: unknown) => void };

/** fetch controlado: cada chamada fica pendente até o teste responder, na ordem que quiser. */
function stubFetch(): Pending[] {
	const calls: Pending[] = [];
	(globalThis as { fetch: unknown }).fetch = (url: string) => new Promise(resolve => {
		calls.push({
			url,
			resolve: (status, body) => resolve({
				ok: status >= 200 && status < 300,
				status,
				text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)),
			}),
		});
	});
	return calls;
}

/** View mínima: a seção só chama setModel. */
function section(present: (s: FiscalCoverageSummary) => LoadCoverageView = loadCoverageView) {
	let model: JSONModel = null;
	const view = { setModel: (m: JSONModel) => { model = m; } } as unknown as View;
	const target = new FiscalCoverageSection(view, (key: string) => `/odata/Test(Key=${key})`, present, "Falhou");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));
	return { target, model: () => model };
}

/** Deixa as promessas encadeadas (fetch → text → JSON) andarem. */
async function settle(): Promise<void> {
	for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** Teste assíncrono no padrão do projeto (assert.async), sem Promise onde o QUnit espera void. */
function asyncTest(name: string, body: (assert: Assert) => Promise<void>): void {
	QUnit.test(name, function (assert) {
		const done = assert.async();
		void body(assert).catch((e: Error) => assert.ok(false, e?.message)).finally(done);
	});
}

QUnit.module("FiscalCoverageSection", {
	afterEach: () => {
		globalThis.fetch = originalFetch;
		invalidateFiscalCoverageOptions();
	},
});

asyncTest("leitura vigente vence: a resposta atrasada de uma leitura substituída é descartada", async (assert) => {
	const calls = stubFetch();
	const { target, model } = section();
	target.reset("k1");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));

	const first = target.refresh("k1");
	const second = target.refresh("k1");
	await settle();
	assert.strictEqual(calls.length, 2);

	calls[1].resolve(200, { Enabled: true, FiscalQuantity: 2 });
	await second;
	calls[0].resolve(200, { Enabled: true, FiscalQuantity: 1 });
	await first;

	assert.strictEqual(model().getProperty("/Summary/FiscalQuantity"), 2, "a resposta velha não sobrescreve");
	assert.strictEqual(model().getProperty("/Loaded"), true);
	assert.strictEqual(model().getProperty("/Loading"), false, "ocupado desligado");
});

asyncTest("chave que não é a atual: volta sem tocar no modelo nem derrubar a leitura vigente", async (assert) => {
	const calls = stubFetch();
	const { target, model } = section();
	target.reset("k2");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));

	const current = target.refresh("k2");
	await settle();
	model().setProperty("/Loading", true);
	await target.refresh("k1");
	assert.strictEqual(calls.length, 1, "nenhuma requisição para a chave velha");

	calls[0].resolve(200, { Enabled: true, FiscalQuantity: 5 });
	await current;
	assert.strictEqual(model().getProperty("/Summary/FiscalQuantity"), 5, "a leitura da chave atual vale");
	assert.strictEqual(model().getProperty("/Loading"), false);
});

asyncTest("troca de registro no meio da leitura: a resposta da chave anterior é descartada", async (assert) => {
	const calls = stubFetch();
	const { target, model } = section();
	target.reset("k1");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));

	const old = target.refresh("k1");
	await settle();
	target.reset("k2");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));
	calls[0].resolve(200, { Enabled: true, FiscalQuantity: 9 });
	await old;

	assert.strictEqual(model().getProperty("/Loaded"), false, "nada da carga anterior aparece");
	assert.deepEqual(model().getProperty("/Board"), []);
});

asyncTest("falha: tabelas escondidas, erro escrito, ocupado desligado", async (assert) => {
	const calls = stubFetch();
	const { target, model } = section();
	target.reset("k1");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));

	const read = target.refresh("k1");
	await settle();
	calls[0].resolve(500, "Erro do servidor");
	await read;

	assert.strictEqual(model().getProperty("/Loaded"), false);
	assert.deepEqual(model().getProperty("/Board"), [], "nada de zeros");
	assert.strictEqual(model().getProperty("/Error"), "Falhou: Erro do servidor");
	assert.strictEqual(model().getProperty("/Loading"), false);
});

asyncTest("exceção ao montar a tela: ocupado desligado e erro escrito", async (assert) => {
	const calls = stubFetch();
	let fail = false;
	const { target, model } = section(s => {
		if (s && fail) throw new Error("quebrou");
		return loadCoverageView(s);
	});
	target.reset("k1");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));
	fail = true;

	const read = target.refresh("k1");
	await settle();
	calls[0].resolve(200, { Enabled: true });
	await read;

	assert.strictEqual(model().getProperty("/Loading"), false);
	assert.strictEqual(model().getProperty("/Error"), "Falhou: quebrou");
	assert.strictEqual(model().getProperty("/Loaded"), false);
});

asyncTest("desligada: refresh não faz requisição", async (assert) => {
	const calls = stubFetch();
	const { target } = section();
	target.reset("k1");
	target.applyOptions(normalizeCoverageOptions({ Enabled: false }));
	await target.refresh("k1");
	assert.strictEqual(calls.length, 0);
});

/* Revisão final F-I4: a configuração muda sem F5. */

asyncTest("invalidateFiscalCoverageOptions: a próxima leitura das opções vai ao servidor de novo", async (assert) => {
	const calls = stubFetch();
	const first = requestFiscalCoverageOptions();
	await settle();
	calls[0].resolve(200, { Enabled: false });
	assert.strictEqual((await first).Enabled, false);
	assert.strictEqual(cachedFiscalCoverageOptions().Enabled, false);

	invalidateFiscalCoverageOptions();
	assert.strictEqual(cachedFiscalCoverageOptions(), null, "nada guardado depois de invalidar");

	const second = requestFiscalCoverageOptions();
	await settle();
	assert.strictEqual(calls.length, 2, "nova requisição");
	calls[1].resolve(200, { Enabled: true });
	assert.strictEqual((await second).Enabled, true, "a cobertura ligada aparece sem recarregar a página");
});

asyncTest("resumo com Enabled false: a seção desliga e não mostra um quadro de zeros", async (assert) => {
	const calls = stubFetch();
	const { target, model } = section();
	target.reset("k1");
	target.applyOptions(normalizeCoverageOptions({ Enabled: true }));

	const read = target.refresh("k1");
	await settle();
	calls[0].resolve(200, { Enabled: false });
	await read;

	assert.strictEqual(model().getProperty("/Enabled"), false, "seção escondida");
	assert.strictEqual(model().getProperty("/Loaded"), false);
	assert.deepEqual(model().getProperty("/Board"), [], "nenhum zero");
	assert.strictEqual(model().getProperty("/Loading"), false);
	assert.strictEqual(target.isEnabled(), false, "as releituras seguintes não vão ao servidor");
});

/** Seção da compra (contrato): resumo e opções próprios, ligada por `PurchaseEnabled` e não por `Enabled`. */
function purchaseSection() {
	let model: JSONModel = null;
	const view = { setModel: (m: JSONModel) => { model = m; } } as unknown as View;
	const target = new FiscalCoverageSection(view, (key: string) => `/odata/PurchaseTest(Key=${key})`, purchaseContractCoverageView,
		"Falhou", normalizePurchaseContractSummary, (options) => ({ ...options, Enabled: options.PurchaseEnabled }));
	return { target, model: () => model };
}

asyncTest("seção da compra: compra ligada e venda desligada liga a seção e lê o resumo", async (assert) => {
	const calls = stubFetch();
	const { target, model } = purchaseSection();
	const opened = target.open("k1");
	await settle();
	calls[0].resolve(200, { Enabled: false, PurchaseEnabled: true });
	await settle();
	assert.strictEqual(calls.length, 2, "as opções e o resumo");
	assert.strictEqual(calls[1].url, "/odata/PurchaseTest(Key=k1)");
	calls[1].resolve(200, { ContractedQuantity: 100, Links: [{ Key: "l1", Status: "Active", InvoiceType: "Normal" }] });
	await opened;

	assert.strictEqual(model().getProperty("/Enabled"), true);
	assert.strictEqual(model().getProperty("/Loaded"), true);
	assert.strictEqual((model().getProperty("/Links") as unknown[]).length, 1);
	assert.strictEqual(model().getProperty("/Links/0/StatusText"), "Ativo");
});

asyncTest("seção da compra: venda ligada e compra desligada deixa a seção desligada e não faz requisição", async (assert) => {
	const calls = stubFetch();
	const { target, model } = purchaseSection();
	const opened = target.open("k1");
	await settle();
	calls[0].resolve(200, { Enabled: true, PurchaseEnabled: false });
	await opened;

	assert.strictEqual(model().getProperty("/Enabled"), false);
	assert.strictEqual(calls.length, 1, "só as opções; o resumo não é lido");
	assert.strictEqual(model().getProperty("/Loaded"), false);
});
