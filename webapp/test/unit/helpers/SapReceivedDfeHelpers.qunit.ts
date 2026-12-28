import MessageBox from "sap/m/MessageBox";
import XMLView from "sap/ui/core/mvc/XMLView";
import { EdmType } from "sap/ui/export/library";
import Table from "sap/ui/table/Table";
import Main from "siagrob1/controller/sapReceivedDfes/Main.controller";
import { invalidateFiscalCoverageOptions } from "siagrob1/helpers/FiscalCoverageHelpers";
import {
	canEnter, coverageSituationState, coverageSituationText, isIgnoredSapReceivedDfeNumber, sapPostingText,
	sapReceivedDfeExportColumns, sapReceivedDfeExportRows, sapReceivedDfeListFilter, SapReceivedDfeFilter, SAP_RECEIVED_DFE_LIST_SELECT,
	syncNowOutcome, syncStatusText, syncStatusView, unmappedCompaniesText, coverageGate, sapEntryStep,
} from "siagrob1/helpers/SapReceivedDfeHelpers";

const filter = (overrides: Partial<SapReceivedDfeFilter> = {}): SapReceivedDfeFilter => ({
	BranchCode: "01", DateFrom: "", DateTo: "", Issuer: "", Number: "", AccessKey: "",
	CoverageSituations: [], FutureDeliveryRoles: [], Posted: "", IncludeCancelled: false, ...overrides,
});

const DEFAULT_FILTER = "BranchCode eq '01' and Situation ne 'Cancelled'";

QUnit.module("SapReceivedDfeHelpers - NF-e recebidas do SAP");

QUnit.test("filial sempre no filtro e canceladas fora por padrao", function (assert) {
	assert.strictEqual(sapReceivedDfeListFilter(filter()), DEFAULT_FILTER);
	assert.strictEqual(sapReceivedDfeListFilter(filter({ BranchCode: "" })),
		"BranchCode eq '' and Situation ne 'Cancelled'", "sem filial a lista fica vazia, nunca de todas as filiais");
	assert.strictEqual(sapReceivedDfeListFilter(filter({ IncludeCancelled: true })), "BranchCode eq '01'");
});

QUnit.test("lancada no SAP: sim e nao (rascunho conta como nao)", function (assert) {
	assert.strictEqual(sapReceivedDfeListFilter(filter({ Posted: "yes" })),
		`${DEFAULT_FILTER} and SapDocEntry ne null and SapIsDraft eq false`);
	assert.strictEqual(sapReceivedDfeListFilter(filter({ Posted: "no" })),
		`${DEFAULT_FILTER} and (SapDocEntry eq null or SapIsDraft eq true)`);
});

QUnit.test("varias situacoes do vinculo viram um grupo de or", function (assert) {
	assert.strictEqual(sapReceivedDfeListFilter(filter({ CoverageSituations: ["None", "Partial"] })),
		`${DEFAULT_FILTER} and (CoverageSituation eq 'None' or CoverageSituation eq 'Partial')`);
});

QUnit.test("papel na entrega futura: um ou varios", function (assert) {
	assert.strictEqual(sapReceivedDfeListFilter(filter({ FutureDeliveryRoles: ["Mother"] })),
		`${DEFAULT_FILTER} and FutureDeliveryRole eq 'Mother'`);
	assert.strictEqual(sapReceivedDfeListFilter(filter({ FutureDeliveryRoles: ["None", "Remittance"] })),
		`${DEFAULT_FILTER} and (FutureDeliveryRole eq 'None' or FutureDeliveryRole eq 'Remittance')`);
});

QUnit.test("fornecedor busca em nome, CNPJ e codigo, com aspas dobradas", function (assert) {
	assert.strictEqual(sapReceivedDfeListFilter(filter({ Issuer: " D'Avila " })),
		`${DEFAULT_FILTER} and (contains(IssuerName,'D''Avila') or contains(IssuerTaxId,'D''Avila') or contains(CardCode,'D''Avila'))`);
});

QUnit.test("CNPJ digitado com mascara procura o CNPJ so por digitos", function (assert) {
	assert.ok(sapReceivedDfeListFilter(filter({ Issuer: "12.345.678/0001-90" }))
		.includes("contains(IssuerTaxId,'12345678000190')"));
	assert.ok(sapReceivedDfeListFilter(filter({ Issuer: "F000123" }))
		.includes("contains(IssuerTaxId,'F000123')"), "codigo com letra nao vira busca de CNPJ por digitos");
});

QUnit.test("periodo usa a meia-noite local e inclui o ultimo dia inteiro", function (assert) {
	assert.strictEqual(sapReceivedDfeListFilter(filter({ DateFrom: "2026-03-01", DateTo: "2026-03-31" })),
		`${DEFAULT_FILTER} and IssueDate ge ${new Date(2026, 2, 1).toISOString()}`
		+ ` and IssueDate lt ${new Date(2026, 3, 1).toISOString()}`);
});

QUnit.test("numero e chave de acesso", function (assert) {
	assert.strictEqual(sapReceivedDfeListFilter(filter({ Number: " 000123 ", AccessKey: "3526 1212" })),
		`${DEFAULT_FILTER} and Number eq 123 and contains(AccessKey,'35261212')`);
	assert.strictEqual(sapReceivedDfeListFilter(filter({ Number: "abc" })), DEFAULT_FILTER);
	assert.strictEqual(sapReceivedDfeListFilter(filter({ Number: "9999999999" })), DEFAULT_FILTER, "estoura o Int32");
	assert.strictEqual(isIgnoredSapReceivedDfeNumber("abc"), true);
	assert.strictEqual(isIgnoredSapReceivedDfeNumber("9999999999"), true);
	assert.strictEqual(isIgnoredSapReceivedDfeNumber("123"), false);
	assert.strictEqual(isIgnoredSapReceivedDfeNumber(""), false);
});

QUnit.test("texto e estado da situacao do vinculo", function (assert) {
	assert.deepEqual(["None", "Partial", "Complete"].map(coverageSituationText), ["Sem vínculo", "Parcial", "Concluído"]);
	assert.deepEqual(["None", "Partial", "Complete"].map(coverageSituationState), ["Warning", "Information", "Success"]);
	assert.strictEqual(coverageSituationText(undefined), "");
	assert.strictEqual(coverageSituationState(undefined), "None");
});

QUnit.test("lancamento no SAP", function (assert) {
	assert.strictEqual(sapPostingText(null, false), "");
	assert.strictEqual(sapPostingText(undefined, undefined), "");
	assert.strictEqual(sapPostingText(10, false), "Lançada");
	assert.strictEqual(sapPostingText(10, true), "Rascunho");
});

QUnit.test("texto da ultima atualizacao, com e sem falha", function (assert) {
	assert.strictEqual(syncStatusText({ LastSuccessAt: "2026-12-26T14:05:00" }), "Última atualização em 26/12/2026 14:05");
	assert.strictEqual(syncStatusText({ LastSuccessAt: "2026-12-26T14:05:00", LastError: "sem conexão" }),
		"Última atualização em 26/12/2026 14:05 — falhou: sem conexão");
	assert.strictEqual(syncStatusText({}), "Ainda sem atualização");
	assert.strictEqual(syncStatusText({ LastError: "sem conexão" }), "Ainda sem atualização — falhou: sem conexão");
});

QUnit.test("aviso de empresas do add-on sem filial", function (assert) {
	assert.strictEqual(unmappedCompaniesText(0), "");
	assert.strictEqual(unmappedCompaniesText(undefined), "");
	assert.strictEqual(unmappedCompaniesText(2),
		"Há 2 empresa(s) do add-on fiscal sem filial correspondente no Siagro. As notas delas não entram na caixa.");
});

QUnit.test("estado da copia lido em PascalCase e camelCase", function (assert) {
	const expected = {
		status: "Última atualização em 26/12/2026 14:05 — falhou: x",
		unmapped: "Há 1 empresa(s) do add-on fiscal sem filial correspondente no Siagro. As notas delas não entram na caixa.",
	};
	assert.deepEqual(syncStatusView({ LastSuccessAt: "2026-12-26T14:05:00", LastError: "x", UnmappedCompanies: 1 }), expected);
	assert.deepEqual(syncStatusView({ lastSuccessAt: "2026-12-26T14:05:00", lastError: "x", unmappedCompanies: 1 }), expected);
});

QUnit.test("Atualizar agora: erro do servidor ou da chamada", function (assert) {
	const expected = { kind: "error" as const, text: "falhou" };

	assert.deepEqual(syncNowOutcome({ ok: true, data: { Error: "falhou" } }), expected);
	assert.deepEqual(syncNowOutcome({ ok: true, data: { error: "falhou", message: "outra" } }), expected, "Error vence");
	assert.deepEqual(syncNowOutcome({ ok: false, message: "falhou" }), expected);
});

QUnit.test("Atualizar agora: aviso de atualizacao em andamento nao e sucesso", function (assert) {
	const expected = { kind: "info" as const, text: "Já existe uma atualização em andamento." };

	assert.deepEqual(syncNowOutcome({ ok: true, data: { Error: null, Message: expected.text } }), expected);
	assert.deepEqual(syncNowOutcome({ ok: true, data: { error: null, message: expected.text } }), expected);
});

QUnit.test("Atualizar agora: sucesso", function (assert) {
	const expected = { kind: "success" as const, text: "Atualização concluída." };

	assert.deepEqual(syncNowOutcome({ ok: true, data: { NewDocuments: 1, Error: null, Message: null } }), expected);
	assert.deepEqual(syncNowOutcome({ ok: true, data: { newDocuments: 1 } }), expected);
});

QUnit.test("Dar entrada exige linha, permissao, NF nao cancelada e sem entrada", function (assert) {
	const row = { Situation: "Authorized", PurchaseInvoiceDocEntry: null as number };
	assert.strictEqual(canEnter(row, true), true);
	assert.strictEqual(canEnter(null, true), false, "sem linha");
	assert.strictEqual(canEnter({ ...row, Situation: "Cancelled" }, true), false, "cancelada");
	assert.strictEqual(canEnter({ ...row, PurchaseInvoiceDocEntry: 7 }, true), false, "ja com entrada");
	assert.strictEqual(canEnter(row, false), false, "sem permissao");
});

QUnit.test("$select pede o que o controller le da linha e o Excel exporta", function (assert) {
	const selected = SAP_RECEIVED_DFE_LIST_SELECT.split(",");
	["Id", "Situation", "PurchaseInvoiceDocEntry", "AccessKey", "SapDocEntry", "SapIsDraft", "FutureDeliveryRole"]
		.forEach(name => assert.ok(selected.includes(name), name));
});

QUnit.test("linhas do Excel saem com os textos da tela", function (assert) {
	const [row] = sapReceivedDfeExportRows([{
		IssueDate: "2026-12-01T00:00:00-03:00", IssuerName: "Fulano", SapDocEntry: 5, SapIsDraft: true,
		CoverageSituation: "Partial", FutureDeliveryRole: "Mother", Situation: "Cancelled", TotalValue: "10.50",
	}]);
	assert.strictEqual(row.SapPosting, "Rascunho");
	assert.strictEqual(row.CoverageText, "Parcial");
	assert.strictEqual(row.FutureDeliveryText, "NF mãe");
	assert.strictEqual(row.SituationText, "Cancelada");
	assert.strictEqual(row.TotalValue, 10.5);
	assert.strictEqual((row.IssueDate as Date).getTime(), new Date("2026-12-01T00:00:00-03:00").getTime());
	assert.strictEqual(row.IssuerName, "Fulano");
});

// O Spreadsheet descarta `utc` em EdmType.Date e usa o dia em UTC: nota emitida depois das 21h sairia no dia seguinte.
QUnit.test("Excel: a emissao sai no dia local, como na tela", function (assert) {
	const columns = sapReceivedDfeExportColumns(true);

	assert.deepEqual(columns.filter(c => c.property === "IssueDate"),
		[{ label: "Emissão", property: "IssueDate", type: EdmType.DateTime, utc: false, format: "dd/mm/yyyy" }]);
	assert.notOk(columns.some(c => c.type === EdmType.Date), "nenhuma coluna de data em UTC");
	assert.strictEqual(columns.length, 12);
	assert.ok(columns.some(c => c.label === "Entrega futura" && c.property === "FutureDeliveryText"));
});

QUnit.test("Excel: com a cobertura de compra desligada, sem a coluna Entrega futura", function (assert) {
	const off = sapReceivedDfeExportColumns(false).map(c => c.label);
	assert.deepEqual(off, sapReceivedDfeExportColumns(true).map(c => c.label).filter(label => label !== "Entrega futura"));
	assert.strictEqual(off.length, 11);
});

QUnit.test("a view carrega: XML valido e controles conhecidos", function (assert) {
	const done = assert.async();
	const url = sap.ui.require.toUrl("siagrob1/view/sapReceivedDfes/Main.view.xml");
	void fetch(url)
		.then(response => response.text())
		.then(xml => XMLView.create({ definition: xml.replace(/controllerName="[^"]*"/, "") }))
		.then(view => {
			assert.ok(view.byId("sapReceivedDfesTable"), "tabela");
			assert.notOk((view.byId("sapReceivedDfesTable") as Table).isBound("rows"), "linhas ligadas so pelo controller");
			assert.ok(view.byId("sapReceivedDfesFb"), "filterbar");
			view.destroy();
			done();
		})
		.catch((error: unknown) => {
			assert.ok(false, (error as Error)?.message ?? "falha");
			done();
		});
});

type MainInternals = { routeMatched(): Promise<void>; onOpenEntry(ev: unknown): Promise<void> };

const main = Main.prototype as unknown as MainInternals;
const messageBox = MessageBox as unknown as Record<string, unknown>;

QUnit.module("sapReceivedDfes/Main - controller", {
	beforeEach(this: { fetch: typeof window.fetch; error: unknown }) {
		this.fetch = window.fetch;
		this.error = messageBox.error;
	},
	afterEach(this: { fetch: typeof window.fetch; error: unknown }) {
		window.fetch = this.fetch;
		messageBox.error = this.error;
		invalidateFiscalCoverageOptions();
	},
});

QUnit.test("volta a rota: solta as linhas da visita anterior antes de qualquer espera", function (assert) {
	invalidateFiscalCoverageOptions();
	window.fetch = () => new Promise<Response>(() => undefined); // a configuracao nao responde
	const calls: string[] = [];

	void main.routeMatched.call({ table: () => ({ unbindRows: () => calls.push("unbindRows") }) });

	assert.deepEqual(calls, ["unbindRows"]);
});

QUnit.test("Ver entrada: falha de rede vira mensagem e libera a tela", function (assert) {
	const done = assert.async();
	window.fetch = () => Promise.reject(new Error("Failed to fetch"));
	const messages: unknown[] = [];
	messageBox.error = (message: unknown) => { messages.push(message); };
	const busy: boolean[] = [];

	void main.onOpenEntry.call(
		{ api: { purchaseInvoicesLookup: "/x" }, setBusy: (value: boolean) => busy.push(value) },
		{ getSource: () => ({ getBindingContext: () => ({ getProperty: () => 10 }) }) })
		.catch(() => assert.ok(false, "a falha escapou da tela"))
		.then(() => {
			assert.deepEqual(messages, ["Failed to fetch"]);
			assert.deepEqual(busy, [true, false]);
			done();
		});
});

QUnit.module("SapReceivedDfeHelpers - dar entrada");

QUnit.test("previa bloqueada mostra a mensagem do servidor", function (assert) {
	const expected = { kind: "blocked" as const, message: "Esta NF-e foi cancelada na SEFAZ." };

	assert.deepEqual(sapEntryStep({ Mode: "Blocked", Message: "Esta NF-e foi cancelada na SEFAZ." }), expected);
	assert.deepEqual(sapEntryStep({ mode: "Blocked", message: "Esta NF-e foi cancelada na SEFAZ." }), expected);
});

QUnit.test("previa de adocao pergunta com o numero da nota do SAP", function (assert) {
	const expected = {
		kind: "adopt" as const,
		question: "Esta NF-e já está lançada no SAP (nota 139120). O Siagro vai criar o documento de entrada com as linhas "
			+ "da nota do SAP, sem lançar outra. Continuar?",
	};

	assert.deepEqual(sapEntryStep({ Mode: "Adopt", SapDocNum: 139120 }), expected);
	assert.deepEqual(sapEntryStep({ mode: "Adopt", sapDocNum: 139120 }), expected);
});

QUnit.test("lancar e produtor abrem a inclusao, com o aviso quando houver", function (assert) {
	assert.deepEqual(sapEntryStep({ Mode: "Post" }), { kind: "form", warning: "" });
	assert.deepEqual(sapEntryStep({ Mode: "Producer", Warning: "rascunho" }), { kind: "form", warning: "rascunho" });
	assert.deepEqual(sapEntryStep({ mode: "Post", warning: null }), { kind: "form", warning: "" });
});

QUnit.test("resposta sem modo conhecido nunca segue adiante", function (assert) {
	const expected = { kind: "blocked" as const, message: "Não foi possível dar entrada nesta NF-e." };

	assert.deepEqual(sapEntryStep(undefined), expected);
	assert.deepEqual(sapEntryStep({ Mode: "Outro" }), expected);
});

QUnit.test("falha na leitura da configuracao nao e cobertura desligada", function (assert) {
	assert.deepEqual(coverageGate(true, true), { enabled: true, disabled: false, readFailed: false });
	assert.deepEqual(coverageGate(false, true), { enabled: false, disabled: true, readFailed: false });
	assert.deepEqual(coverageGate(false, false), { enabled: false, disabled: false, readFailed: true });
});
