import {
	PAYMENT_MEANS, PAYMENT_START_RULES, paymentPreviewUrl, certificateDaysToExpire, certificateState, environmentCode, readFileAsBase64, nfeOutcomeMessage, isManualTaxDocumentBlocked,
	danfeViewerOptions, isValidNfeCancelJustification, canCancelNfe, needsNfeCancellationCompletion, isReversibleNfeStatus,
	normalizeNfeCorrectionText, invalidNfeCorrectionChars, isValidNfeCorrectionText, canSendNfeCorrection, correctionViewerOptions, pickNfeCorrectionPrefill, canVoidNfeNumber, canTransmitNfe, nfeProcessingText, isIssuedBySiagroInSap,
	isLinkedToSapInvoice, sefazActionsAvailable, cancelsThroughSefaz, isTransmitNfeVisible, sapStatusRefreshMessage, fiscalComplementUsageFilter,
	fiscalFilesAvailable, sapCancellationInProgress, cancelsThroughSap, isCancelEnabled,
	SAP_CANCEL_WAITING_SEFAZ, SAP_CANCEL_WAITING_SAP,
	salesReturnTaxDocumentState, salesReturnTaxDocumentText, salesReturnTaxDocumentStatusState,
	isSalesReturnTaxDocumentPending, isConfirmButtonVisible, canTransmitSalesReturnNfe, canInformSalesReturnTaxDocument,
	canRemoveSalesReturnTaxDocument, canCompleteNfeConfirmation, onlyDigits, accessKeyCounterText,
	numberAndSeriesFromAccessKey, isReturnTaxDocumentFormComplete, NFE_ACCESS_KEY_LENGTH, normalizeAccessKeyInput,
	salesInvoiceCancelRoute, salesReturnTaxDocumentLabel, salesReturnTaxDocumentLabelState, nfeStatusText, nfeStatusState,
	isSalesInvoiceReverseVisible, salesInvoiceNfeStatusFilter, taxDocumentNumberSeriesText,
} from "siagrob1/helpers/NfeHelpers";
import type { NfeOutcome } from "siagrob1/helpers/NfeHelpers";

QUnit.module("NfeHelpers - condição de pagamento");

QUnit.test("meios de pagamento são os que o servidor aceita", function (assert) {
	assert.deepEqual(PAYMENT_MEANS.map((m) => m.key), ["01", "03", "04", "15", "16", "17", "18", "90", "99"]);
	assert.strictEqual(PAYMENT_MEANS.find((m) => m.key === "15")?.text, "15 - Boleto bancário");
});

QUnit.test("início da contagem usa os nomes do enum", function (assert) {
	assert.deepEqual(PAYMENT_START_RULES.map((r) => r.key), ["IssueDate", "NextMonth"]);
});

QUnit.test("URL da prévia leva os literais do OData, com os dias entre aspas e codificados", function (assert) {
	assert.strictEqual(
		paymentPreviewUrl("30,60", "NextMonth", "15", 1000.5, "2026-10-02"),
		"/odata/PaymentConditionsPreview(Days='30%2C60',StartRule=2,PaymentMeans='15',Total=1000.5,IssueDate=2026-10-02)"
	);
});

QUnit.test("total com vírgula ou vazio não quebra a URL", function (assert) {
	assert.ok(paymentPreviewUrl("0", "IssueDate", "17", Number("abc"), "2026-10-02").includes("Total=0,"));
});

QUnit.module("NfeHelpers - certificado e ambiente");

QUnit.test("dias para vencer contam a partir de hoje", function (assert) {
	const today = new Date(2026, 9, 2);
	assert.strictEqual(certificateDaysToExpire("2026-10-12T15:00:00-03:00", today), 10);
	assert.strictEqual(certificateDaysToExpire("2026-09-30T00:00:00-03:00", today), -2);
	assert.strictEqual(certificateDaysToExpire(undefined, today), undefined);
});

QUnit.test("situação do certificado: vencido, perto de vencer, ok", function (assert) {
	assert.strictEqual(certificateState(-1), "Error");
	assert.strictEqual(certificateState(29), "Warning");
	assert.strictEqual(certificateState(30), "Success");
	assert.strictEqual(certificateState(undefined), "None");
});

QUnit.test("ambiente vai ao servidor pelo número do enum", function (assert) {
	assert.strictEqual(environmentCode("Production"), 1);
	assert.strictEqual(environmentCode("Homologation"), 2);
	assert.strictEqual(environmentCode(undefined), 2);
});

QUnit.test("arquivo binário vira base64 sem perder bytes fora do UTF-8", function (assert) {
	const bytes = [0x00, 0xff, 0x80, 0x7f, 0xc3, 0x28];
	const file = new File([new Uint8Array(bytes)], "cert.pfx");

	const done = assert.async();
	assert.expect(2);

	void readFileAsBase64(file).then((base64) => {
		assert.notOk(base64.includes("data:"), "sem o prefixo data:");
		assert.deepEqual(Array.from(atob(base64), (c) => c.charCodeAt(0)), bytes);
		done();
	});
});

QUnit.module("NfeHelpers - desfecho da emissão");

QUnit.test("autorizada e confirmada é sucesso", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Authorized", InvoiceStatus: "Confirmed" }),
		{ type: "success", text: "NF-e autorizada e documento confirmado." });
});

QUnit.test("autorizada com confirmação falha pede Concluir confirmação", function (assert) {
	const message = nfeOutcomeMessage({ NfeStatus: "Authorized", ConfirmationError: "Liberação sem saldo." });
	assert.strictEqual(message.type, "warning");
	assert.ok(message.text.includes("Liberação sem saldo."));
	assert.ok(message.text.includes("Concluir confirmação"));
});

QUnit.test("rejeitada mostra código e motivo", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Rejected", StatusCode: "209", Reason: "IE do emitente inválida" }),
		{ type: "error", text: "NF-e rejeitada: 209 - IE do emitente inválida" });
});

QUnit.test("rejeição local, sem código, mostra só o motivo", function (assert) {
	assert.strictEqual(nfeOutcomeMessage({ NfeStatus: "Rejected", Reason: "Rejeitada na validação local" }).text,
		"NF-e rejeitada: Rejeitada na validação local");
});

QUnit.test("em processamento é aviso com o motivo", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Processing", Reason: "Sem resposta da SEFAZ — use Consultar situação." }),
		{ type: "warning", text: "Sem resposta da SEFAZ — use Consultar situação." });
});

QUnit.test("denegada é erro", function (assert) {
	assert.strictEqual(nfeOutcomeMessage({ NfeStatus: "Denied", StatusCode: "302", Reason: "Uso Denegado" }).type, "error");
});

QUnit.test("autorizada sem confirmação não diz que o documento foi confirmado", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Authorized", InvoiceStatus: "Pending" }),
		{ type: "success", text: "NF-e autorizada." });
});

QUnit.test("consulta de autorizada com outro retorno mostra a situação na SEFAZ", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Authorized", StatusCode: "217", Reason: "NF-e não consta na base de dados da SEFAZ" }),
		{ type: "warning", text: "Situação na SEFAZ: 217 - NF-e não consta na base de dados da SEFAZ" });
});

QUnit.test("autorizada com 100 ou 150 segue como sucesso", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Authorized", InvoiceStatus: "Confirmed", StatusCode: "100", Reason: "Autorizado o uso da NF-e" }),
		{ type: "success", text: "NF-e autorizada e documento confirmado." });
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Authorized", StatusCode: "150", Reason: "Autorizado o uso da NF-e, autorização fora de prazo" }),
		{ type: "success", text: "NF-e autorizada." });
});

QUnit.module("NfeHelpers - Informar Nota Fiscal manual");

QUnit.test("regra de bloqueio por situação, trava e tipo", function (assert) {
	assert.strictEqual(isManualTaxDocumentBlocked("None", false, "Normal"), false, "SAPB1/None");
	assert.strictEqual(isManualTaxDocumentBlocked("None", false, "Normal", false, "Nfe"), false, "MH Agro, sem trava, tipo NF-e");
	assert.strictEqual(isManualTaxDocumentBlocked("None", true, "Normal"), true, "CEAGUI Normal");
	assert.strictEqual(isManualTaxDocumentBlocked("None", true, "Return"), false, "CEAGUI devolução");
	assert.strictEqual(isManualTaxDocumentBlocked("None", true, "Return", true), true, "CEAGUI devolução própria");
	assert.strictEqual(isManualTaxDocumentBlocked("None", false, "Return", true), true, "devolução própria vem da emissão");
	assert.strictEqual(isManualTaxDocumentBlocked("Authorized", false, "Normal"), true, "já emitida");
	assert.strictEqual(isManualTaxDocumentBlocked(undefined, false, "Normal"), false, "status indefinido");
	assert.strictEqual(isManualTaxDocumentBlocked(null, false, "Normal"), false, "status nulo");
});

QUnit.test("documento do tipo Outro aceita número digitado na filial que emite", function (assert) {
	assert.strictEqual(isManualTaxDocumentBlocked("None", true, "Normal", false, "Other"), false, "CEAGUI Normal tipo Outro");
	assert.strictEqual(isManualTaxDocumentBlocked("None", true, "Normal", false, "Nfe"), true, "CEAGUI Normal tipo NF-e");
	assert.strictEqual(isManualTaxDocumentBlocked("Rejected", true, "Normal", false, "Other"), true, "já foi à SEFAZ");
});

QUnit.module("NfeHelpers - visualizador do DANFE");

QUnit.test("título com número sem zeros à esquerda e série; arquivo com a chave, como o XML", function (assert) {
	assert.deepEqual(
		danfeViewerOptions({
			ChaveNFe: "35261068583898000101550090000000091119608953", TaxDocumentNumber: "000000009", TaxDocumentSeries: "9",
		}),
		{ title: "DANFE – NF-e nº 9 série 9", fileName: "35261068583898000101550090000000091119608953-danfe.pdf" },
	);
});

QUnit.test("sem série, o título fica só com o número", function (assert) {
	assert.strictEqual(
		danfeViewerOptions({ ChaveNFe: "1", TaxDocumentNumber: "000000123", TaxDocumentSeries: null }).title,
		"DANFE – NF-e nº 123",
	);
});

QUnit.test("sem número, o título é só DANFE", function (assert) {
	assert.strictEqual(
		danfeViewerOptions({ ChaveNFe: "1", TaxDocumentNumber: "  ", TaxDocumentSeries: "9" }).title, "DANFE",
	);
	assert.strictEqual(danfeViewerOptions({ ChaveNFe: "1", TaxDocumentNumber: null, TaxDocumentSeries: null }).title, "DANFE");
});

QUnit.test("número todo zero vira 0, não some", function (assert) {
	assert.strictEqual(
		danfeViewerOptions({ ChaveNFe: "1", TaxDocumentNumber: "000", TaxDocumentSeries: "1" }).title, "DANFE – NF-e nº 0 série 1",
	);
});

QUnit.test("sem chave, o arquivo se chama danfe.pdf", function (assert) {
	assert.strictEqual(
		danfeViewerOptions({ ChaveNFe: null, TaxDocumentNumber: "9", TaxDocumentSeries: "9" }).fileName, "danfe.pdf",
	);
});

QUnit.module("NfeHelpers - cancelamento");

QUnit.test("justificativa conta depois do trim, de 15 a 255", function (assert) {
	assert.strictEqual(isValidNfeCancelJustification("   curta demais "), false);
	assert.strictEqual(isValidNfeCancelJustification("  Venda desfeita pelo cliente  "), true);
	assert.strictEqual(isValidNfeCancelJustification("x".repeat(255)), true);
	assert.strictEqual(isValidNfeCancelJustification("x".repeat(256)), false);
});

QUnit.test("só NF-e autorizada de documento ativo é cancelável", function (assert) {
	assert.strictEqual(canCancelNfe("Authorized", "Confirmed"), true);
	assert.strictEqual(canCancelNfe("Authorized", "Pending"), true);
	assert.strictEqual(canCancelNfe("Authorized", "Cancelled"), false);
	assert.strictEqual(canCancelNfe("Processing", "Pending"), false);
	assert.strictEqual(canCancelNfe("Cancelled", "Confirmed"), false);
});

QUnit.test("concluir cancelamento só com NF-e cancelada e documento ativo", function (assert) {
	assert.strictEqual(needsNfeCancellationCompletion("Cancelled", "Confirmed"), true);
	assert.strictEqual(needsNfeCancellationCompletion("Cancelled", "Cancelled"), false);
	assert.strictEqual(needsNfeCancellationCompletion("Authorized", "Confirmed"), false);
});

QUnit.test("estorno só sem NF-e emitida", function (assert) {
	assert.strictEqual(isReversibleNfeStatus(undefined), true);
	assert.strictEqual(isReversibleNfeStatus("None"), true);
	assert.strictEqual(isReversibleNfeStatus("Rejected"), true);
	assert.strictEqual(isReversibleNfeStatus("Processing"), false);
	assert.strictEqual(isReversibleNfeStatus("Authorized"), false);
	assert.strictEqual(isReversibleNfeStatus("Cancelled"), false);
});

QUnit.test("desfecho do cancelamento", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Cancelled", InvoiceStatus: "Cancelled" }),
		{ type: "success", text: "NF-e cancelada e documento cancelado." });
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Cancelled", InvoiceStatus: "Confirmed", CancellationError: "Liberação travada." }),
		{ type: "warning", text: "NF-e cancelada na SEFAZ, mas o cancelamento do documento falhou: Liberação travada. Corrija e use Concluir cancelamento." });
});

QUnit.module("NfeHelpers - carta de correção");

QUnit.test("texto é normalizado como no servidor", function (assert) {
	assert.strictEqual(normalizeNfeCorrectionText("  Placa\r\nABC\t  1  "), "Placa ABC 1");
	assert.strictEqual(normalizeNfeCorrectionText("“X” – ‘Y’…"), "\"X\" - 'Y'...");
	assert.strictEqual(normalizeNfeCorrectionText(null), "");
});

QUnit.test("espaço em branco segue char.IsWhiteSpace do .NET", function (assert) {
	const bom = String.fromCharCode(0xFEFF);
	assert.strictEqual(normalizeNfeCorrectionText(bom + "abc"), bom + "abc");
	assert.deepEqual(invalidNfeCorrectionChars(bom + "abc"), [bom]);
	assert.strictEqual(normalizeNfeCorrectionText("abc" + String.fromCharCode(0x85)), "abc");
});

QUnit.test("caracteres fora do Latin-1 são apontados uma vez", function (assert) {
	assert.deepEqual(invalidNfeCorrectionChars("Valor € errado ✓ e € de novo"), ["€", "✓"]);
	assert.deepEqual(invalidNfeCorrectionChars("Correção do endereço nº 10"), []);
});

QUnit.test("texto válido tem 15 a 1000 caracteres normalizados e nada fora do Latin-1", function (assert) {
	assert.notOk(isValidNfeCorrectionText("curta    \n   "));
	assert.ok(isValidNfeCorrectionText("x".repeat(15)));
	assert.ok(isValidNfeCorrectionText("x".repeat(1000)));
	assert.notOk(isValidNfeCorrectionText("x".repeat(1001)));
	assert.notOk(isValidNfeCorrectionText("Texto longo o bastante €"));
});

QUnit.test("carta só para NF-e autorizada de documento ativo e emissão própria", function (assert) {
	assert.ok(canSendNfeCorrection("Authorized", "Confirmed"));
	assert.ok(canSendNfeCorrection("Authorized", "Pending", "Own"));
	assert.notOk(canSendNfeCorrection("Authorized", "Confirmed", "ThirdParty"));
	assert.notOk(canSendNfeCorrection("Authorized", "Cancelled"));
	assert.notOk(canSendNfeCorrection("Cancelled", "Cancelled"));
	assert.notOk(canSendNfeCorrection("Processing", "Pending"));
});

QUnit.test("título e arquivo do PDF da carta", function (assert) {
	assert.deepEqual(
		correctionViewerOptions({ ChaveNFe: "3526", TaxDocumentNumber: "000000009", TaxDocumentSeries: "9" }, 2),
		{ title: "Carta de Correção nº 2 – NF-e nº 9 série 9", fileName: "3526-cce-2.pdf" });
});

QUnit.test("consulta avisa as cartas importadas", function (assert) {
	const message = nfeOutcomeMessage({ NfeStatus: "Authorized", StatusCode: "100", InvoiceStatus: "Confirmed", ImportedCorrections: 2 } as NfeOutcome);
	assert.strictEqual(message.type, "success");
	assert.ok(message.text.endsWith(" 2 carta(s) de correção importada(s) da SEFAZ."));
});

QUnit.module("NfeHelpers - texto da carta de correção reaberto");

QUnit.test("texto que falhou no mesmo documento vence a última carta registrada", function (assert) {
	assert.strictEqual(pickNfeCorrectionPrefill({ key: "k1", text: "texto digitado" }, "k1", "carta registrada"), "texto digitado");
});

QUnit.test("texto que falhou em outro documento é ignorado", function (assert) {
	assert.strictEqual(pickNfeCorrectionPrefill({ key: "k2", text: "texto digitado" }, "k1", "carta registrada"), "carta registrada");
});

QUnit.test("sem falha guardada usa a última carta registrada", function (assert) {
	assert.strictEqual(pickNfeCorrectionPrefill(undefined, "k1", "carta registrada"), "carta registrada");
});

QUnit.module("NfeHelpers - inutilização da numeração");

QUnit.test("só documento cancelado com NF-e rejeitada (e entrada própria)", function (assert) {
	assert.strictEqual(canVoidNfeNumber("Rejected", "Cancelled"), true);
	assert.strictEqual(canVoidNfeNumber("Rejected", "Cancelled", "Own"), true);
	assert.strictEqual(canVoidNfeNumber("Rejected", "Cancelled", "ThirdParty"), false);
	assert.strictEqual(canVoidNfeNumber("Rejected", "Confirmed"), false);
	assert.strictEqual(canVoidNfeNumber("Processing", "Cancelled"), false);
	assert.strictEqual(canVoidNfeNumber("Denied", "Cancelled"), false);
	assert.strictEqual(canVoidNfeNumber("Voided", "Cancelled"), false);
	assert.strictEqual(canVoidNfeNumber(undefined, undefined), false);
});

QUnit.test("desfecho da inutilização: 102 é sucesso, 256/563 é aviso sem comprovante", function (assert) {
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Voided", StatusCode: "102", Reason: "Inutilização de número homologado" }),
		{ type: "success", text: "Numeração da NF-e inutilizada." });
	assert.deepEqual(nfeOutcomeMessage({ NfeStatus: "Voided", StatusCode: "256", Reason: "Rejeição: já inutilizada" }),
		{ type: "warning", text: "Numeração já inutilizada na SEFAZ (256 - Rejeição: já inutilizada): o comprovante não está disponível." });
});

QUnit.module("NfeHelpers - fluxo de NF-e do documento de saída");

QUnit.test("transmitir em SAPB1 exige esboço e nota ainda inexistente", function (assert) {
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "None", SapDraftEntry: 131416, SapDocEntry: null }, true), true);
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "Rejected", SapDraftEntry: 131416, SapDocEntry: 310026 }, true), false, "nota já existe no SAP");
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "None", SapDraftEntry: null }, true), false, "sem esboço");
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Pending", NfeStatus: "None", SapDraftEntry: 131416 }, true), false, "não confirmado");
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "Rejected" }, false), true, "STANDALONE retransmite a rejeitada");
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "None" }, false), true);
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "Authorized" }, false), false);
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Pending", NfeStatus: "None" }, false), false);
});

QUnit.test("modo ainda desconhecido não oferece transmissão em nenhuma regra", function (assert) {
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "None" }, undefined), false);
	assert.strictEqual(canTransmitNfe({ InvoiceStatus: "Confirmed", NfeStatus: "None", SapDraftEntry: 1 }, undefined), false);
});

QUnit.test("situação em processamento", function (assert) {
	assert.strictEqual(nfeProcessingText(true), "Aguardando autorização do SAP");
	assert.strictEqual(nfeProcessingText(false), "Em processamento");
});

QUnit.test("documento emitido pelo Siagro não aceita Informar Nota Fiscal", function (assert) {
	assert.strictEqual(isIssuedBySiagroInSap(131416), true);
	assert.strictEqual(isIssuedBySiagroInSap(null), false);
	assert.strictEqual(isIssuedBySiagroInSap(undefined), false);
});

QUnit.test("vínculo antigo com a NF do SAP: nota vinculada sem esboço", function (assert) {
	assert.strictEqual(isLinkedToSapInvoice(310026, null), true);
	assert.strictEqual(isLinkedToSapInvoice(310026, 131416), false, "emitido pelo Siagro: outra mensagem");
	assert.strictEqual(isLinkedToSapInvoice(null, null), false);
	assert.strictEqual(isLinkedToSapInvoice(undefined, undefined), false);
});

QUnit.test("ações de SEFAZ só no STANDALONE conhecido", function (assert) {
	assert.strictEqual(sefazActionsAvailable(false), true, "STANDALONE");
	assert.strictEqual(sefazActionsAvailable(true), false, "SAPB1: quem transmite é o add-on do SAP");
	assert.strictEqual(sefazActionsAvailable(undefined), false, "modo desconhecido");
});

QUnit.test("Cancelar vai pela SEFAZ só no STANDALONE e sem esboço do SAP", function (assert) {
	const authorized = { NfeStatus: "Authorized", InvoiceStatus: "Confirmed" };
	assert.strictEqual(cancelsThroughSefaz(authorized, false), true, "STANDALONE igual a hoje");
	assert.strictEqual(cancelsThroughSefaz(authorized, true), false, "SAPB1: cancelamento comum");
	assert.strictEqual(cancelsThroughSefaz(authorized, undefined), false, "modo desconhecido");
	assert.strictEqual(cancelsThroughSefaz({ ...authorized, SapDraftEntry: 131416 }, false), false, "emitido pelo SAP");
	assert.strictEqual(cancelsThroughSefaz({ NfeStatus: "None", InvoiceStatus: "Confirmed" }, false), false);
	assert.strictEqual(cancelsThroughSefaz({ NfeStatus: "Authorized", InvoiceStatus: "Cancelled" }, false), false);
});

QUnit.test("Transmitir NF-e visível: SAPB1 exige o esboço; STANDALONE como antes", function (assert) {
	const doc = { InvoiceType: "Normal", IsNfeReturn: false, TaxDocumentKind: "Nfe" };
	assert.strictEqual(isTransmitNfeVisible(doc, true, false), true, "STANDALONE");
	assert.strictEqual(isTransmitNfeVisible(doc, true, undefined), true, "modo desconhecido segue a regra de sempre");
	assert.strictEqual(isTransmitNfeVisible(doc, true, true), false, "SAPB1 sem esboço");
	assert.strictEqual(isTransmitNfeVisible({ ...doc, SapDraftEntry: 131416 }, true, true), true, "SAPB1 com esboço");
	assert.strictEqual(isTransmitNfeVisible({ ...doc, SapDraftEntry: 131416 }, false, true), false, "filial desligada");
	assert.strictEqual(isTransmitNfeVisible({ ...doc, IsNfeReturn: true }, true, false), false, "devolução própria");
	assert.strictEqual(isTransmitNfeVisible({ ...doc, TaxDocumentKind: "Other" }, true, false), false);
	assert.strictEqual(isTransmitNfeVisible({ ...doc, InvoiceType: "IcmsComplement" }, true, false), false);
});

QUnit.test("Atualizar situação: não transmitida e aguardando o SAP têm texto próprio", function (assert) {
	assert.deepEqual(sapStatusRefreshMessage({ NfeStatus: "None" }),
		{ type: "success", text: "Situação atualizada: a nota ainda não foi transmitida." });
	assert.deepEqual(sapStatusRefreshMessage({ NfeStatus: "Processing" }),
		{ type: "success", text: "Situação atualizada: aguardando autorização do SAP." });
	assert.deepEqual(sapStatusRefreshMessage({ NfeStatus: "Authorized", InvoiceStatus: "Confirmed" }),
		nfeOutcomeMessage({ NfeStatus: "Authorized", InvoiceStatus: "Confirmed" }), "demais desfechos: os da transmissão");
	assert.strictEqual(sapStatusRefreshMessage({ NfeStatus: "Rejected", StatusCode: "539", Reason: "Duplicidade" }).type, "error");
});

QUnit.test("natureza do Complemento Fiscal: só Saída no STANDALONE, sem filtro de direção em SAPB1", function (assert) {
	assert.strictEqual(fiscalComplementUsageFilter(false), "Direction eq 'Outgoing'");
	assert.strictEqual(fiscalComplementUsageFilter(true), undefined);
});

QUnit.module("NfeHelpers - DANFE/XML e cancelamento em SAPB1 (TaxPlus)");

QUnit.test("DANFE e XML em SAPB1 só da NF-e autorizada com a nota no SAP", function (assert) {
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Authorized", SapDocEntry: 10 }, true), true);
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Cancelled", SapDocEntry: 10 }, true), false, "cancelada");
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Authorized" }, true), false, "sem SapDocEntry");
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Authorized", SapDocEntry: null }, true), false);
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Processing", SapDocEntry: 10 }, true), false);
});

QUnit.test("DANFE e XML no STANDALONE seguem como antes e modo desconhecido não oferece", function (assert) {
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Cancelled" }, false), true);
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Authorized" }, false), true);
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Rejected" }, false), false);
	assert.strictEqual(fiscalFilesAvailable({ NfeStatus: "Authorized", SapDocEntry: 10 }, undefined), false);
});

QUnit.test("cancelamento em andamento no TaxPlus é reconhecido pelos dois textos do servidor", function (assert) {
	assert.strictEqual(sapCancellationInProgress(SAP_CANCEL_WAITING_SEFAZ), true);
	assert.strictEqual(sapCancellationInProgress(SAP_CANCEL_WAITING_SAP), true);
	assert.strictEqual(sapCancellationInProgress("Cancelamento da NF-e solicitado ao TaxPlus. Aguardando a SEFAZ."), true);
	assert.strictEqual(sapCancellationInProgress("NF-e cancelada na SEFAZ. Aguardando o cancelamento da nota no SAP."), true);
	assert.strictEqual(sapCancellationInProgress("Autorizado o uso da NF-e"), false);
	assert.strictEqual(sapCancellationInProgress(undefined), false);
	assert.strictEqual(sapCancellationInProgress(null), false);
});

QUnit.test("cancela pelo TaxPlus: SAPB1, esboço e nota no SAP, autorizada ou cancelamento em andamento", function (assert) {
	const doc = { NfeStatus: "Authorized", InvoiceStatus: "Confirmed", SapDraftEntry: 5, SapDocEntry: 10 };
	assert.strictEqual(cancelsThroughSap(doc, true), true);
	assert.strictEqual(cancelsThroughSap(doc, false), false, "STANDALONE");
	assert.strictEqual(cancelsThroughSap(doc, undefined), false, "modo desconhecido");
	assert.strictEqual(cancelsThroughSap({ ...doc, SapDraftEntry: null }, true), false, "sem esboço");
	assert.strictEqual(cancelsThroughSap({ ...doc, SapDocEntry: null }, true), false, "sem nota");
	assert.strictEqual(cancelsThroughSap({ ...doc, InvoiceStatus: "Cancelled" }, true), false);
	assert.strictEqual(cancelsThroughSap({ ...doc, NfeStatus: "None" }, true), false);
	assert.strictEqual(
		cancelsThroughSap({ ...doc, NfeStatus: "Cancelled", NfeStatusReason: SAP_CANCEL_WAITING_SAP }, true), true,
		"cancelada na SEFAZ, falta o SAP");
});

QUnit.test("botão Cancelar: regra de sempre, mais o cancelamento do TaxPlus em andamento", function (assert) {
	assert.strictEqual(isCancelEnabled("Confirmed", "None", undefined, false), true);
	assert.strictEqual(isCancelEnabled("Confirmed", "Processing", undefined, false), false);
	assert.strictEqual(isCancelEnabled("Confirmed", "Cancelled", undefined, false), false);
	assert.strictEqual(isCancelEnabled("Cancelled", "Authorized", undefined, false), false);
	assert.strictEqual(isCancelEnabled("Confirmed", "Processing", SAP_CANCEL_WAITING_SEFAZ, true), true, "continua o pedido");
	assert.strictEqual(isCancelEnabled("Confirmed", "Cancelled", SAP_CANCEL_WAITING_SAP, true), true);
	assert.strictEqual(isCancelEnabled("Cancelled", "Cancelled", SAP_CANCEL_WAITING_SAP, true), false);
	assert.strictEqual(isCancelEnabled("Confirmed", "Processing", SAP_CANCEL_WAITING_SEFAZ, false), false, "STANDALONE");
});

QUnit.module("NfeHelpers - nota da devolução de venda (GAC-1226)");

const RETURN_DOC = {
	IsNfeReturn: true, InvoiceStatus: "Confirmed", NfeStatus: "None", TaxDocumentIssuedByThirdParty: false,
	SapDraftEntry: null as number, SapDocEntry: null as number, NfeConfirmationError: null as string,
};

QUnit.test("estado espelha SalesReturnTaxDocument.StateOf do servidor", function (assert) {
	assert.strictEqual(salesReturnTaxDocumentState(RETURN_DOC), "Pending");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, NfeStatus: undefined }), "Pending", "sem NF-e");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, NfeStatus: "Authorized" }), "Issued");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, NfeStatus: "Processing" }), "Processing");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, NfeStatus: "Rejected" }), "Rejected");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, NfeStatus: "Denied" }), "Rejected");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, TaxDocumentIssuedByThirdParty: true }), "Informed");
	assert.strictEqual(
		salesReturnTaxDocumentState({ ...RETURN_DOC, TaxDocumentIssuedByThirdParty: true, NfeStatus: "Rejected" }), "Informed",
		"nota informada vence a situação da NF-e");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, InvoiceStatus: "Pending" }), "Pending",
		"devolução ainda não confirmada também está com nota pendente");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, InvoiceStatus: "Cancelled" }), "NotTracked");
	assert.strictEqual(salesReturnTaxDocumentState({ ...RETURN_DOC, IsNfeReturn: false }), "NotTracked");
	assert.strictEqual(salesReturnTaxDocumentState(undefined), "NotTracked");
});

QUnit.test("nota pendente (acionável) = confirmada e pendente ou rejeitada", function (assert) {
	assert.strictEqual(isSalesReturnTaxDocumentPending(RETURN_DOC), true);
	assert.strictEqual(isSalesReturnTaxDocumentPending({ ...RETURN_DOC, NfeStatus: "Rejected" }), true);
	assert.strictEqual(isSalesReturnTaxDocumentPending({ ...RETURN_DOC, InvoiceStatus: "Pending" }), false);
	assert.strictEqual(isSalesReturnTaxDocumentPending({ ...RETURN_DOC, NfeStatus: "Processing" }), false);
	assert.strictEqual(isSalesReturnTaxDocumentPending({ ...RETURN_DOC, NfeStatus: "Authorized" }), false);
	assert.strictEqual(isSalesReturnTaxDocumentPending({ ...RETURN_DOC, TaxDocumentIssuedByThirdParty: true }), false);
	assert.strictEqual(isSalesReturnTaxDocumentPending({ ...RETURN_DOC, IsNfeReturn: false }), false);
});

QUnit.test("texto e cor da situação da nota", function (assert) {
	assert.strictEqual(salesReturnTaxDocumentText("Pending", false), "Nota pendente");
	assert.strictEqual(salesReturnTaxDocumentText("Rejected", false), "Nota pendente (NF-e rejeitada)");
	assert.strictEqual(salesReturnTaxDocumentText("Processing", false), nfeProcessingText(false));
	assert.strictEqual(salesReturnTaxDocumentText("Processing", true), nfeProcessingText(true));
	assert.strictEqual(salesReturnTaxDocumentText("Issued", false), "Autorizada");
	assert.strictEqual(salesReturnTaxDocumentText("Informed", true), "Nota do cliente informada");
	assert.strictEqual(salesReturnTaxDocumentText("NotTracked", false), "");
	assert.strictEqual(salesReturnTaxDocumentStatusState("Pending"), "Warning");
	assert.strictEqual(salesReturnTaxDocumentStatusState("Rejected"), "Error");
	assert.strictEqual(salesReturnTaxDocumentStatusState("Processing"), "Warning");
	assert.strictEqual(salesReturnTaxDocumentStatusState("Issued"), "Success");
	assert.strictEqual(salesReturnTaxDocumentStatusState("Informed"), "Success");
	assert.strictEqual(salesReturnTaxDocumentStatusState("NotTracked"), "None");
});

QUnit.test("Confirmar: visível também na devolução própria; só o complemento de ICMS não confirma à mão", function (assert) {
	assert.strictEqual(isConfirmButtonVisible("Normal"), true);
	assert.strictEqual(isConfirmButtonVisible("Return"), true);
	assert.strictEqual(isConfirmButtonVisible("IcmsComplement"), false);
});

QUnit.test("Transmitir NF-e da devolução: STANDALONE com nota pendente; SAPB1 pela regra atual; modo desconhecido nada", function (assert) {
	assert.strictEqual(canTransmitSalesReturnNfe(RETURN_DOC, false), true);
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, NfeStatus: "Rejected" }, false), true, "rejeitada: corrige e transmite");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, NfeStatus: "Denied" }, false), false, "denegada não retransmite");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, InvoiceStatus: "Pending" }, false), false,
		"pendente segue no Emitir NF-e");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, TaxDocumentIssuedByThirdParty: true }, false), false,
		"com nota informada some");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, NfeStatus: "Authorized" }, false), false);
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, IsNfeReturn: false }, false), false);
	assert.strictEqual(canTransmitSalesReturnNfe(RETURN_DOC, undefined), false, "modo desconhecido");
	assert.strictEqual(canTransmitSalesReturnNfe(RETURN_DOC, true), true,
		"SAPB1 sem esboço: o Transmitir recria o esboço (rodada residual R1)");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, SapDraftEntry: 7 }, true), true, "SAPB1 com esboço");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...RETURN_DOC, SapDraftEntry: 7, SapDocEntry: 9 }, true), false);
});

QUnit.test("Informar Nota Fiscal: nota pendente nos dois modos, nunca com NF-e denegada/cancelada/inutilizada", function (assert) {
	assert.strictEqual(canInformSalesReturnTaxDocument(RETURN_DOC, false), true);
	assert.strictEqual(canInformSalesReturnTaxDocument(RETURN_DOC, true), true);
	assert.strictEqual(canInformSalesReturnTaxDocument(RETURN_DOC, undefined), false, "modo desconhecido");
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, NfeStatus: "Rejected" }, false), true);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, NfeStatus: "Denied" }, false), false);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, NfeStatus: "Cancelled" }, false), false);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, NfeStatus: "Voided" }, false), false);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, NfeStatus: "Processing" }, false), false);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, NfeStatus: "Authorized" }, false), false);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, InvoiceStatus: "Pending" }, false), false,
		"confirma antes de informar");
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, TaxDocumentIssuedByThirdParty: true }, false), false);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, IsNfeReturn: false }, false), false);
});

QUnit.test("Remover nota informada: só STANDALONE, só com nota informada", function (assert) {
	const informed = { ...RETURN_DOC, TaxDocumentIssuedByThirdParty: true };
	assert.strictEqual(canRemoveSalesReturnTaxDocument(informed, false), true);
	assert.strictEqual(canRemoveSalesReturnTaxDocument(informed, true), false, "SAPB1");
	assert.strictEqual(canRemoveSalesReturnTaxDocument(informed, undefined), false, "modo desconhecido");
	assert.strictEqual(canRemoveSalesReturnTaxDocument(RETURN_DOC, false), false, "sem nota informada");
	assert.strictEqual(canRemoveSalesReturnTaxDocument({ ...informed, InvoiceStatus: "Cancelled" }, false), false);
});

QUnit.test("Concluir confirmação: pendente autorizada como hoje, mais a devolução confirmada com erro de confirmação", function (assert) {
	const pending = { InvoiceStatus: "Pending", NfeStatus: "Authorized", IsNfeReturn: false, NfeConfirmationError: null as string };
	assert.strictEqual(canCompleteNfeConfirmation(pending, false), true, "regra de hoje");
	assert.strictEqual(canCompleteNfeConfirmation(pending, true), false, "SAPB1");
	assert.strictEqual(canCompleteNfeConfirmation(pending, undefined), false, "modo desconhecido");
	assert.strictEqual(canCompleteNfeConfirmation({ ...pending, NfeStatus: "Rejected" }, false), false);

	const failed = { ...RETURN_DOC, NfeStatus: "Authorized", NfeConfirmationError: "Lançamento padrão 610 sem conta." };
	assert.strictEqual(canCompleteNfeConfirmation(failed, false), true);
	assert.strictEqual(canCompleteNfeConfirmation(failed, true), false, "SAPB1");
	assert.strictEqual(canCompleteNfeConfirmation({ ...failed, NfeConfirmationError: "" }, false), false, "sem erro");
	assert.strictEqual(canCompleteNfeConfirmation({ ...failed, IsNfeReturn: false }, false), false, "venda confirmada");
	assert.strictEqual(canCompleteNfeConfirmation({ ...failed, NfeStatus: "Processing" }, false), false);
});

QUnit.test("diálogo da nota do cliente: chave só com dígitos, contador e número/série tirados da chave", function (assert) {
	const key = "35261112345678000195550010000001231123456789";
	assert.strictEqual(key.length, NFE_ACCESS_KEY_LENGTH);
	assert.strictEqual(onlyDigits("3526 1112.3456-78"), "35261112345678");
	assert.strictEqual(onlyDigits(undefined), "");
	assert.strictEqual(accessKeyCounterText("123"), "3/44");
	assert.strictEqual(accessKeyCounterText(undefined), "0/44");
	assert.deepEqual(numberAndSeriesFromAccessKey(key), { number: "123", series: "1" });
	assert.strictEqual(numberAndSeriesFromAccessKey("123"), null, "chave incompleta");
});

QUnit.test("diálogo da nota do cliente: Confirmar só com os quatro campos e a chave de 44 dígitos", function (assert) {
	const form = { Number: "123", Series: "1", AccessKey: "35261112345678000195550010000001231123456789", IssueDate: "2026-11-30" };
	assert.strictEqual(isReturnTaxDocumentFormComplete(form), true);
	assert.strictEqual(isReturnTaxDocumentFormComplete({ ...form, Number: " " }), false);
	assert.strictEqual(isReturnTaxDocumentFormComplete({ ...form, Series: "" }), false);
	assert.strictEqual(isReturnTaxDocumentFormComplete({ ...form, IssueDate: null }), false);
	assert.strictEqual(isReturnTaxDocumentFormComplete({ ...form, AccessKey: form.AccessKey.slice(1) }), false, "43 dígitos");
	assert.strictEqual(isReturnTaxDocumentFormComplete({ ...form, AccessKey: form.AccessKey.slice(1) + "x" }), false, "não dígito");
	assert.strictEqual(isReturnTaxDocumentFormComplete(undefined), false);
});

QUnit.test("diálogo da nota do cliente: chave colada com espaços e pontos vira os 44 dígitos, sem perder o fim", function (assert) {
	const key = "35261112345678000195550010000001231123456789";
	const spaced = "3526 1112 3456 7800 0195 5500 1000 0001 2311 2345 6789";
	const dotted = "35.2611.12.345.678/0001-95.55.001.000.000.123.1.1234.5678.9";
	assert.ok(spaced.length > NFE_ACCESS_KEY_LENGTH && dotted.length > NFE_ACCESS_KEY_LENGTH);
	assert.strictEqual(normalizeAccessKeyInput(spaced), key);
	assert.strictEqual(normalizeAccessKeyInput(dotted), key);
	assert.strictEqual(normalizeAccessKeyInput(key + "12"), key, "corta em 44 dígitos");
	assert.strictEqual(normalizeAccessKeyInput(undefined), "");
});

QUnit.module("NfeHelpers - devolução de venda em SAPB1 (GAC-1226 Task 14)");

// Devoluções por estado, como cada modo as grava. SAPB1: esboço baseado 131500 (nota própria) ou externo 131600 (nota
// do cliente), nota de crédito 18785/18784. STANDALONE: sem campos do SAP.
const SAP_PENDING = { ...RETURN_DOC, SapDraftEntry: 131500 };
const SAP_OWN_AUTHORIZED = {
	...RETURN_DOC, NfeStatus: "Authorized", SapDraftEntry: 131500, SapDocEntry: 18785,
	NfeStatusReason: "Autorizado o uso da NF-e.",
};
const SAP_CUSTOMER_NOTE = {
	...RETURN_DOC, TaxDocumentIssuedByThirdParty: true, SapDraftEntry: 131600, SapDocEntry: 18784,
};
const SAP_CANCELLING = { ...SAP_OWN_AUTHORIZED, NfeStatusReason: SAP_CANCEL_WAITING_SEFAZ };
const SAP_CANCELLING_SAP_STEP = { ...SAP_OWN_AUTHORIZED, NfeStatusReason: SAP_CANCEL_WAITING_SAP };
const STANDALONE_PENDING = { ...RETURN_DOC };
const STANDALONE_OWN_AUTHORIZED = { ...RETURN_DOC, NfeStatus: "Authorized" };
const STANDALONE_CUSTOMER_NOTE = { ...RETURN_DOC, TaxDocumentIssuedByThirdParty: true };

QUnit.test("Cancelar da devolução: caminho por estado e modo", function (assert) {
	// SAPB1
	assert.strictEqual(salesInvoiceCancelRoute(SAP_PENDING, true), "Plain", "nota pendente: Cancelar comum");
	assert.strictEqual(salesInvoiceCancelRoute(SAP_OWN_AUTHORIZED, true), "SapWithJustification", "NF-e própria: TaxPlus");
	assert.strictEqual(salesInvoiceCancelRoute(SAP_CUSTOMER_NOTE, true), "SapWithoutJustification",
		"nota do cliente: o servidor recusa com a mensagem dele, sem pedir justificativa");
	assert.strictEqual(salesInvoiceCancelRoute(SAP_CANCELLING, true), "SapWithoutJustification", "continua o pedido");
	assert.strictEqual(salesInvoiceCancelRoute(SAP_CANCELLING_SAP_STEP, true), "SapWithoutJustification");
	// STANDALONE (inalterado)
	assert.strictEqual(salesInvoiceCancelRoute(STANDALONE_PENDING, false), "Plain");
	assert.strictEqual(salesInvoiceCancelRoute(STANDALONE_OWN_AUTHORIZED, false), "SefazWithJustification");
	assert.strictEqual(salesInvoiceCancelRoute(STANDALONE_CUSTOMER_NOTE, false), "Plain");
	assert.strictEqual(salesInvoiceCancelRoute(SAP_CANCELLING, false), "Plain", "texto do TaxPlus não vale no STANDALONE");
	// modo desconhecido: nunca o caminho de um modo
	for (const doc of [SAP_PENDING, SAP_OWN_AUTHORIZED, SAP_CUSTOMER_NOTE, SAP_CANCELLING, STANDALONE_OWN_AUTHORIZED]) {
		assert.strictEqual(salesInvoiceCancelRoute(doc, undefined), "Plain");
	}
});

QUnit.test("Cancelar da venda segue os caminhos de antes", function (assert) {
	const sale = { NfeStatus: "Authorized", InvoiceStatus: "Confirmed", SapDraftEntry: 5, SapDocEntry: 10 };
	assert.strictEqual(salesInvoiceCancelRoute(sale, true), "SapWithJustification");
	assert.strictEqual(salesInvoiceCancelRoute({ ...sale, NfeStatusReason: SAP_CANCEL_WAITING_SEFAZ }, true),
		"SapWithoutJustification");
	assert.strictEqual(salesInvoiceCancelRoute({ ...sale, NfeStatus: "Processing" }, true), "Plain");
	assert.strictEqual(salesInvoiceCancelRoute({ NfeStatus: "Authorized", InvoiceStatus: "Confirmed" }, false),
		"SefazWithJustification");
	assert.strictEqual(salesInvoiceCancelRoute({ NfeStatus: "None", InvoiceStatus: "Confirmed" }, false), "Plain");
});

QUnit.test("Cancelar habilitado na devolução em todos os estados acionáveis", function (assert) {
	for (const [doc, mode] of [
		[SAP_PENDING, true], [SAP_OWN_AUTHORIZED, true], [SAP_CUSTOMER_NOTE, true], [SAP_CANCELLING, true],
		[STANDALONE_PENDING, false], [STANDALONE_OWN_AUTHORIZED, false], [STANDALONE_CUSTOMER_NOTE, false],
	] as const) {
		assert.strictEqual(isCancelEnabled(doc.InvoiceStatus, doc.NfeStatus, (doc as { NfeStatusReason?: string }).NfeStatusReason,
			mode), true);
	}
});

QUnit.test("DANFE e XML da devolução: NF-e própria autorizada, nunca a nota do cliente", function (assert) {
	assert.strictEqual(fiscalFilesAvailable(SAP_OWN_AUTHORIZED, true), true);
	assert.strictEqual(fiscalFilesAvailable(SAP_CANCELLING, true), true, "autorizada enquanto o cancelamento anda");
	assert.strictEqual(fiscalFilesAvailable(SAP_PENDING, true), false);
	assert.strictEqual(fiscalFilesAvailable(SAP_CUSTOMER_NOTE, true), false);
	assert.strictEqual(fiscalFilesAvailable({ ...SAP_CUSTOMER_NOTE, NfeStatus: "Authorized" }, true), false,
		"nota do cliente nunca tem DANFE/XML em SAPB1");
	assert.strictEqual(fiscalFilesAvailable(STANDALONE_OWN_AUTHORIZED, false), true);
	assert.strictEqual(fiscalFilesAvailable(STANDALONE_PENDING, false), false);
	assert.strictEqual(fiscalFilesAvailable(STANDALONE_CUSTOMER_NOTE, false), false);
	assert.strictEqual(fiscalFilesAvailable(SAP_OWN_AUTHORIZED, undefined), false);
});

QUnit.test("Transmitir NF-e da devolução em SAPB1: nota pendente com o esboço baseado, sem nota de crédito", function (assert) {
	assert.strictEqual(canTransmitSalesReturnNfe(SAP_PENDING, true), true);
	assert.strictEqual(canTransmitSalesReturnNfe(SAP_OWN_AUTHORIZED, true), false);
	assert.strictEqual(canTransmitSalesReturnNfe(SAP_CUSTOMER_NOTE, true), false);
	assert.strictEqual(canTransmitSalesReturnNfe(SAP_CANCELLING, true), false);
	assert.strictEqual(canTransmitSalesReturnNfe({ ...SAP_PENDING, SapDraftEntry: null }, true), true,
		"sem esboço: o Transmitir recria o baseado de hoje (rodada residual R1)");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...SAP_PENDING, NfeStatus: "Rejected", SapDocEntry: 18785 }, true), false,
		"rejeitada: a nota de crédito existe, quem retransmite é o add-on");
	assert.strictEqual(canTransmitSalesReturnNfe({ ...SAP_PENDING, NfeStatus: "Rejected" }, true), false,
		"rejeitada sem nota de crédito não acontece em SAPB1: não oferece");
	assert.strictEqual(canTransmitSalesReturnNfe(STANDALONE_PENDING, false), true);
	assert.strictEqual(canTransmitSalesReturnNfe(STANDALONE_OWN_AUTHORIZED, false), false);
	assert.strictEqual(canTransmitSalesReturnNfe(STANDALONE_CUSTOMER_NOTE, false), false);
	assert.strictEqual(canTransmitSalesReturnNfe(SAP_PENDING, undefined), false);
});

QUnit.test("Informar Nota Fiscal da devolução em SAPB1: nota pendente sem NF-e própria no SAP", function (assert) {
	assert.strictEqual(canInformSalesReturnTaxDocument(SAP_PENDING, true), true);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...SAP_PENDING, SapDocEntry: 18784 }, true), true,
		"nota do cliente lançada e não concluída: informa de novo");
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...SAP_PENDING, NfeStatus: "Rejected", SapDocEntry: 18785 }, true),
		false, "NF-e própria rejeitada: a nota de crédito nossa existe no SAP");
	assert.strictEqual(canInformSalesReturnTaxDocument(SAP_OWN_AUTHORIZED, true), false);
	assert.strictEqual(canInformSalesReturnTaxDocument(SAP_CUSTOMER_NOTE, true), false);
	assert.strictEqual(canInformSalesReturnTaxDocument(SAP_CANCELLING, true), false);
	assert.strictEqual(canInformSalesReturnTaxDocument(STANDALONE_PENDING, false), true);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...STANDALONE_PENDING, NfeStatus: "Rejected" }, false), true);
	assert.strictEqual(canInformSalesReturnTaxDocument(SAP_PENDING, undefined), false);
});

QUnit.test("Remover nota informada nunca em SAPB1", function (assert) {
	for (const doc of [SAP_PENDING, SAP_OWN_AUTHORIZED, SAP_CUSTOMER_NOTE, SAP_CANCELLING]) {
		assert.strictEqual(canRemoveSalesReturnTaxDocument(doc, true), false);
		assert.strictEqual(canRemoveSalesReturnTaxDocument(doc, undefined), false);
	}
	assert.strictEqual(canRemoveSalesReturnTaxDocument(STANDALONE_CUSTOMER_NOTE, false), true);
	assert.strictEqual(canRemoveSalesReturnTaxDocument(STANDALONE_PENDING, false), false);
});

QUnit.module("NfeHelpers - revisão final da devolução de venda (GAC-1226)");

const RETURN_FIELDS = { IsNfeReturn: true, InvoiceStatus: "Confirmed", NfeStatus: "None", TaxDocumentIssuedByThirdParty: false };

QUnit.test("A-M6: 'Nota pendente' só na devolução Confirmada", function (assert) {
	assert.strictEqual(salesReturnTaxDocumentLabel(RETURN_FIELDS, false), "Nota pendente");
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, InvoiceStatus: "Pending" }, false), "",
		"devolução ainda Pendente (estornada) não tem rótulo de nota");
	assert.strictEqual(salesReturnTaxDocumentLabelState({ ...RETURN_FIELDS, InvoiceStatus: "Pending" }), "None");
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, InvoiceStatus: "Pending", NfeStatus: "Rejected" }, false),
		"Rejeitada", "Pendente com NF-e rejeitada mostra a situação da NF-e");
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, NfeStatus: "Rejected" }, false), "Nota pendente (NF-e rejeitada)");
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, TaxDocumentIssuedByThirdParty: true }, true),
		"Nota do cliente informada");
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, IsNfeReturn: false }, false), "");
});

QUnit.test("A-M6: NF-e própria cancelada, inutilizada ou denegada mostra a situação real", function (assert) {
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, NfeStatus: "Cancelled" }, false), "Cancelada");
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, NfeStatus: "Voided" }, false), "Inutilizada");
	assert.strictEqual(salesReturnTaxDocumentLabel({ ...RETURN_FIELDS, NfeStatus: "Denied" }, false), "Denegada");
	assert.strictEqual(salesReturnTaxDocumentLabelState({ ...RETURN_FIELDS, NfeStatus: "Cancelled" }), "Error");
	assert.strictEqual(salesReturnTaxDocumentLabelState({ ...RETURN_FIELDS, NfeStatus: "Voided" }), "None");
	assert.strictEqual(salesReturnTaxDocumentLabelState(RETURN_FIELDS), "Warning");
});

QUnit.test("situação da NF-e: textos e cores num lugar só", function (assert) {
	assert.strictEqual(nfeStatusText("Authorized"), "Autorizada");
	assert.strictEqual(nfeStatusText("None"), "");
	assert.strictEqual(nfeStatusState("Denied"), "Error");
	assert.strictEqual(nfeStatusState("None"), "None");
});

QUnit.test("N2: 'Estornar' some na devolução marcada de recusa de carga", function (assert) {
	assert.strictEqual(isSalesInvoiceReverseVisible({ IsNfeReturn: true, ShipmentLoadRefusalKey: "r1" }), false);
	assert.strictEqual(isSalesInvoiceReverseVisible({ IsNfeReturn: true, ShipmentLoadKey: "l1" }), false);
	assert.strictEqual(isSalesInvoiceReverseVisible({ IsNfeReturn: true }), true, "Devolver sem carga estorna");
	assert.strictEqual(isSalesInvoiceReverseVisible({ IsNfeReturn: false, ShipmentLoadKey: "l1" }), true, "venda de carga");
	assert.strictEqual(isSalesInvoiceReverseVisible({}), true);
});

QUnit.test("N3: filtro da Situação NF-e com nota pendente e nota do cliente informada", function (assert) {
	assert.strictEqual(salesInvoiceNfeStatusFilter("Authorized"), "NfeStatus eq 'Authorized'");
	assert.strictEqual(salesInvoiceNfeStatusFilter("ReturnNotePending"),
		"(IsNfeReturn eq true and InvoiceStatus eq 'Confirmed' and TaxDocumentIssuedByThirdParty eq false"
		+ " and NfeStatus ne 'Authorized' and NfeStatus ne 'Processing')");
	assert.strictEqual(salesInvoiceNfeStatusFilter("ReturnNoteInformed"), "TaxDocumentIssuedByThirdParty eq true");
	assert.strictEqual(salesInvoiceNfeStatusFilter(""), null);
	assert.strictEqual(salesInvoiceNfeStatusFilter("O'Brien"), "NfeStatus eq 'O''Brien'");
});

QUnit.test("N3: na lista unificada os campos só do Siagro vão pela navegação", function (assert) {
	assert.strictEqual(salesInvoiceNfeStatusFilter("ReturnNotePending", "SalesInvoice/"),
		"(SalesInvoice/IsNfeReturn eq true and InvoiceStatus eq 'Confirmed' and SalesInvoice/TaxDocumentIssuedByThirdParty eq false"
		+ " and NfeStatus ne 'Authorized' and NfeStatus ne 'Processing')");
	assert.strictEqual(salesInvoiceNfeStatusFilter("ReturnNoteInformed", "SalesInvoice/"),
		"SalesInvoice/TaxDocumentIssuedByThirdParty eq true");
	assert.strictEqual(salesInvoiceNfeStatusFilter("Authorized", "SalesInvoice/"), "NfeStatus eq 'Authorized'");
});

QUnit.test("N5: Nota / Série vazia quando não há nota", function (assert) {
	assert.strictEqual(taxDocumentNumberSeriesText(null, null), "");
	assert.strictEqual(taxDocumentNumberSeriesText("", ""), "");
	assert.strictEqual(taxDocumentNumberSeriesText("000000059", "9"), "000000059 / 9");
	assert.strictEqual(taxDocumentNumberSeriesText("000000059", null), "000000059");
});

QUnit.module("NfeHelpers - ajustes fiscais no detalhe (GAC-1226, T15)");

QUnit.test("Transmitir NF-e: complemento e devolução fiscal transmitem (com esboço em SAPB1)", function (assert) {
	const complement = { InvoiceType: "Complement", IsNfeReturn: false, TaxDocumentKind: "Nfe", SapDraftEntry: 10 };
	const fiscalReturn = { InvoiceType: "FiscalReturn", IsNfeReturn: true, TaxDocumentKind: "Nfe", SapDraftEntry: 11 };
	assert.strictEqual(isTransmitNfeVisible(complement, true, true), true, "complemento");
	assert.strictEqual(isTransmitNfeVisible(fiscalReturn, true, true), true, "devolução fiscal é IsNfeReturn, mas transmite");
	assert.strictEqual(isTransmitNfeVisible({ ...complement, SapDraftEntry: null }, true, true), false, "sem esboço");
	assert.strictEqual(isTransmitNfeVisible(complement, false, true), false, "filial desligada");
	assert.strictEqual(isTransmitNfeVisible({ ...complement, TaxDocumentKind: "Other" }, true, true), false);
});

QUnit.test("Confirmar não existe para o documento só fiscal (nasce confirmado)", function (assert) {
	assert.strictEqual(isConfirmButtonVisible("Complement"), false);
	assert.strictEqual(isConfirmButtonVisible("FiscalReturn"), false);
	assert.strictEqual(isConfirmButtonVisible("Normal"), true, "o que já era");
});

QUnit.test("os botões da nota da devolução do cliente não valem para a devolução fiscal", function (assert) {
	const fiscalReturn = { ...RETURN_DOC, InvoiceType: "FiscalReturn", SapDraftEntry: 7 };
	assert.strictEqual(canTransmitSalesReturnNfe(fiscalReturn, true), false, "o 'Transmitir NF-e' é o geral");
	assert.strictEqual(canInformSalesReturnTaxDocument(fiscalReturn, true), false, "a nota sai do SAP, não do cliente");
	assert.strictEqual(canInformSalesReturnTaxDocument(fiscalReturn, false), false);
	assert.strictEqual(canRemoveSalesReturnTaxDocument({ ...fiscalReturn, TaxDocumentIssuedByThirdParty: true }, false), false);
	assert.strictEqual(canInformSalesReturnTaxDocument({ ...RETURN_DOC, InvoiceType: "Return" }, true), true, "devolução comum igual");
});

QUnit.test("Estornar a confirmação some no documento só fiscal, com ou sem carga", function (assert) {
	assert.strictEqual(isSalesInvoiceReverseVisible({ InvoiceType: "Complement" }), false);
	assert.strictEqual(isSalesInvoiceReverseVisible({ InvoiceType: "FiscalReturn", IsNfeReturn: true }), false, "sem carga também");
	assert.strictEqual(isSalesInvoiceReverseVisible({ InvoiceType: "Normal", IsNfeReturn: false }), true);
});
