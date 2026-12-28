import {
	normalizeSapIntegrationSettings, isValidSyncInterval, formatLastRunText, groupCodesToKeys, keysToGroupCodes,
	validateCoverageSettings, DEFAULT_CANCELLATION_WARNING_TEXT, branchCancellationDeadlineRefusal,
	checkBranchCancellationDeadline, applyCoverageSwitch, buildSapIntegrationSettingsBody
} from "siagrob1/helpers/SapIntegrationSettingsHelpers";
import formatter from "siagrob1/model/formatter";

QUnit.module("SapIntegrationSettingsHelpers");

const COVERAGE_DEFAULTS = {
	FiscalCoverageEnabled: false, FiscalCoverageStartDate: null as string, PurchaseCoverageEnabled: false, PurchaseCoverageStartDate: null as string, AdvanceBillingEnabled: false, FiscalAdjustmentsEnabled: false,
	CoverageRequireSameItem: true, CoverageToleranceQuantity: 0, CoverageToleranceAmount: 0,
	NfeCancellationDeadlineHours: 24, NfeCancellationWarningText: DEFAULT_CANCELLATION_WARNING_TEXT,
	FutureDeliveryMotherUsageCode: null as number, FutureDeliveryRemittanceUsageCode: null as number,
};

QUnit.test("normaliza PascalCase e camelCase", function (assert) {
	const expected = {
		InvoiceSyncEnabled: true, InvoiceSyncIntervalMinutes: 30, InvoiceSyncLastRunAt: "2026-11-16T10:00:00Z", RuralProducerGroupCodes: "112,113",
		FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01", PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15", AdvanceBillingEnabled: true, FiscalAdjustmentsEnabled: true,
		CoverageRequireSameItem: false, CoverageToleranceQuantity: 0.5, CoverageToleranceAmount: 1.25,
		NfeCancellationDeadlineHours: 48, NfeCancellationWarningText: "Aviso da casa",
		FutureDeliveryMotherUsageCode: 47, FutureDeliveryRemittanceUsageCode: 48,
	};
	assert.deepEqual(normalizeSapIntegrationSettings(
		{ InvoiceSyncEnabled: true, InvoiceSyncIntervalMinutes: 30, InvoiceSyncLastRunAt: "2026-11-16T10:00:00Z", RuralProducerGroupCodes: "112,113",
			FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01T00:00:00Z", PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15T00:00:00", AdvanceBillingEnabled: true, FiscalAdjustmentsEnabled: true,
			CoverageRequireSameItem: false, CoverageToleranceQuantity: 0.5, CoverageToleranceAmount: 1.25,
			NfeCancellationDeadlineHours: 48, NfeCancellationWarningText: "Aviso da casa",
			FutureDeliveryMotherUsageCode: 47, FutureDeliveryRemittanceUsageCode: 48 }), expected, "Pascal");
	assert.deepEqual(normalizeSapIntegrationSettings(
		{ invoiceSyncEnabled: true, invoiceSyncIntervalMinutes: 30, invoiceSyncLastRunAt: "2026-11-16T10:00:00Z", ruralProducerGroupCodes: "112,113",
			fiscalCoverageEnabled: true, fiscalCoverageStartDate: "2026-12-01", purchaseCoverageEnabled: true, purchaseCoverageStartDate: "2026-12-15", advanceBillingEnabled: true, fiscalAdjustmentsEnabled: true,
			coverageRequireSameItem: false, coverageToleranceQuantity: 0.5, coverageToleranceAmount: 1.25,
			nfeCancellationDeadlineHours: 48, nfeCancellationWarningText: "Aviso da casa",
			futureDeliveryMotherUsageCode: 47, futureDeliveryRemittanceUsageCode: 48 }), expected, "camel");
});

QUnit.test("resposta vazia vira padrão desligado e sem última execução", function (assert) {
	assert.deepEqual(normalizeSapIntegrationSettings(undefined),
		{ InvoiceSyncEnabled: false, InvoiceSyncIntervalMinutes: 15, InvoiceSyncLastRunAt: null, RuralProducerGroupCodes: "", ...COVERAGE_DEFAULTS });
	assert.strictEqual(normalizeSapIntegrationSettings({ InvoiceSyncLastRunAt: null }).InvoiceSyncLastRunAt, null);
});

QUnit.test("cobertura: padrões do servidor (mesmo produto sim, prazo 24, texto padrão) e data sem hora", function (assert) {
	const empty = normalizeSapIntegrationSettings({ NfeCancellationWarningText: "  ", FiscalCoverageStartDate: null });
	assert.strictEqual(empty.CoverageRequireSameItem, true);
	assert.strictEqual(empty.NfeCancellationDeadlineHours, 24);
	assert.strictEqual(empty.NfeCancellationWarningText, DEFAULT_CANCELLATION_WARNING_TEXT, "texto em branco vale o padrão");
	assert.strictEqual(empty.FiscalCoverageStartDate, null);
	assert.strictEqual(normalizeSapIntegrationSettings({ fiscalCoverageStartDate: "2026-12-01T00:00:00" }).FiscalCoverageStartDate, "2026-12-01");
});

const validCoverage = () => ({ ...normalizeSapIntegrationSettings(undefined) });

QUnit.test("validateCoverageSettings: padrão e cobertura completa são válidos", function (assert) {
	assert.strictEqual(validateCoverageSettings(validCoverage()), "");
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01", AdvanceBillingEnabled: true }), "");
});

QUnit.test("validateCoverageSettings: ligar sem data de início é recusado", function (assert) {
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), FiscalCoverageEnabled: true }),
		"Informe a data de início da cobertura fiscal.");
});

QUnit.test("validateCoverageSettings: NF antes da expedição exige a cobertura ligada", function (assert) {
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), AdvanceBillingEnabled: true }),
		"A emissão de NF antes da expedição exige a cobertura fiscal ligada.");
});

QUnit.test("validateCoverageSettings: tolerância negativa e prazo menor que 1 hora são recusados", function (assert) {
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), CoverageToleranceQuantity: -0.001 }), "A tolerância não pode ser negativa.");
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), CoverageToleranceAmount: -1 }), "A tolerância não pode ser negativa.");
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), NfeCancellationDeadlineHours: 0 }), "O prazo de cancelamento deve ser de pelo menos 1 hora.");
});

QUnit.test("intervalo válido vai de 1 a 1440, inteiro", function (assert) {
	assert.strictEqual(isValidSyncInterval(1), true);
	assert.strictEqual(isValidSyncInterval(1440), true);
	assert.strictEqual(isValidSyncInterval("30"), true);
	assert.strictEqual(isValidSyncInterval(0), false);
	assert.strictEqual(isValidSyncInterval(1441), false);
	assert.strictEqual(isValidSyncInterval(1.5), false);
	assert.strictEqual(isValidSyncInterval(""), false);
	assert.strictEqual(isValidSyncInterval(undefined), false);
});

QUnit.test("última execução: Nunca sem data, data e hora formatadas com data", function (assert) {
	assert.strictEqual(formatLastRunText(null), "Nunca");
	assert.strictEqual(formatLastRunText(undefined), "Nunca");
	assert.strictEqual(formatLastRunText(""), "Nunca");
	const value = "2026-11-16T10:05:00";
	assert.strictEqual(formatLastRunText(value), formatter.formatDateTime(value));
	assert.ok(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(formatLastRunText(value)), "dd/MM/yyyy HH:mm");
});

QUnit.test("grupos de produtor rural: texto para chaves e de volta", function (assert) {
	assert.deepEqual(groupCodesToKeys("112,113"), ["112", "113"]);
	assert.deepEqual(groupCodesToKeys(" 112 , 113 ,"), ["112", "113"], "espaços e vírgula sobrando");
	assert.deepEqual(groupCodesToKeys(""), []);
	assert.deepEqual(groupCodesToKeys(undefined), []);
	assert.strictEqual(keysToGroupCodes(["114", "112", "112"]), "112,114", "ordenado e sem repetição");
	assert.strictEqual(keysToGroupCodes(["9", "100"]), "9,100", "ordem numérica");
	assert.strictEqual(keysToGroupCodes([]), "", "vazio limpa a lista");
});

QUnit.test("validateCoverageSettings: prazo fracionado é recusado (horas inteiras)", function (assert) {
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), NfeCancellationDeadlineHours: 1.5 }),
		"O prazo de cancelamento deve ser um número inteiro de horas.");
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), NfeCancellationDeadlineHours: 48 }), "");
});

QUnit.test("branchCancellationDeadlineRefusal: vazio ou inteiro a partir de 1", function (assert) {
	const refusal = "Informe o prazo de cancelamento da NF-e em horas inteiras, a partir de 1, ou deixe em branco.";
	assert.strictEqual(branchCancellationDeadlineRefusal(""), "", "vazio vale o da Integração SAP");
	assert.strictEqual(branchCancellationDeadlineRefusal("  "), "");
	assert.strictEqual(branchCancellationDeadlineRefusal(null), "");
	assert.strictEqual(branchCancellationDeadlineRefusal("1"), "");
	assert.strictEqual(branchCancellationDeadlineRefusal("168"), "");
	assert.strictEqual(branchCancellationDeadlineRefusal("0"), refusal);
	assert.strictEqual(branchCancellationDeadlineRefusal("-2"), refusal);
	assert.strictEqual(branchCancellationDeadlineRefusal("1.5"), refusal);
	assert.strictEqual(branchCancellationDeadlineRefusal("1,5"), refusal);
	assert.strictEqual(branchCancellationDeadlineRefusal("abc"), refusal);
});

/* Revisão final F-M6 e F-I2. */

QUnit.test("checkBranchCancellationDeadline: uma checagem só para incluir e alterar a filial", function (assert) {
	const warnings: string[] = [];
	const field = (value: string) => (id: string) => id === "branchNfeCancellationDeadlineHours" ? { getValue: () => value } : null;

	assert.strictEqual(checkBranchCancellationDeadline(field("1,5"), m => warnings.push(m)), false);
	assert.deepEqual(warnings, ["Informe o prazo de cancelamento da NF-e em horas inteiras, a partir de 1, ou deixe em branco."]);
	assert.strictEqual(checkBranchCancellationDeadline(field(""), m => warnings.push(m)), true, "vazio vale o da Integração SAP");
	assert.strictEqual(checkBranchCancellationDeadline(field("48"), m => warnings.push(m)), true);
	assert.strictEqual(checkBranchCancellationDeadline(() => null, m => warnings.push(m)), true, "campo fora da tela (STANDALONE)");
	assert.strictEqual(warnings.length, 1);
});

QUnit.test("validateCoverageSettings: o texto do Input Number (vazio, 1,5) é recusado, nunca arredondado", function (assert) {
	const typed = (text: string) => ({ ...validCoverage(), NfeCancellationDeadlineHours: text as unknown as number });
	assert.strictEqual(validateCoverageSettings(typed("")), "O prazo de cancelamento deve ser de pelo menos 1 hora.");
	assert.strictEqual(validateCoverageSettings(typed("1,5")), "O prazo de cancelamento deve ser um número inteiro de horas.");
	assert.strictEqual(validateCoverageSettings(typed("1.5")), "O prazo de cancelamento deve ser um número inteiro de horas.");
	assert.strictEqual(validateCoverageSettings(typed("48")), "");
});

QUnit.test("validateCoverageSettings: ajustes fiscais exigem a cobertura ligada", function (assert) {
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), FiscalAdjustmentsEnabled: true }),
		"Os ajustes fiscais exigem a cobertura fiscal ligada.");
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01", FiscalAdjustmentsEnabled: true }), "");
});

QUnit.test("applyCoverageSwitch: desligar a cobertura desliga os ajustes; ligar não os religa", function (assert) {
	const on = { ...validCoverage(), FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01", FiscalAdjustmentsEnabled: true };
	const off = applyCoverageSwitch(on, false);
	assert.strictEqual(off.FiscalCoverageEnabled, false);
	assert.strictEqual(off.FiscalAdjustmentsEnabled, false);
	assert.strictEqual(validateCoverageSettings(off), "", "salvável sem passar pela frase de recusa");
	assert.strictEqual(applyCoverageSwitch(off, true).FiscalAdjustmentsEnabled, false);
	assert.strictEqual(applyCoverageSwitch(on, true).FiscalAdjustmentsEnabled, true);
});

QUnit.test("cobertura de compra: validação na ordem do servidor e chave desligada com a cobertura", function (assert) {
	const base = { ...validCoverage(), FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01" };
	assert.strictEqual(validateCoverageSettings({ ...base, PurchaseCoverageEnabled: true }),
		"Informe a data de início da cobertura fiscal de compra.");
	assert.strictEqual(validateCoverageSettings({ ...base, PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15" }), "");
	assert.strictEqual(validateCoverageSettings({ ...validCoverage(), PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15" }),
		"A cobertura fiscal de compra exige a cobertura fiscal ligada.");
	const on = { ...base, PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15" };
	assert.strictEqual(applyCoverageSwitch(on, false).PurchaseCoverageEnabled, false, "desligar a cobertura desliga a compra");
	assert.strictEqual(applyCoverageSwitch(on, true).PurchaseCoverageEnabled, true);
	assert.strictEqual(normalizeSapIntegrationSettings({ PurchaseCoverageStartDate: null }).PurchaseCoverageStartDate, null);
});

QUnit.test("buildSapIntegrationSettingsBody: corpo do salvar, com os campos da compra e os de sempre", function (assert) {
	const state = {
		...validCoverage(), InvoiceSyncEnabled: true, InvoiceSyncIntervalMinutes: "30" as unknown as number,
		RuralProducerGroupKeys: ["113", "112", "112"], FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01",
		PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15", AdvanceBillingEnabled: true,
		FiscalAdjustmentsEnabled: true, CoverageRequireSameItem: false,
		CoverageToleranceQuantity: "0.5" as unknown as number, CoverageToleranceAmount: 1.25,
		NfeCancellationDeadlineHours: "48" as unknown as number, NfeCancellationWarningText: "Aviso",
	};
	assert.deepEqual(buildSapIntegrationSettingsBody(state), {
		InvoiceSyncEnabled: true, InvoiceSyncIntervalMinutes: 30, RuralProducerGroupCodes: "112,113",
		FiscalCoverageEnabled: true, FiscalCoverageStartDate: "2026-12-01",
		PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15",
		AdvanceBillingEnabled: true, FiscalAdjustmentsEnabled: true, CoverageRequireSameItem: false,
		CoverageToleranceQuantity: 0.5, CoverageToleranceAmount: 1.25, NfeCancellationDeadlineHours: 48,
		NfeCancellationWarningText: "Aviso",
		FutureDeliveryMotherUsageCode: null, FutureDeliveryRemittanceUsageCode: null,
	});
});

QUnit.test("buildSapIntegrationSettingsBody: datas vazias viram null e a compra só vai ligada com a cobertura", function (assert) {
	const empty = buildSapIntegrationSettingsBody({ ...validCoverage(), RuralProducerGroupKeys: [], NfeCancellationWarningText: undefined });
	assert.strictEqual(empty.FiscalCoverageStartDate, null);
	assert.strictEqual(empty.PurchaseCoverageStartDate, null);
	assert.strictEqual(empty.PurchaseCoverageEnabled, false);
	assert.strictEqual(empty.NfeCancellationWarningText, "");
	assert.strictEqual(empty.RuralProducerGroupCodes, "");

	const off = buildSapIntegrationSettingsBody({
		...validCoverage(), RuralProducerGroupKeys: [], FiscalCoverageEnabled: false, PurchaseCoverageEnabled: true, PurchaseCoverageStartDate: "2026-12-15",
	});
	assert.strictEqual(off.PurchaseCoverageEnabled, false, "sem a cobertura ligada a compra não vai ligada");
});

QUnit.test("utilizações da entrega futura: ler, guardar no estado e gravar mantém os códigos; campo limpo vai null", function (assert) {
	const read = { ...normalizeSapIntegrationSettings({ FutureDeliveryMotherUsageCode: 47, FutureDeliveryRemittanceUsageCode: 48 }), RuralProducerGroupKeys: [] as string[] };
	const kept = buildSapIntegrationSettingsBody(read);
	assert.strictEqual(kept.FutureDeliveryMotherUsageCode, 47);
	assert.strictEqual(kept.FutureDeliveryRemittanceUsageCode, 48);

	const cleared = buildSapIntegrationSettingsBody({ ...read, FutureDeliveryMotherUsageCode: null });
	assert.strictEqual(cleared.FutureDeliveryMotherUsageCode, null, "null explícito limpa no servidor");
	assert.ok("FutureDeliveryMotherUsageCode" in cleared, "omitir manteria o gravado");
	assert.strictEqual(cleared.FutureDeliveryRemittanceUsageCode, 48, "limpar um não mexe no outro");

	const off = buildSapIntegrationSettingsBody(applyKeepingKeys(read));
	assert.strictEqual(off.FutureDeliveryMotherUsageCode, 47, "desligar a cobertura não apaga as utilizações");
});

function applyKeepingKeys(state: Parameters<typeof buildSapIntegrationSettingsBody>[0]) {
	return { ...applyCoverageSwitch(state, false), RuralProducerGroupKeys: state.RuralProducerGroupKeys };
}
