import {
	allUsagesAllowCounterNote, buildPurchaseItemNumbers, canCreateCounterNote, canIssuePurchaseNfe, canReturnPurchase, canReturnThirdPartyPurchase,
	complementCandidatesPath, counterNoteText, isComplementType, isOwnComplement, isPurchaseNfeMode, isPurchaseTaxMode, isValidCounterNote, missingUsageMessage, mustFallBackToNormal,
	PURCHASE_ITEM_SELECT, PurchaseNfeState, requiresSupplierKey, supplierNfeAuthorizationText,
	canRefreshPurchaseSapStatus, hasSapPurchaseNote, isSapTrackedPurchase, normalizePurchaseSapStatus, purchaseCancelledMessage,
	purchaseConfirmedMessage, purchaseConfirmQuestion, purchaseReversedMessage, purchaseSapRefreshMessage, PurchaseSapFields,
	sapPurchaseErrorText, sapPurchaseNoteText, sapPurchasePendingWarning, shouldReadPurchaseSapLastError, purchaseReverseQuestion,
	purchaseCancelQuestion, isPurchaseUsageColumnVisible, isItemFiscalButtonVisible, purchaseUsageDirectionFilter,
	actionErrorMessageToShow, CounterNoteSapFields, isSapCounterNote, canEditSapWithholding, sapWithholdingText,
	toSapWithholdingCodes, parseSapWithholdingCodes, counterNoteNfeBanner, canCreateSapCounterNote, canIssueSapCounterNote,
	canRefreshSapCounterNote, isCounterNoteLockedBySap, isSapPurchaseReturn, isSapOwnPurchaseNote, canReturnSapPurchase,
	sapOwnNoteNfeBanner, isSapOwnNoteLocked, sapNetPayable, sapMoneyText, sapNetPayableText,
	canConfirmWithCounterNote, isAdoptedSapNote
} from "siagrob1/helpers/PurchaseInvoiceNfeHelpers";

QUnit.module("PurchaseInvoiceNfeHelpers - NF-e do documento de entrada");

const pending: PurchaseNfeState = {
	InvoiceStatus: "Pending", InvoiceType: "Normal", IssuerType: "Own", IsNfeReturn: false, NfeStatus: "None",
};

QUnit.test("modo NF-e só com a regra ativa e emissão própria", function (assert) {
	assert.strictEqual(isPurchaseNfeMode(true, "Own"), true);
	assert.strictEqual(isPurchaseNfeMode(true, "ThirdParty"), false);
	assert.strictEqual(isPurchaseNfeMode(false, "Own"), false);
});

QUnit.test("emite a entrada própria pendente sem NF-e ou rejeitada", function (assert) {
	assert.strictEqual(canIssuePurchaseNfe(pending, true), true);
	assert.strictEqual(canIssuePurchaseNfe({ ...pending, NfeStatus: "Rejected" }, true), true);
	assert.strictEqual(canIssuePurchaseNfe({ ...pending, NfeStatus: "Processing" }, true), false);
	assert.strictEqual(canIssuePurchaseNfe({ ...pending, InvoiceStatus: "Confirmed" }, true), false);
	assert.strictEqual(canIssuePurchaseNfe(pending, false), false);
});

QUnit.test("emite a devolução de compra, não a devolução do cliente", function (assert) {
	assert.strictEqual(canIssuePurchaseNfe({ ...pending, InvoiceType: "Return", IsNfeReturn: true }, true), true);
	assert.strictEqual(canIssuePurchaseNfe({ ...pending, InvoiceType: "Return", IsNfeReturn: false }, true), false);
});

QUnit.test("devolve só a entrada própria Normal, confirmada e autorizada", function (assert) {
	const authorized = { ...pending, InvoiceStatus: "Confirmed", NfeStatus: "Authorized" };
	assert.strictEqual(canReturnPurchase(authorized, true), true);
	assert.strictEqual(canReturnPurchase({ ...authorized, InvoiceType: "Return", IsNfeReturn: true }, true), false);
	assert.strictEqual(canReturnPurchase({ ...authorized, NfeStatus: "None" }, true), false);
	assert.strictEqual(canReturnPurchase(authorized, false), false);
});

QUnit.test("no modo NF-e a devolução própria manual volta para Normal (é feita pelo Devolver)", function (assert) {
	assert.strictEqual(mustFallBackToNormal("Return", false, true, true), true);
});

QUnit.test("Normal, devolução do Devolver, fora do modo NF-e e tipo já gravado não mudam", function (assert) {
	assert.strictEqual(mustFallBackToNormal("Normal", false, true, true), false, "já é Normal");
	assert.strictEqual(mustFallBackToNormal("Return", true, true, true), false, "devolução nascida do Devolver");
	assert.strictEqual(mustFallBackToNormal("Return", false, false, true), false, "terceiro ou filial sem NF-e");
	assert.strictEqual(mustFallBackToNormal("Return", false, true, false), false, "documento gravado: tipo travado");
});

const thirdParty: PurchaseNfeState = {
	InvoiceStatus: "Confirmed", InvoiceType: "Normal", IssuerType: "ThirdParty", IsNfeReturn: false, NfeStatus: "None", TaxDocumentKind: "Nfe",
	ChaveNFe: "35261000052998224725550010000004561123456780",
};

QUnit.test("devolve a entrada de terceiro confirmada, com chave, na filial que emite NF-e", function (assert) {
	assert.strictEqual(canReturnThirdPartyPurchase(thirdParty, true), true);
	assert.strictEqual(canReturnThirdPartyPurchase(thirdParty, false), false, "filial sem NF-e");
	assert.strictEqual(canReturnThirdPartyPurchase({ ...thirdParty, InvoiceStatus: "Pending" }, true), false);
	assert.strictEqual(canReturnThirdPartyPurchase({ ...thirdParty, ChaveNFe: "123" }, true), false);
	assert.strictEqual(canReturnThirdPartyPurchase({ ...thirdParty, InvoiceType: "Return" }, true), false, "devolução do cliente");
	assert.strictEqual(canReturnThirdPartyPurchase({ ...thirdParty, IssuerType: "Own" }, true), false);
	assert.strictEqual(canReturnThirdPartyPurchase({ ...thirdParty, TaxDocumentKind: "Cte" }, true), false, "CT-e não devolve");
	assert.strictEqual(canReturnThirdPartyPurchase({ ...thirdParty, TaxDocumentKind: "Other" }, true), false, "outro documento não devolve");
});

QUnit.test("número do item: zero quando a linha já tem, o digitado quando falta", function (assert) {
	const rows = [
		{ OriginItemKey: "a", ItemCode: "TRIGO", ItemNumber: 1, TypedItemNumber: null as number },
		{ OriginItemKey: "b", ItemCode: "MILHO", ItemNumber: null, TypedItemNumber: 3 },
	];

	assert.deepEqual(buildPurchaseItemNumbers(rows, ["a", "b"], true), { ok: true, itemNumbers: [0, 3] });
	assert.deepEqual(buildPurchaseItemNumbers(rows.slice(0, 1), ["a"], true), { ok: true, itemNumbers: [0] }, "linha que já tem número");
});

QUnit.test("número do item faltando, fora de 1 a 990 ou repetido é recusado", function (assert) {
	const row = (typed: number) => [
		{ OriginItemKey: "a", ItemCode: "TRIGO", ItemNumber: 1, TypedItemNumber: null as number },
		{ OriginItemKey: "b", ItemCode: "MILHO", ItemNumber: null, TypedItemNumber: typed },
	];

	assert.deepEqual(buildPurchaseItemNumbers(row(null), ["b"], true), { ok: false, message: "Item MILHO: informe o número do item na NF-e do fornecedor." });
	assert.deepEqual(buildPurchaseItemNumbers(row(991), ["b"], true), { ok: false, message: "Item MILHO: informe o número do item na NF-e do fornecedor." });
	assert.deepEqual(buildPurchaseItemNumbers(row(1), ["b"], true), { ok: false, message: "Item MILHO: o número 1 já é de outro item desta NF-e do fornecedor." });
});

QUnit.test("entrada própria: zeros mesmo com linha sem número", function (assert) {
	const rows = [{ OriginItemKey: "b", ItemCode: "MILHO", ItemNumber: null as number, TypedItemNumber: null as number }];

	assert.deepEqual(buildPurchaseItemNumbers(rows, ["b", "x"], false), { ok: true, itemNumbers: [0, 0] });
});

QUnit.test("dois números digitados iguais na mesma devolução: o segundo é recusado", function (assert) {
	const rows = [
		{ OriginItemKey: "a", ItemCode: "TRIGO", ItemNumber: null as number, TypedItemNumber: 5 },
		{ OriginItemKey: "b", ItemCode: "MILHO", ItemNumber: null as number, TypedItemNumber: 5 },
	];

	assert.deepEqual(buildPurchaseItemNumbers(rows, ["a", "b"], true),
		{ ok: false, message: "Item MILHO: o número 5 já é de outro item desta NF-e do fornecedor." });
});

QUnit.test("número do item 0, negativo ou fracionado é recusado", function (assert) {
	const msg = "Item MILHO: informe o número do item na NF-e do fornecedor.";

	for (const typed of [0, -1, 2.5]) {
		const rows = [{ OriginItemKey: "b", ItemCode: "MILHO", ItemNumber: null as number, TypedItemNumber: typed }];

		assert.deepEqual(buildPurchaseItemNumbers(rows, ["b"], true), { ok: false, message: msg }, `digitado ${typed}`);
	}
});

QUnit.test("chave que não está nas linhas dá 0", function (assert) {
	const rows = [{ OriginItemKey: "a", ItemCode: "TRIGO", ItemNumber: 1, TypedItemNumber: null as number }];

	assert.deepEqual(buildPurchaseItemNumbers(rows, ["zzz"], true), { ok: true, itemNumbers: [0] });
});

QUnit.module("PurchaseInvoiceNfeHelpers - terceiro calculado e chave do fornecedor");

QUnit.test("calcula tributos: própria e terceiro Normal na filial ativa", function (assert) {
	assert.strictEqual(isPurchaseTaxMode(true, "Own", "Normal"), true);
	assert.strictEqual(isPurchaseTaxMode(true, "Own", "Return"), true);
	assert.strictEqual(isPurchaseTaxMode(true, "ThirdParty", "Normal"), true);
});

QUnit.test("não calcula: devolução do cliente e filial sem a regra", function (assert) {
	assert.strictEqual(isPurchaseTaxMode(true, "ThirdParty", "Return"), false);
	assert.strictEqual(isPurchaseTaxMode(false, "ThirdParty", "Normal"), false);
	assert.strictEqual(isPurchaseTaxMode(false, "Own", "Normal"), false);
});

QUnit.test("chave obrigatória só no terceiro Normal do tipo NF-e na filial ativa", function (assert) {
	const doc = { IssuerType: "ThirdParty", InvoiceType: "Normal", TaxDocumentKind: "Nfe" };
	assert.strictEqual(requiresSupplierKey(doc, true), true);
	assert.strictEqual(requiresSupplierKey({ ...doc, TaxDocumentKind: "Other" }, true), false);
	assert.strictEqual(requiresSupplierKey({ ...doc, InvoiceType: "Return" }, true), false);
	assert.strictEqual(requiresSupplierKey({ ...doc, IssuerType: "Own" }, true), false);
	assert.strictEqual(requiresSupplierKey(doc, false), false);
});

QUnit.test("chave obrigatória também nos complementos de valor e de ICMS do terceiro (espelha o SupplierNfeKeyGuard)", function (assert) {
	const doc = { IssuerType: "ThirdParty", InvoiceType: "ValueComplement", TaxDocumentKind: "Nfe" };
	assert.strictEqual(requiresSupplierKey(doc, true), true, "complemento de valor");
	assert.strictEqual(requiresSupplierKey({ ...doc, InvoiceType: "IcmsComplement" }, true), true, "complemento de ICMS");
	assert.strictEqual(requiresSupplierKey({ ...doc, TaxDocumentKind: "Cte" }, true), true, "CT-e");
	assert.strictEqual(requiresSupplierKey({ ...doc, IssuerType: "Own" }, true), false, "emissão própria");
	assert.strictEqual(requiresSupplierKey(doc, false), false, "filial sem a regra");
});

QUnit.test("texto da autorização na SEFAZ com protocolo e data", function (assert) {
	const text = supplierNfeAuthorizationText("135260000000001", "2026-10-05T12:30:00-03:00");
	assert.ok(text.startsWith("Autorizada na SEFAZ — protocolo 135260000000001 em 05/10/2026"), text);
});

QUnit.test("sem protocolo não há texto; sem data, só o protocolo", function (assert) {
	assert.strictEqual(supplierNfeAuthorizationText(null, null), "");
	assert.strictEqual(supplierNfeAuthorizationText("135260000000001", null), "Autorizada na SEFAZ — protocolo 135260000000001");
});

QUnit.test("mensagem da natureza nomeia o item, um ou vários", function (assert) {
	assert.strictEqual(missingUsageMessage(["TRIGO"]),
		"Informe a natureza de operação do item TRIGO: os tributos da entrada são calculados por ela.");
	assert.strictEqual(missingUsageMessage(["TRIGO", "MILHO"]),
		"Informe a natureza de operação dos itens TRIGO, MILHO: os tributos da entrada são calculados por ela.");
});

QUnit.test("mensagem da natureza: linha sem produto aparece como (sem produto) e código repetido some", function (assert) {
	assert.strictEqual(missingUsageMessage(["", "TRIGO"]),
		"Informe a natureza de operação dos itens (sem produto), TRIGO: os tributos da entrada são calculados por ela.");
	assert.strictEqual(missingUsageMessage([null, "  "]),
		"Informe a natureza de operação do item (sem produto): os tributos da entrada são calculados por ela.");
	assert.strictEqual(missingUsageMessage(["TRIGO", "TRIGO"]),
		"Informe a natureza de operação do item TRIGO: os tributos da entrada são calculados por ela.");
});

const producer: PurchaseNfeState = {
	InvoiceStatus: "Confirmed", InvoiceType: "Normal", IssuerType: "ThirdParty", IsNfeReturn: false, NfeStatus: "None",
	ChaveNFe: "35261011222333000181550010000007891000067823", TaxDocumentKind: "Nfe",
};

QUnit.test("gera contra-nota da escrituração NF-e confirmada, com a chave, sem contra-nota válida e natureza que permite", function (assert) {
	assert.strictEqual(canCreateCounterNote(producer, true, false, true), true);
	assert.strictEqual(canCreateCounterNote(producer, true, true, true), false);
	assert.strictEqual(canCreateCounterNote(producer, false, false, true), false);
	assert.strictEqual(canCreateCounterNote(producer, true, false, false), false);
	assert.strictEqual(canCreateCounterNote({ ...producer, TaxDocumentKind: "Other" }, true, false, true), false);
	assert.strictEqual(canCreateCounterNote({ ...producer, InvoiceStatus: "Pending" }, true, false, true), false);
	assert.strictEqual(canCreateCounterNote({ ...producer, IssuerType: "Own" }, true, false, true), false);
	assert.strictEqual(canCreateCounterNote({ ...producer, ChaveNFe: "" }, true, false, true), false);
});

QUnit.test("contra-nota só com toda linha numa natureza que permite", function (assert) {
	const usages = [{ Code: 1, AllowsCounterNote: true }, { Code: 2, AllowsCounterNote: false }];
	assert.strictEqual(allUsagesAllowCounterNote([1, 1], usages), true);
	assert.strictEqual(allUsagesAllowCounterNote([1, 2], usages), false);
	assert.strictEqual(allUsagesAllowCounterNote([1, null], usages), false);
	assert.strictEqual(allUsagesAllowCounterNote([1, 3], usages), false);
	assert.strictEqual(allUsagesAllowCounterNote([], usages), false);
});

QUnit.test("contra-nota válida: não cancelada e NF-e fora de cancelada, inutilizada ou denegada", function (assert) {
	assert.strictEqual(isValidCounterNote({ InvoiceStatus: "Pending", NfeStatus: "None" }), true);
	assert.strictEqual(isValidCounterNote({ InvoiceStatus: "Pending", NfeStatus: "Rejected" }), true);
	assert.strictEqual(isValidCounterNote({ InvoiceStatus: "Confirmed", NfeStatus: "Authorized" }), true);
	assert.strictEqual(isValidCounterNote({ InvoiceStatus: "Cancelled", NfeStatus: "Rejected" }), false);
	assert.strictEqual(isValidCounterNote({ InvoiceStatus: "Confirmed", NfeStatus: "Cancelled" }), false);
	assert.strictEqual(isValidCounterNote({ InvoiceStatus: "Pending", NfeStatus: "Voided" }), false);
	assert.strictEqual(isValidCounterNote({ InvoiceStatus: "Pending", NfeStatus: "Denied" }), false);
});

QUnit.test("a contra-nota autorizada não abre o Devolver", function (assert) {
	const authorized: PurchaseNfeState = { ...pending, InvoiceStatus: "Confirmed", NfeStatus: "Authorized" };
	assert.strictEqual(canReturnPurchase(authorized, true), true);
	assert.strictEqual(canReturnPurchase({ ...authorized, ProducerInvoiceKey: "a1b2" }, true), false);
});

QUnit.test("texto do vínculo da contra-nota", function (assert) {
	assert.strictEqual(counterNoteText({ InvoiceNumber: "DE000123", TaxDocumentNumber: "000000010", NfeStatus: "Authorized" }),
		"DE000123 — NF-e 10 Autorizada");
	assert.strictEqual(counterNoteText({ InvoiceNumber: "DE000124", TaxDocumentNumber: null, NfeStatus: "None" }),
		"DE000124 — NF-e não emitida");
});

QUnit.module("PurchaseInvoiceNfeHelpers - complemento de valor próprio (spec 2026-10-14)");

QUnit.test("emite o complemento de valor próprio pendente, sem NF-e ou rejeitada", function (assert) {
	const complement = { ...pending, InvoiceType: "ValueComplement" };
	assert.strictEqual(canIssuePurchaseNfe(complement, true), true);
	assert.strictEqual(canIssuePurchaseNfe({ ...complement, NfeStatus: "Rejected" }, true), true);
	assert.strictEqual(canIssuePurchaseNfe({ ...complement, NfeStatus: "Authorized" }, true), false);
	assert.strictEqual(canIssuePurchaseNfe(complement, false), false, "terceiro ou filial sem NF-e");
});

QUnit.test("o complemento próprio calcula tributos como a entrada própria", function (assert) {
	assert.strictEqual(isPurchaseTaxMode(true, "Own", "ValueComplement"), true);
	assert.strictEqual(isPurchaseTaxMode(false, "Own", "ValueComplement"), false);
});

QUnit.test("o complemento não oferece Devolver", function (assert) {
	const authorized = { ...pending, InvoiceType: "ValueComplement", InvoiceStatus: "Confirmed", NfeStatus: "Authorized" };
	assert.strictEqual(canReturnPurchase(authorized, true), false);
});

QUnit.test("no modo NF-e o Complemento de valor não volta para Normal", function (assert) {
	assert.strictEqual(mustFallBackToNormal("ValueComplement", false, true, true), false);
});

QUnit.test("complemento próprio só no modo NF-e e no tipo Complemento de valor", function (assert) {
	assert.strictEqual(isOwnComplement(true, "ValueComplement"), true);
	assert.strictEqual(isOwnComplement(false, "ValueComplement"), false, "terceiro ou filial sem NF-e");
	assert.strictEqual(isOwnComplement(true, "Normal"), false);
});

QUnit.test("caminho da function de candidatos com aspas e códigos codificados", function (assert) {
	assert.strictEqual(
		complementCandidatesPath("/odata/PurchaseInvoicesGetComplementCandidates", "F 01", "01"),
		"/odata/PurchaseInvoicesGetComplementCandidates(CardCode='F%2001',BranchCode='01')");
	assert.strictEqual(
		complementCandidatesPath("/odata/PurchaseInvoicesGetComplementCandidates", "D'AGUA", "01"),
		"/odata/PurchaseInvoicesGetComplementCandidates(CardCode='D''AGUA',BranchCode='01')",
		"apóstrofo dobrado no literal do OData");
	assert.strictEqual(
		complementCandidatesPath("/odata/PurchaseInvoicesGetComplementCandidates", "A&B#1", "0'1"),
		"/odata/PurchaseInvoicesGetComplementCandidates(CardCode='A%26B%231',BranchCode='0''1')",
		"caracteres reservados codificados nos dois códigos");
});

QUnit.test("as linhas do Detail/Edit trazem o item da nota original", function (assert) {
	assert.ok(PURCHASE_ITEM_SELECT.split(",").includes("ComplementedItemKey"));
});

QUnit.module("PurchaseInvoiceNfeHelpers - complemento de ICMS");

QUnit.test("emite o complemento de ICMS próprio pendente, sem NF-e ou rejeitada", function (assert) {
	const complement = { ...pending, InvoiceType: "IcmsComplement" };
	assert.strictEqual(canIssuePurchaseNfe(complement, true), true);
	assert.strictEqual(canIssuePurchaseNfe({ ...complement, NfeStatus: "Rejected" }, true), true);
	assert.strictEqual(canIssuePurchaseNfe({ ...complement, NfeStatus: "Authorized" }, true), false);
	assert.strictEqual(canIssuePurchaseNfe(complement, false), false);
});

QUnit.test("o complemento de ICMS calcula tributos nos dois emissores", function (assert) {
	assert.strictEqual(isPurchaseTaxMode(true, "Own", "IcmsComplement"), true);
	assert.strictEqual(isPurchaseTaxMode(true, "ThirdParty", "IcmsComplement"), true);
	assert.strictEqual(isPurchaseTaxMode(false, "ThirdParty", "IcmsComplement"), false);
	assert.strictEqual(isPurchaseTaxMode(true, "ThirdParty", "ValueComplement"), false, "complemento de valor de terceiro segue sem natureza");
});

QUnit.test("isComplementType e complemento próprio cobrem valor e ICMS", function (assert) {
	assert.strictEqual(isComplementType("ValueComplement"), true);
	assert.strictEqual(isComplementType("IcmsComplement"), true);
	assert.strictEqual(isComplementType("Normal"), false);
	assert.strictEqual(isComplementType("Return"), false);
	assert.strictEqual(isOwnComplement(true, "IcmsComplement"), true);
	assert.strictEqual(isOwnComplement(false, "IcmsComplement"), false);
});

QUnit.module("PurchaseInvoiceNfeHelpers - nota de entrada no SAP (GAC-1226)");

/** Documento acompanhado em SAPB1: terceiro, Normal, NF-e. */
const tracked: PurchaseSapFields = {
	InvoiceStatus: "Pending", IssuerType: "ThirdParty", InvoiceType: "Normal", TaxDocumentKind: "Nfe",
};
const booked: PurchaseSapFields = { ...tracked, InvoiceStatus: "Confirmed", SapDocEntry: 5001, SapDocNum: 139120 };

/** Cada combinação que tira o documento do alcance da nota no SAP (o modo é passado à parte). */
const outOfScope: { name: string; doc: PurchaseSapFields; sapMode?: boolean }[] = [
	{ name: "STANDALONE", doc: booked, sapMode: false },
	{ name: "modo desconhecido", doc: booked, sapMode: undefined },
	{ name: "emissão própria", doc: { ...booked, IssuerType: "Own" }, sapMode: true },
	{ name: "CT-e", doc: { ...booked, TaxDocumentKind: "Cte" }, sapMode: true },
	{ name: "outro documento", doc: { ...booked, TaxDocumentKind: "Other" }, sapMode: true },
	{ name: "complemento de valor", doc: { ...booked, InvoiceType: "ValueComplement" }, sapMode: true },
	{ name: "complemento de ICMS", doc: { ...booked, InvoiceType: "IcmsComplement" }, sapMode: true },
	{ name: "devolução", doc: { ...booked, InvoiceType: "Return" }, sapMode: true },
];

QUnit.test("acompanhado só em SAPB1 com terceiro, Normal e NF-e", function (assert) {
	assert.strictEqual(isSapTrackedPurchase(tracked, true), true, "pendente");
	assert.strictEqual(isSapTrackedPurchase(booked, true), true, "confirmado com nota");
	for (const c of outOfScope) {
		assert.strictEqual(isSapTrackedPurchase(c.doc, c.sapMode), false, c.name);
	}
});

QUnit.test("nota no SAP: só no acompanhado Confirmado com a nota gravada", function (assert) {
	assert.strictEqual(hasSapPurchaseNote(booked, true), true);
	assert.strictEqual(hasSapPurchaseNote(tracked, true), false, "pendente sem nota");
	assert.strictEqual(hasSapPurchaseNote({ ...booked, SapDocEntry: null }, true), false, "DocEntry nulo");
	assert.strictEqual(hasSapPurchaseNote({ ...booked, InvoiceStatus: "Pending" }, true), false,
		"Pendente com SapDocEntry: o servidor não cancela nada no SAP");
	assert.strictEqual(hasSapPurchaseNote({ ...booked, InvoiceStatus: "Cancelled" }, true), false, "cancelado");
	for (const c of outOfScope) {
		assert.strictEqual(hasSapPurchaseNote(c.doc, c.sapMode), false, c.name);
	}
});

QUnit.test("texto do cabeçalho: \"Nota no SAP: 139120\" ou vazio", function (assert) {
	assert.strictEqual(sapPurchaseNoteText(booked, true), "Nota no SAP: 139120");
	assert.strictEqual(sapPurchaseNoteText(tracked, true), "", "pendente sem nota");
	assert.strictEqual(sapPurchaseNoteText({ ...booked, SapDocNum: null }, true), "", "sem número");
	assert.strictEqual(sapPurchaseNoteText({ ...booked, InvoiceStatus: "Pending" }, true), "Nota no SAP: 139120",
		"o cabeçalho mostra a nota gravada em qualquer situação");
	for (const c of outOfScope) {
		assert.strictEqual(sapPurchaseNoteText(c.doc, c.sapMode), "", c.name);
	}
});

QUnit.test("Atualizar situação: Confirmado com nota, ou Pendente com aviso ou erro do SAP", function (assert) {
	const reason = "Há uma nota de entrada lançada no SAP para este documento (nota 5001).";
	const error = "O SAP recusou a nota de entrada.";
	assert.strictEqual(canRefreshPurchaseSapStatus(booked, true), true, "confirmado com nota");
	assert.strictEqual(canRefreshPurchaseSapStatus(booked, true, ""), true, "confirmado com nota, sem erro");
	assert.strictEqual(canRefreshPurchaseSapStatus({ ...booked, SapDocEntry: null }, true), false,
		"confirmado sem nota (filial desligada): sempre 400");
	assert.strictEqual(canRefreshPurchaseSapStatus(tracked, true), false, "pendente que nunca tentou lançar");
	assert.strictEqual(canRefreshPurchaseSapStatus(tracked, true, ""), false, "pendente sem aviso e sem erro");
	assert.strictEqual(canRefreshPurchaseSapStatus({ ...tracked, SapPendingReason: reason }, true), true, "pendente com aviso");
	assert.strictEqual(canRefreshPurchaseSapStatus(tracked, true, error), true, "pendente com erro na faixa");
	assert.strictEqual(canRefreshPurchaseSapStatus({ ...booked, InvoiceStatus: "Cancelled", SapPendingReason: reason }, true, error),
		false, "cancelado");
	for (const c of outOfScope) {
		assert.strictEqual(canRefreshPurchaseSapStatus({ ...c.doc, SapPendingReason: reason }, c.sapMode, error), false, c.name);
	}
});

QUnit.test("último erro do SAP: consultado só no acompanhado não cancelado", function (assert) {
	assert.strictEqual(shouldReadPurchaseSapLastError(tracked, true), true, "pendente");
	assert.strictEqual(shouldReadPurchaseSapLastError(booked, true), true, "confirmado");
	assert.strictEqual(shouldReadPurchaseSapLastError({ ...booked, InvoiceStatus: "Cancelled" }, true), false, "cancelado");
	for (const c of outOfScope) {
		assert.strictEqual(shouldReadPurchaseSapLastError(c.doc, c.sapMode), false, c.name);
	}
});

QUnit.test("aviso do SAP aparece no Pendente e no Confirmado, só em SAPB1", function (assert) {
	const reason = "A nota de entrada foi cancelada no SAP em 29/11/2026: confira e confirme de novo, ou cancele o documento.";
	assert.strictEqual(sapPurchasePendingWarning({ ...tracked, SapPendingReason: reason }, true), reason, "pendente");
	assert.strictEqual(sapPurchasePendingWarning({ ...booked, SapPendingReason: reason }, true), reason, "confirmado");
	assert.strictEqual(sapPurchasePendingWarning(booked, true), "", "sem aviso");
	assert.strictEqual(sapPurchasePendingWarning({ ...booked, SapPendingReason: reason }, false), "", "STANDALONE");
	assert.strictEqual(sapPurchasePendingWarning({ ...booked, SapPendingReason: reason }, undefined), "", "modo desconhecido");
});

QUnit.test("faixa de erro do SAP só em SAPB1", function (assert) {
	const error = "O SAP recusou a nota de entrada: período contábil fechado.";
	assert.strictEqual(sapPurchaseErrorText(error, true), error);
	assert.strictEqual(sapPurchaseErrorText("", true), "", "sem erro");
	assert.strictEqual(sapPurchaseErrorText(undefined, true), "", "ainda não lido");
	assert.strictEqual(sapPurchaseErrorText(error, false), "", "STANDALONE");
	assert.strictEqual(sapPurchaseErrorText(error, undefined), "", "modo desconhecido");
	assert.strictEqual(sapPurchaseErrorText(error, true, "Pending"), error, "pendente");
	assert.strictEqual(sapPurchaseErrorText(error, true, "Confirmed"), error, "confirmado");
	assert.strictEqual(sapPurchaseErrorText(error, true, "Cancelled"), "", "cancelado nunca mostra o erro");
});

QUnit.test("pergunta do Confirmar", function (assert) {
	// A tela não sabe se a filial lança pelo Siagro: a pergunta fica condicional.
	assert.strictEqual(purchaseConfirmQuestion(tracked, true),
		"Confirmar o documento? Se a filial lança pelo Siagro, a nota de entrada será lançada no SAP.");
	for (const c of outOfScope) {
		assert.strictEqual(purchaseConfirmQuestion({ ...c.doc, InvoiceStatus: "Pending" }, c.sapMode),
			"Confirmar este documento de entrada ?", c.name);
	}
});

QUnit.test("perguntas do Estornar e do Cancelar avisam que a nota será cancelada no SAP", function (assert) {
	const reverse = "Estornar a confirmação ? O documento volta a pendente e pode ser alterado.";
	const cancel = "Cancelar este documento ? A chave da NF-e de terceiro volta a ficar livre.";
	assert.strictEqual(purchaseReverseQuestion(booked, true), `${reverse} A nota de entrada 139120 será cancelada no SAP.`);
	assert.strictEqual(purchaseCancelQuestion(booked, true), `${cancel} A nota de entrada 139120 será cancelada no SAP.`);
	assert.strictEqual(purchaseReverseQuestion({ ...booked, SapDocNum: null }, true),
		`${reverse} A nota de entrada será cancelada no SAP.`, "sem número");
	assert.strictEqual(purchaseReverseQuestion({ ...booked, SapDocEntry: null }, true), reverse, "confirmado sem nota");
	assert.strictEqual(purchaseCancelQuestion(tracked, true), cancel, "pendente");
	assert.strictEqual(purchaseCancelQuestion({ ...booked, InvoiceStatus: "Pending" }, true), cancel,
		"pendente com SapDocEntry: o servidor não cancela nada no SAP");
	for (const c of outOfScope) {
		assert.strictEqual(purchaseReverseQuestion(c.doc, c.sapMode), reverse, c.name);
		assert.strictEqual(purchaseCancelQuestion(c.doc, c.sapMode), cancel, c.name);
	}
});

QUnit.test("mensagem depois de confirmar", function (assert) {
	assert.strictEqual(purchaseConfirmedMessage(139120), "Documento confirmado. Nota de entrada 139120 lançada no SAP.");
	assert.strictEqual(purchaseConfirmedMessage(undefined), "Documento confirmado.");
	assert.strictEqual(purchaseConfirmedMessage(null), "Documento confirmado.");
});

QUnit.test("mensagem depois de estornar e de cancelar", function (assert) {
	assert.strictEqual(purchaseReversedMessage(true), "Confirmação estornada. A nota de entrada foi cancelada no SAP.");
	assert.strictEqual(purchaseReversedMessage(false), "Confirmação estornada.");
	assert.strictEqual(purchaseCancelledMessage(true), "Documento cancelado. A nota de entrada foi cancelada no SAP.");
	assert.strictEqual(purchaseCancelledMessage(false), "Documento cancelado.");
});

QUnit.test("mensagem do Atualizar situação", function (assert) {
	const reason = "Há uma nota de entrada lançada no SAP para este documento (nota 5001), mas a confirmação não foi concluída.";
	assert.deepEqual(purchaseSapRefreshMessage({ InvoiceStatus: "Pending", SapPendingReason: reason }),
		{ type: "warning", text: reason }, "aviso vence");
	assert.deepEqual(purchaseSapRefreshMessage({ InvoiceStatus: "Confirmed", SapDocNum: 139120, SapPendingReason: reason }),
		{ type: "warning", text: reason }, "aviso vence também no confirmado");
	assert.deepEqual(purchaseSapRefreshMessage({ InvoiceStatus: "Confirmed", SapDocNum: 139120 }),
		{ type: "success", text: "Situação atualizada: nota de entrada 139120 no SAP." });
	assert.deepEqual(purchaseSapRefreshMessage({ InvoiceStatus: "Pending" }),
		{ type: "success", text: "Situação atualizada: o documento está pendente." });
	assert.deepEqual(purchaseSapRefreshMessage({ InvoiceStatus: "Confirmed" }),
		{ type: "success", text: "Situação atualizada." }, "confirmado sem nota");
	assert.deepEqual(purchaseSapRefreshMessage(undefined), { type: "success", text: "Situação atualizada." }, "sem corpo");
});

QUnit.test("resposta do Atualizar situação em camelCase (REST) ou PascalCase (OData)", function (assert) {
	assert.deepEqual(normalizePurchaseSapStatus({ invoiceStatus: "Confirmed", sapDocEntry: 5001, sapDocNum: 139120, sapPendingReason: null }),
		{ InvoiceStatus: "Confirmed", SapDocNum: 139120, SapPendingReason: undefined });
	assert.deepEqual(normalizePurchaseSapStatus({ InvoiceStatus: "Pending", SapDocNum: null, SapPendingReason: "aviso" }),
		{ InvoiceStatus: "Pending", SapDocNum: undefined, SapPendingReason: "aviso" });
	assert.deepEqual(normalizePurchaseSapStatus({ invoiceStatus: "confirmed" }),
		{ InvoiceStatus: "Confirmed", SapDocNum: undefined, SapPendingReason: undefined }, "enum em camelCase");
	assert.deepEqual(normalizePurchaseSapStatus(undefined),
		{ InvoiceStatus: undefined, SapDocNum: undefined, SapPendingReason: undefined });
});

QUnit.test("as linhas do Detail/Edit trazem o código de imposto do SAP", function (assert) {
	assert.ok(PURCHASE_ITEM_SELECT.split(",").includes("SapTaxCode"));
});

QUnit.module("PurchaseInvoiceNfeHelpers - natureza da linha em SAPB1 (GAC-1226)");

QUnit.test("coluna Natureza: STANDALONE como antes", function (assert) {
	// (taxMode, invoiceType, hasOtherPurchaseUsages, sapMode, issuerType, taxDocumentKind)
	assert.strictEqual(isPurchaseUsageColumnVisible(true, "Normal", false, false, "Own", "Nfe"), true, "modo de tributos");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "ValueComplement", false, false, "ThirdParty", "Nfe"), true, "complemento de valor");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "IcmsComplement", false, false, "ThirdParty", "Nfe"), true, "complemento de ICMS");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Normal", true, false, "ThirdParty", "Nfe"), true, "há natureza de outra compra");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Normal", false, false, "ThirdParty", "Nfe"), false,
		"terceiro NF-e sem tributos no STANDALONE continua sem a coluna");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Return", true, false, "ThirdParty", "Nfe"), false, "devolução");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Normal", false, undefined, "ThirdParty", "Nfe"), false, "modo desconhecido");
});

QUnit.test("coluna Natureza: em SAPB1 só no tipo acompanhado", function (assert) {
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Normal", false, true, "ThirdParty", "Nfe"), true, "acompanhado");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Normal", false, true, "Own", "Nfe"), false, "emissão própria");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Normal", false, true, "ThirdParty", "Cte"), false, "CT-e");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Normal", false, true, "ThirdParty", "Other"), false, "outro documento");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "Return", false, true, "ThirdParty", "Nfe"), false, "devolução");
	assert.strictEqual(isPurchaseUsageColumnVisible(false, "ValueComplement", false, true, "ThirdParty", "Nfe"), true,
		"complemento de valor: regra de antes, que vale nos dois modos");
});

QUnit.test("botão Tributos do item: modo de tributos, ou acompanhado em SAPB1 só no Detalhe (somente leitura)", function (assert) {
	// (taxMode, editable, sapMode, issuerType, invoiceType, taxDocumentKind)
	assert.strictEqual(isItemFiscalButtonVisible(true, true, false, "Own", "Normal", "Nfe"), true, "modo de tributos, edição");
	assert.strictEqual(isItemFiscalButtonVisible(true, false, false, "Own", "Normal", "Nfe"), true, "modo de tributos, Detalhe");
	assert.strictEqual(isItemFiscalButtonVisible(false, false, false, "ThirdParty", "Normal", "Nfe"), false, "STANDALONE sem tributos");
	assert.strictEqual(isItemFiscalButtonVisible(false, false, undefined, "ThirdParty", "Normal", "Nfe"), false, "modo desconhecido");
	assert.strictEqual(isItemFiscalButtonVisible(false, false, true, "ThirdParty", "Normal", "Nfe"), true, "SAPB1 acompanhado, Detalhe");
	assert.strictEqual(isItemFiscalButtonVisible(false, true, true, "ThirdParty", "Normal", "Nfe"), false, "SAPB1 acompanhado, Incluir/Editar");
	assert.strictEqual(isItemFiscalButtonVisible(false, false, true, "Own", "Normal", "Nfe"), false, "SAPB1 emissão própria");
	assert.strictEqual(isItemFiscalButtonVisible(false, false, true, "ThirdParty", "Normal", "Cte"), false, "SAPB1 CT-e");
	assert.strictEqual(isItemFiscalButtonVisible(false, false, true, "ThirdParty", "IcmsComplement", "Nfe"), false, "SAPB1 complemento");
});

QUnit.test("ajuda de pesquisa da natureza: em SAPB1 sem filtro de direção (o OUSG não tem tipo)", function (assert) {
	assert.strictEqual(purchaseUsageDirectionFilter(true), undefined, "SAPB1");
	assert.strictEqual(purchaseUsageDirectionFilter(false), "Direction eq 'Incoming'", "STANDALONE como antes");
	assert.strictEqual(purchaseUsageDirectionFilter(undefined), "Direction eq 'Incoming'", "modo desconhecido como antes");
});

QUnit.module("PurchaseInvoiceNfeHelpers - rodada residual (GAC-1226)");

QUnit.test("Atualizar situação do documento que o monitor devolveu a Pendente: mostra o próprio aviso", function (assert) {
	const reason = "A nota de entrada foi cancelada no SAP em 01/12/2026: confira e confirme de novo, ou cancele o documento.";
	// Resposta do servidor nesse caso (PascalCase, confirmado no navegador).
	const response = { InvoiceStatus: "Pending", SapDocEntry: null as number, SapDocNum: null as number, SapPendingReason: reason };
	assert.deepEqual(purchaseSapRefreshMessage(normalizePurchaseSapStatus(response)), { type: "warning", text: reason });
	assert.deepEqual(purchaseSapRefreshMessage(normalizePurchaseSapStatus({ ...response, InvoiceStatus: undefined as string, SapPendingReason: null as string })),
		{ type: "success", text: "Situação atualizada." }, "sem aviso e sem situação reconhecida");
});

QUnit.test("erro de ação do ciclo de vida: o que o servidor recusou já foi mostrado; o resto ainda precisa aparecer", function (assert) {
	const refused = Object.assign(new Error("Linha 1: informe a natureza de operação."), { status: 400 });
	const serverDown = Object.assign(new Error("Internal Server Error"), { status: 500 });
	const canceled = Object.assign(new Error("Request canceled"), { canceled: true });

	assert.strictEqual(actionErrorMessageToShow(refused), null, "400: o handler global de mensagens do OData já mostrou");
	assert.strictEqual(actionErrorMessageToShow(serverDown), null, "5xx também passa pelo handler global");
	assert.strictEqual(actionErrorMessageToShow(canceled), null, "pedido cancelado pela própria tela");
	assert.strictEqual(actionErrorMessageToShow(new TypeError("x is undefined")), "x is undefined", "erro inesperado aparece");
	assert.strictEqual(actionErrorMessageToShow(Object.assign(new Error(""), { status: 0 })),
		"Não foi possível concluir a operação.", "sem resposta do servidor, sem texto");
	assert.strictEqual(actionErrorMessageToShow(undefined), "Não foi possível concluir a operação.", "nada lançado com sentido");
});

/* Contra-nota do produtor emitida pelo SAP (GAC-1226) */

const counter: CounterNoteSapFields = {
	InvoiceStatus: "Pending", IssuerType: "Own", InvoiceType: "Normal", TaxDocumentKind: "Nfe", ProducerInvoiceKey: "k1",
	NfeStatus: "None",
};

QUnit.test("contra-nota do SAP: só SAPB1, própria, Normal, NF-e e com a escrituração", function (assert) {
	assert.strictEqual(isSapCounterNote(counter, true), true);
	assert.strictEqual(isSapCounterNote(counter, false), false, "STANDALONE");
	assert.strictEqual(isSapCounterNote(counter, undefined), false, "modo desconhecido");
	assert.strictEqual(isSapCounterNote({ ...counter, IssuerType: "ThirdParty" }, true), false, "terceiro");
	assert.strictEqual(isSapCounterNote({ ...counter, ProducerInvoiceKey: undefined }, true), false, "sem escrituração");
	assert.strictEqual(isSapCounterNote({ ...counter, InvoiceType: "Return" }, true), false);
});

QUnit.test("contra-nota do SAP: cabeçalho \"Nota no SAP\" com a nota gravada", function (assert) {
	const issued = { ...counter, SapDocEntry: 139138, SapDocNum: 7001, NfeStatus: "Processing" };
	assert.strictEqual(sapPurchaseNoteText(issued, true), "Nota no SAP: 7001");
	assert.strictEqual(sapPurchaseNoteText({ ...issued, InvoiceStatus: "Confirmed" }, true), "Nota no SAP: 7001", "confirmada");
	assert.strictEqual(sapPurchaseNoteText(counter, true), "", "sem nota no SAP");
	assert.strictEqual(sapPurchaseNoteText(issued, false), "", "STANDALONE");
	assert.strictEqual(sapPurchaseNoteText({ ...issued, ProducerInvoiceKey: undefined }, true), "",
		"própria sem escrituração (NF-e própria comum)");
});

QUnit.test("contra-nota do SAP: o último erro do SAP é consultado (faixa de erro), menos na cancelada", function (assert) {
	assert.strictEqual(shouldReadPurchaseSapLastError(counter, true), true, "pendente");
	assert.strictEqual(shouldReadPurchaseSapLastError({ ...counter, SapDocEntry: 139138, NfeStatus: "Rejected" }, true), true,
		"rejeitada com nota no SAP");
	assert.strictEqual(shouldReadPurchaseSapLastError({ ...counter, InvoiceStatus: "Cancelled" }, true), false, "cancelada");
	assert.strictEqual(shouldReadPurchaseSapLastError(counter, false), false, "STANDALONE");
	assert.strictEqual(shouldReadPurchaseSapLastError({ ...counter, ProducerInvoiceKey: undefined }, true), false,
		"própria sem escrituração");
});

QUnit.test("retenção editável só no Pendente sem nota no SAP", function (assert) {
	assert.strictEqual(canEditSapWithholding(counter, true), true);
	assert.strictEqual(canEditSapWithholding({ ...counter, SapDocEntry: 5 }, true), false, "com SapDocEntry");
	assert.strictEqual(canEditSapWithholding({ ...counter, InvoiceStatus: "Cancelled" }, true), false, "cancelado");
	assert.strictEqual(canEditSapWithholding({ ...counter, InvoiceStatus: "Confirmed" }, true), false);
	assert.strictEqual(canEditSapWithholding(counter, false), false);
	assert.strictEqual(canEditSapWithholding(counter, undefined), false);
});

QUnit.test("texto e gravação da retenção", function (assert) {
	assert.strictEqual(sapWithholdingText(undefined), "");
	assert.strictEqual(sapWithholdingText(""), "");
	assert.strictEqual(sapWithholdingText("NONE"), "Sem retenção");
	assert.strictEqual(sapWithholdingText("E008,E009,E010"), "E008, E009, E010");
	assert.strictEqual(toSapWithholdingCodes(["E010", "E008", "E008"], false), "E008,E010");
	assert.strictEqual(toSapWithholdingCodes([], true), "NONE");
	assert.strictEqual(toSapWithholdingCodes(["E008"], true), "NONE", "sem retenção vence");
	assert.strictEqual(toSapWithholdingCodes([], false), "");
	assert.deepEqual(parseSapWithholdingCodes("E008,E010"), { selected: ["E008", "E010"], none: false });
	assert.deepEqual(parseSapWithholdingCodes("NONE"), { selected: [], none: true });
	assert.deepEqual(parseSapWithholdingCodes(undefined), { selected: [], none: false });
});

QUnit.test("faixa da NF-e da contra-nota", function (assert) {
	const banner = (nfe: string, reason?: string, sap: boolean = true) =>
		counterNoteNfeBanner({ ...counter, NfeStatus: nfe, NfeStatusReason: reason }, sap);
	assert.deepEqual(banner("Processing"), { type: "Information", text: "NF-e enviada ao SAP. Aguardando autorização." });
	assert.deepEqual(banner("Authorized"), { type: "Success", text: "NF-e autorizada." });
	assert.deepEqual(banner("Rejected", "Erro 539"), { type: "Error", text: "NF-e rejeitada: Erro 539" });
	assert.deepEqual(banner("Denied", "Irregular"), { type: "Error", text: "NF-e rejeitada: Irregular" });
	assert.deepEqual(banner("None"), { type: "None", text: "" });
	assert.deepEqual(banner("Cancelled"), { type: "None", text: "" });
	assert.deepEqual(banner("Authorized", "", false), { type: "None", text: "" }, "STANDALONE");
	assert.deepEqual(counterNoteNfeBanner({ ...counter, NfeStatus: "Authorized" }, undefined), { type: "None", text: "" });
});

QUnit.test("Gerar contra-nota em SAPB1", function (assert) {
	const note: PurchaseNfeState & { SapDocEntry?: number } = {
		InvoiceStatus: "Confirmed", InvoiceType: "Normal", IssuerType: "ThirdParty", IsNfeReturn: false, NfeStatus: "None",
		TaxDocumentKind: "Nfe",
	};
	assert.strictEqual(canCreateSapCounterNote(note, true, false, true), true);
	assert.strictEqual(canCreateSapCounterNote(note, true, false, false), false, "STANDALONE");
	assert.strictEqual(canCreateSapCounterNote(note, true, false, undefined), false, "modo desconhecido");
	assert.strictEqual(canCreateSapCounterNote(note, false, false, true), false, "filial sem a marca");
	assert.strictEqual(canCreateSapCounterNote(note, true, true, true), false, "já tem contra-nota válida");
	assert.strictEqual(canCreateSapCounterNote({ ...note, SapDocEntry: 9 }, true, false, true), false, "nota lançada no SAP");
	assert.strictEqual(canCreateSapCounterNote({ ...note, IssuerType: "Own" }, true, false, true), false, "própria");
	assert.strictEqual(canCreateSapCounterNote({ ...note, InvoiceStatus: "Cancelled" }, true, false, true), false);
	assert.strictEqual(canCreateSapCounterNote({ ...note, InvoiceStatus: "Pending" }, true, false, true), false);
	assert.strictEqual(canCreateSapCounterNote({ ...note, InvoiceType: "Return" }, true, false, true), false);
	assert.strictEqual(canCreateSapCounterNote({ ...note, TaxDocumentKind: "Cte" }, true, false, true), false);
});

QUnit.test("emitir, atualizar e travas da contra-nota no SAP", function (assert) {
	assert.strictEqual(canIssueSapCounterNote(counter, true), true);
	assert.strictEqual(canIssueSapCounterNote({ ...counter, NfeStatus: "Processing" }, true), false);
	assert.strictEqual(canIssueSapCounterNote({ ...counter, SapDocEntry: 1 }, true), false);
	assert.strictEqual(canIssueSapCounterNote(counter, false), false);
	assert.strictEqual(canRefreshSapCounterNote(counter, true), true);
	assert.strictEqual(canRefreshSapCounterNote({ ...counter, InvoiceStatus: "Cancelled" }, true), false);
	assert.strictEqual(canRefreshSapCounterNote(counter, undefined), false);
	assert.strictEqual(isCounterNoteLockedBySap({ ...counter, SapDocEntry: 7 }, true), true);
	assert.strictEqual(isCounterNoteLockedBySap(counter, true), false, "sem SapDocEntry");
	assert.strictEqual(isCounterNoteLockedBySap({ ...counter, SapDocEntry: 7 }, false), false, "STANDALONE");
	assert.strictEqual(isCounterNoteLockedBySap({ ...counter, SapDocEntry: 7, ProducerInvoiceKey: undefined }, true), false);
});

QUnit.test("líquido a pagar e moeda", function (assert) {
	assert.strictEqual(sapNetPayable(125, 2.04), 122.96);
	assert.strictEqual(sapNetPayable(125, undefined), 125);
	assert.strictEqual(sapNetPayable(100, 0.1 + 0.2), 99.7, "sem resto de ponto flutuante");
	assert.strictEqual(sapMoneyText(undefined), "");
	assert.strictEqual(sapMoneyText(2.04), "2,04");
});

QUnit.test("líquido a pagar em texto", function (assert) {
	assert.strictEqual(sapNetPayableText(125, 2.04), "122,96");
	assert.strictEqual(sapNetPayableText(125, undefined), "125,00");
	assert.strictEqual(sapNetPayableText(undefined, 2), "");
});

/* Devolução de compra emitida pelo SAP (GAC-1226 fatia 5) */

const purchaseReturn: CounterNoteSapFields = {
	InvoiceStatus: "Pending", IssuerType: "Own", InvoiceType: "Return", IsNfeReturn: true, TaxDocumentKind: "Nfe", NfeStatus: "None",
};

QUnit.test("devolução do SAP: só SAPB1, própria, Return, IsNfeReturn e NF-e", function (assert) {
	assert.strictEqual(isSapPurchaseReturn(purchaseReturn, true), true);
	assert.strictEqual(isSapPurchaseReturn(purchaseReturn, false), false, "STANDALONE");
	assert.strictEqual(isSapPurchaseReturn(purchaseReturn, undefined), false, "modo desconhecido");
	assert.strictEqual(isSapPurchaseReturn({ ...purchaseReturn, IssuerType: "ThirdParty" }, true), false, "devolução do cliente");
	assert.strictEqual(isSapPurchaseReturn({ ...purchaseReturn, IsNfeReturn: false }, true), false, "sem IsNfeReturn");
	assert.strictEqual(isSapPurchaseReturn({ ...purchaseReturn, InvoiceType: "Normal" }, true), false);
	assert.strictEqual(isSapPurchaseReturn({ ...purchaseReturn, TaxDocumentKind: "Cte" }, true), false);
	assert.strictEqual(isSapOwnPurchaseNote(purchaseReturn, true), true);
	assert.strictEqual(isSapOwnPurchaseNote(counter, true), true, "contra-nota");
	assert.strictEqual(isSapOwnPurchaseNote(counter, false), false);
	assert.strictEqual(isSapOwnPurchaseNote({ ...counter, ProducerInvoiceKey: undefined }, true), false, "própria comum");
});

QUnit.test("Devolver em SAPB1", function (assert) {
	const third: CounterNoteSapFields = {
		InvoiceStatus: "Confirmed", IssuerType: "ThirdParty", InvoiceType: "Normal", TaxDocumentKind: "Nfe", SapDocEntry: 5,
	};
	const note: CounterNoteSapFields = { ...counter, InvoiceStatus: "Confirmed", NfeStatus: "Authorized", SapDocEntry: 9 };
	assert.strictEqual(canReturnSapPurchase(third, true), true, "terceiro confirmado com nota no SAP");
	assert.strictEqual(canReturnSapPurchase(note, true), true, "contra-nota autorizada");
	assert.strictEqual(canReturnSapPurchase(third, false), false, "STANDALONE");
	assert.strictEqual(canReturnSapPurchase(third, undefined), false, "modo desconhecido");
	assert.strictEqual(canReturnSapPurchase({ ...third, SapDocEntry: undefined }, true), false, "legado ou só no Siagro");
	assert.strictEqual(canReturnSapPurchase({ ...third, InvoiceStatus: "Pending" }, true), false);
	assert.strictEqual(canReturnSapPurchase({ ...third, InvoiceStatus: "Cancelled" }, true), false);
	assert.strictEqual(canReturnSapPurchase({ ...third, TaxDocumentKind: "Cte" }, true), false);
	assert.strictEqual(canReturnSapPurchase({ ...note, NfeStatus: "Processing" }, true), false, "contra-nota não autorizada");
	assert.strictEqual(canReturnSapPurchase({ ...note, SapDocEntry: undefined }, true), false, "contra-nota sem nota no SAP");
	assert.strictEqual(canReturnSapPurchase({ ...note, ProducerInvoiceKey: undefined }, true), false, "própria comum");
	assert.strictEqual(canReturnSapPurchase({ ...purchaseReturn, InvoiceStatus: "Confirmed", SapDocEntry: 3 }, true), false,
		"a própria devolução não se devolve");
});

QUnit.test("faixa, emitir, atualizar e trava da devolução do SAP", function (assert) {
	assert.deepEqual(sapOwnNoteNfeBanner({ ...purchaseReturn, NfeStatus: "Processing" }, true),
		{ type: "Information", text: "NF-e enviada ao SAP. Aguardando autorização." });
	assert.deepEqual(sapOwnNoteNfeBanner({ ...purchaseReturn, NfeStatus: "Authorized" }, true), { type: "Success", text: "NF-e autorizada." });
	assert.deepEqual(sapOwnNoteNfeBanner({ ...purchaseReturn, NfeStatus: "Rejected", NfeStatusReason: "Erro 1" }, true),
		{ type: "Error", text: "NF-e rejeitada: Erro 1" });
	assert.deepEqual(sapOwnNoteNfeBanner({ ...purchaseReturn, NfeStatus: "Authorized" }, false), { type: "None", text: "" });
	assert.deepEqual(counterNoteNfeBanner({ ...counter, NfeStatus: "Authorized" }, true),
		sapOwnNoteNfeBanner({ ...counter, NfeStatus: "Authorized" }, true), "counterNoteNfeBanner delega");
	assert.strictEqual(canIssueSapCounterNote(purchaseReturn, true), true);
	assert.strictEqual(canIssueSapCounterNote({ ...purchaseReturn, InvoiceStatus: "Confirmed" }, true), false);
	assert.strictEqual(canIssueSapCounterNote({ ...purchaseReturn, SapDocEntry: 1 }, true), false);
	assert.strictEqual(canIssueSapCounterNote({ ...purchaseReturn, NfeStatus: "Processing" }, true), false);
	assert.strictEqual(canIssueSapCounterNote(purchaseReturn, false), false);
	assert.strictEqual(canRefreshSapCounterNote(purchaseReturn, true), true);
	assert.strictEqual(canRefreshSapCounterNote({ ...purchaseReturn, InvoiceStatus: "Cancelled" }, true), false);
	assert.strictEqual(isSapOwnNoteLocked({ ...purchaseReturn, SapDocEntry: 4 }, true), true);
	assert.strictEqual(isSapOwnNoteLocked(purchaseReturn, true), false, "sem SapDocEntry");
	assert.strictEqual(isSapOwnNoteLocked({ ...purchaseReturn, SapDocEntry: 4 }, false), false, "STANDALONE");
	assert.strictEqual(isSapOwnNoteLocked({ ...counter, SapDocEntry: 4 }, true), true, "contra-nota");
});

QUnit.test("cabeçalho e faixa de erro do SAP incluem a devolução", function (assert) {
	const booked = { ...purchaseReturn, InvoiceStatus: "Confirmed", SapDocEntry: 4, SapDocNum: 1700 };
	assert.strictEqual(sapPurchaseNoteText(booked, true), "Nota de crédito no SAP: 1700");
	assert.strictEqual(sapPurchaseNoteText(purchaseReturn, true), "", "sem nota");
	assert.strictEqual(sapPurchaseNoteText(booked, false), "", "STANDALONE");
	assert.strictEqual(shouldReadPurchaseSapLastError(purchaseReturn, true), true);
	assert.strictEqual(shouldReadPurchaseSapLastError({ ...purchaseReturn, InvoiceStatus: "Cancelled" }, true), false);
	assert.strictEqual(shouldReadPurchaseSapLastError(purchaseReturn, false), false);
	assert.strictEqual(shouldReadPurchaseSapLastError(purchaseReturn, undefined), false);
});

QUnit.module("PurchaseInvoiceNfeHelpers - produtor e documento adotado (GAC-1226 A2)");

const producerDoc = { InvoiceStatus: "Pending", IssuerType: "ThirdParty", InvoiceType: "Normal", TaxDocumentKind: "Nfe" };

QUnit.test("confirmar e gerar contra-nota: todas as condicoes", function (assert) {
	assert.strictEqual(canConfirmWithCounterNote(producerDoc, true, true, true, true), true);
	assert.strictEqual(canConfirmWithCounterNote({ ...producerDoc, InvoiceStatus: "Confirmed" }, true, true, true, true), false);
	assert.strictEqual(canConfirmWithCounterNote({ ...producerDoc, IssuerType: "Own" }, true, true, true, true), false);
	assert.strictEqual(canConfirmWithCounterNote({ ...producerDoc, InvoiceType: "Return" }, true, true, true, true), false);
	assert.strictEqual(canConfirmWithCounterNote({ ...producerDoc, TaxDocumentKind: "Cte" }, true, true, true, true), false);
	assert.strictEqual(canConfirmWithCounterNote(producerDoc, false, true, true, true), false, "STANDALONE");
	assert.strictEqual(canConfirmWithCounterNote(producerDoc, undefined, true, true, true), false, "modo desconhecido");
	assert.strictEqual(canConfirmWithCounterNote(producerDoc, true, false, true, true), false, "filial sem contra-nota");
	assert.strictEqual(canConfirmWithCounterNote(producerDoc, true, true, false, true), false, "nao e produtor");
	assert.strictEqual(canConfirmWithCounterNote(producerDoc, true, true, true, false), false, "sem permissao");
	assert.strictEqual(canConfirmWithCounterNote(undefined, true, true, true, true), false, "sem documento");
});

QUnit.test("nota adotada: marca e nota gravada", function (assert) {
	assert.strictEqual(isAdoptedSapNote({ SapAdopted: true, SapDocEntry: 10 }), true);
	assert.strictEqual(isAdoptedSapNote({ SapAdopted: false, SapDocEntry: 10 }), false);
	assert.strictEqual(isAdoptedSapNote({ SapAdopted: true, SapDocEntry: null }), false);
	assert.strictEqual(isAdoptedSapNote({ SapDocEntry: 10 }), false);
	assert.strictEqual(isAdoptedSapNote(undefined), false);
});

QUnit.test("nota adotada: o Siagro nao cancela no SAP, entao o Estornar nao diz que cancela", function (assert) {
	const adopted = { ...booked, SapAdopted: true };

	assert.strictEqual(hasSapPurchaseNote(adopted, true), false);
	assert.strictEqual(purchaseReverseQuestion(adopted, true),
		"Estornar a confirmação ? O documento volta a pendente e pode ser alterado.");
});
