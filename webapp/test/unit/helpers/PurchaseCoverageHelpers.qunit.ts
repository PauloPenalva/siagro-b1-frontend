import {
	normalizePurchaseCoverage, normalizePurchaseContractCoverage, normalizePurchaseCoverageDeliveries,
	normalizePurchaseCoverageContractOptions, purchaseCarrierText, purchaseLinkLimits, purchaseDistributionPayload,
	validatePurchaseDistribution, purchaseContractBoard, PurchaseCoverageLine, purchaseCoverageView, purchaseLinkSeed,
	normalizePurchaseContractSummary, purchaseContractCoverageView, remittanceContracts, purchaseReverseDescription, purchaseDeliveryLinks, reconciliationShowsCoverage,
} from "siagrob1/helpers/PurchaseCoverageHelpers";
import { normalizeCoverageOptions, proportionalLinkAmount, validateLink } from "siagrob1/helpers/FiscalCoverageHelpers";
import ServerRoutes from "siagrob1/model/ServerRoutes";

const LINE_KEY = "11111111-1111-1111-1111-111111111111";
const CONTRACT_KEY = "22222222-2222-2222-2222-222222222222";

/** Linha com saldo de 10.000 kg e R$ 20.000,00. */
function line(overrides: Partial<PurchaseCoverageLine> = {}): PurchaseCoverageLine {
	return {
		...normalizePurchaseCoverage({
			Enabled: true, Carrier: "Self",
			Lines: [{ PurchaseInvoiceItemKey: LINE_KEY, QuantityKg: 10000, Amount: 20000, AvailableQuantity: 10000, AvailableAmount: 20000 }],
		}).Lines[0],
		...overrides,
	};
}

QUnit.module("PurchaseCoverageHelpers - normalização");

QUnit.test("fatura: vazio = cobertura desligada, sem quebrar", function (assert) {
	for (const raw of [null, undefined, {}, "x"]) {
		const empty = normalizePurchaseCoverage(raw);
		assert.strictEqual(empty.Enabled, false);
		assert.strictEqual(empty.Carrier, "None");
		assert.strictEqual(empty.Refusal, "");
		assert.strictEqual(empty.CounterNoteKey, "");
		assert.strictEqual(empty.CounterNoteNumber, "");
		assert.deepEqual([empty.Lines, empty.Links, empty.Plans], [[], [], []]);
	}
});

QUnit.test("fatura: nulos viram vazio, PascalCase e camelCase valem, Carrier desconhecido vira None", function (assert) {
	const pascal = normalizePurchaseCoverage({
		Enabled: true, Carrier: "CounterNote", Refusal: null, CounterNoteKey: null, CounterNoteNumber: "123-1",
		Lines: [{ PurchaseInvoiceItemKey: LINE_KEY, ItemCode: "SOJA", QuantityKg: null, Amount: 5, PurchaseContractKey: null, ContractCode: null }],
	});
	assert.strictEqual(pascal.Carrier, "CounterNote");
	assert.strictEqual(pascal.Refusal, "");
	assert.strictEqual(pascal.CounterNoteKey, "");
	assert.strictEqual(pascal.CounterNoteNumber, "123-1");
	assert.strictEqual(pascal.Lines[0].QuantityKg, null, "sem fator de kg continua nulo");
	assert.strictEqual(pascal.Lines[0].PurchaseContractKey, null);
	assert.strictEqual(pascal.Lines[0].ContractCode, null);
	assert.strictEqual(pascal.Lines[0].AvailableQuantity, 0);

	const camel = normalizePurchaseCoverage({ enabled: true, carrier: "Plan", refusal: "x" });
	assert.strictEqual(camel.Enabled, true);
	assert.strictEqual(camel.Carrier, "Plan");
	assert.strictEqual(camel.Refusal, "x");
	assert.strictEqual(normalizePurchaseCoverage({ Carrier: "Outro" }).Carrier, "None");
});

QUnit.test("fatura: vínculos e planos com campos ausentes", function (assert) {
	const result = normalizePurchaseCoverage({
		Enabled: true, Carrier: "Self",
		Links: [
			{ Key: "k1", Status: "Active", Origin: "Manual", Quantity: 2500, Amount: 5000, StorageTransactionKey: null, FirmDocumentCode: "CP-1" },
			{ Key: "k2", Status: "Reversed", Origin: "System", ReversedAt: "2026-12-20T10:00:00", ReplacesLinkKey: null },
			{ Key: "k3" },
		],
		Plans: [{ Key: "p1", PurchaseContractKey: CONTRACT_KEY, Quantity: 100, Amount: 200, StorageTransactionCode: null }],
	});
	assert.deepEqual(result.Links.map(l => [l.Key, l.Status, l.Origin]),
		[["k1", "Active", "Manual"], ["k2", "Reversed", "System"], ["k3", "Pending", "System"]], "enum por nome; ausente cai no padrão");
	assert.strictEqual(result.Links[0].Quantity, 2500);
	assert.strictEqual(result.Links[0].StorageTransactionKey, "");
	assert.strictEqual(result.Links[0].FirmDocumentCode, "CP-1");
	assert.strictEqual(result.Links[1].ReversedAt, "2026-12-20T10:00:00");
	assert.strictEqual(result.Links[2].FirmDocumentCode, "");
	assert.strictEqual(result.Plans[0].PurchaseContractKey, CONTRACT_KEY);
	assert.strictEqual(result.Plans[0].StorageTransactionCode, "");
});

QUnit.test("contrato: vazio e valores; R$ nulo continua nulo", function (assert) {
	const empty = normalizePurchaseContractCoverage(null);
	assert.strictEqual(empty.ContractedQuantity, 0);
	assert.strictEqual(empty.PricePerKg, null);
	assert.strictEqual(empty.DeliveredAmount, null);
	assert.strictEqual(empty.BalanceAmount, null);
	assert.deepEqual([empty.Deliveries, empty.Links], [[], []]);

	const full = normalizePurchaseContractCoverage({
		PurchaseContractKey: CONTRACT_KEY, ContractedQuantity: 50000, DeliveredQuantity: 30000, CoveredQuantity: 20000,
		PendingQuantity: 5000, BalanceQuantity: 5000, ContractOnlyQuantity: 1000, PricePerKg: 2, DeliveredAmount: 60000,
		CoveredAmount: 40000, PendingAmount: 10000, BalanceAmount: 10000,
		Deliveries: [{ StorageTransactionKey: "s1", Code: "R1", Date: null, AllocatedQuantity: 30000, InvoiceNumbers: "1-1, 2-1" }],
	});
	assert.strictEqual(full.PricePerKg, 2);
	assert.strictEqual(full.BalanceAmount, 10000);
	assert.strictEqual(full.ContractOnlyQuantity, 1000);
	assert.strictEqual(full.Deliveries[0].Date, "");
	assert.strictEqual(full.Deliveries[0].InvoiceNumbers, "1-1, 2-1");
});

QUnit.test("entregas e contratos oferecidos: lista pura ou embrulhada em value", function (assert) {
	const deliveries = [{ StorageTransactionKey: "s1", Code: "R1", BalanceQuantity: 7 }];
	assert.strictEqual(normalizePurchaseCoverageDeliveries(deliveries)[0].BalanceQuantity, 7);
	assert.strictEqual(normalizePurchaseCoverageDeliveries({ value: deliveries })[0].Code, "R1");
	assert.deepEqual(normalizePurchaseCoverageDeliveries(null), []);

	const options = normalizePurchaseCoverageContractOptions({ value: [{ PurchaseContractKey: CONTRACT_KEY, Code: "C1", IsLineContract: true }] });
	assert.deepEqual(options, [{ PurchaseContractKey: CONTRACT_KEY, Code: "C1", ItemCode: "", IsLineContract: true }]);
	assert.deepEqual(normalizePurchaseCoverageContractOptions(undefined), []);
});

QUnit.test("opções da cobertura ganham PurchaseEnabled, falso quando ausente", function (assert) {
	assert.strictEqual(normalizeCoverageOptions({ Enabled: true }).PurchaseEnabled, false);
	assert.strictEqual(normalizeCoverageOptions({ PurchaseEnabled: true }).PurchaseEnabled, true);
	assert.strictEqual(normalizeCoverageOptions({ purchaseEnabled: true }).PurchaseEnabled, true);
	assert.strictEqual(normalizeCoverageOptions(null).PurchaseEnabled, false);
});

QUnit.module("PurchaseCoverageHelpers - textos");

QUnit.test("purchaseCarrierText", function (assert) {
	const base = normalizePurchaseCoverage({ Enabled: true });
	assert.strictEqual(purchaseCarrierText({ ...base, Carrier: "CounterNote", CounterNoteNumber: "456-1" }),
		"A cobertura desta NF fica na contra-nota 456-1.");
	assert.strictEqual(purchaseCarrierText({ ...base, Carrier: "Plan" }),
		"NF de produtor sem contra-nota: a escolha fica como plano e vira vínculo ao gerar a contra-nota.");
	assert.strictEqual(purchaseCarrierText({ ...base, Carrier: "Self" }), "");
	assert.strictEqual(purchaseCarrierText({ ...base, Carrier: "None" }), "");
	assert.strictEqual(purchaseCarrierText(null), "");
});

QUnit.module("PurchaseCoverageHelpers - limites e proporção");

QUnit.test("saldo de 10.000 kg / R$ 20.000,00: aceita 10.000,000 e recusa 10.000,002", function (assert) {
	const limits = purchaseLinkLimits(line());
	assert.strictEqual(limits.LineQuantity, 10000);
	assert.strictEqual(limits.LineAmount, 20000);
	assert.strictEqual(limits.LackQuantity, null, "sem falta de entrega: vale só o saldo da linha");
	assert.strictEqual(limits.LackAmount, null);
	assert.strictEqual(limits.Restores, false);
	assert.strictEqual(limits.MaxQuantity, 10000);
	assert.strictEqual(limits.MaxAmount, 20000);

	assert.strictEqual(validateLink("10.000,000", "20.000,00", limits), "");
	assert.strictEqual(validateLink("10.000,002", "20.000,00", limits), "O kg passa do saldo da linha da NF (10.000 kg).");
});

QUnit.test("2.500 kg valem R$ 5.000,00 pela proporção existente", function (assert) {
	assert.strictEqual(proportionalLinkAmount(purchaseLinkLimits(line()), "2.500"), 5000);
});

QUnit.test("linha sem fator de kg (disponível 0) não aceita vínculo", function (assert) {
	const limits = purchaseLinkLimits(line({ QuantityKg: null, AvailableQuantity: 0, AvailableAmount: 0 }));
	assert.strictEqual(limits.MaxQuantity, 0);
	assert.notStrictEqual(validateLink("1", "2", limits), "");
});

QUnit.module("PurchaseCoverageHelpers - distribuição");

QUnit.test("payload paralelo na ordem, sem vazias nem zeros", function (assert) {
	const payload = purchaseDistributionPayload([
		{ StorageTransactionKey: "a", Quantity: "1.500,5" },
		{ StorageTransactionKey: "b", Quantity: "" },
		{ StorageTransactionKey: "c", Quantity: "0" },
		{ StorageTransactionKey: "d", Quantity: "0,000" },
		{ StorageTransactionKey: "e", Quantity: "250" },
	]);
	assert.deepEqual(payload, { StorageTransactionKeys: ["a", "e"], Quantities: [1500.5, 250] });
	assert.deepEqual(purchaseDistributionPayload([]), { StorageTransactionKeys: [], Quantities: [] });
});

QUnit.test("validação: nenhuma, acima do total, no total e número inválido", function (assert) {
	assert.strictEqual(validatePurchaseDistribution(1000, [{ Quantity: "" }, { Quantity: "0" }]),
		"Informe ao menos uma entrega com kg maior que zero.");
	assert.strictEqual(validatePurchaseDistribution(1000, [{ Quantity: "600" }, { Quantity: "400,001" }]),
		"A distribuição passa dos 1.000 kg do vínculo.");
	assert.strictEqual(validatePurchaseDistribution(1000, [{ Quantity: "600" }, { Quantity: "400" }]), "");
	assert.strictEqual(validatePurchaseDistribution(1000, [{ Quantity: "100" }]), "", "pode distribuir só parte");
	assert.strictEqual(validatePurchaseDistribution(1000, [{ Quantity: "4.25" }]), "Número inválido: use o formato 1.234,56.");
});

QUnit.module("PurchaseCoverageHelpers - quadro do contrato");

QUnit.test("com preço em R$: kg e R$ por linha", function (assert) {
	const rows = purchaseContractBoard(normalizePurchaseContractCoverage({
		ContractedQuantity: 50000, DeliveredQuantity: 30000, CoveredQuantity: 20000, PendingQuantity: 5000, BalanceQuantity: 10000,
		PricePerKg: 2, DeliveredAmount: 60000, CoveredAmount: 40000, PendingAmount: 10000, BalanceAmount: 20000,
	}));
	assert.deepEqual(rows.map(r => r.Label), ["Contratado", "Entregue", "Coberto por NF", "Pendente", "Saldo"]);
	assert.deepEqual(rows.map(r => r.Quantity), [50000, 30000, 20000, 5000, 10000]);
	assert.deepEqual(rows.map(r => r.Amount), [null, 60000, 40000, 10000, 20000]);
	assert.ok(rows.every(r => r.Note === ""));
});

QUnit.test("sem preço em R$: nenhum R$ e a nota no Saldo", function (assert) {
	const rows = purchaseContractBoard(normalizePurchaseContractCoverage({
		ContractedQuantity: 50000, DeliveredQuantity: 30000, CoveredQuantity: 20000, CoveredAmount: 40000, BalanceQuantity: 10000,
	}));
	assert.ok(rows.every(r => r.Amount === null), "nem o coberto, que o servidor sempre preenche");
	assert.strictEqual(rows[4].Note, "Contrato sem preço em R$: saldo só em kg.");
	assert.strictEqual(rows[1].Note, "");
});

QUnit.module("PurchaseCoverageHelpers - rotas");

QUnit.test("registro de rotas da cobertura de compra", function (assert) {
	assert.strictEqual(ServerRoutes.purchaseCoverageForInvoice(CONTRACT_KEY), `/odata/PurchaseCoverageForInvoice(Key=${CONTRACT_KEY})`);
	assert.strictEqual(ServerRoutes.purchaseCoverageLinkableContracts(LINE_KEY), `/odata/PurchaseCoverageLinkableContracts(Key=${LINE_KEY})`);
	assert.strictEqual(ServerRoutes.purchaseCoverageLinkableDeliveries(LINE_KEY, CONTRACT_KEY),
		`/odata/PurchaseCoverageLinkableDeliveries(Key=${LINE_KEY},PurchaseContractKey=${CONTRACT_KEY})`);
	assert.strictEqual(ServerRoutes.purchaseCoverageForContract(CONTRACT_KEY), `/odata/PurchaseCoverageForContract(Key=${CONTRACT_KEY})`);
	assert.strictEqual(ServerRoutes.purchaseCoverageCreateLink, "/odata/PurchaseCoverageCreateLink");
	assert.strictEqual(ServerRoutes.purchaseCoverageDistribute, "/odata/PurchaseCoverageDistribute");
	assert.strictEqual(ServerRoutes.purchaseCoveragePlanSave, "/odata/PurchaseCoveragePlanSave");
	assert.strictEqual(ServerRoutes.purchaseCoveragePlanRemove, "/odata/PurchaseCoveragePlanRemove");
});

QUnit.module("PurchaseCoverageHelpers - seção e diálogo");

const OPTIONS = normalizePurchaseCoverageContractOptions([
	{ PurchaseContractKey: "aaaaaaaa-0000-0000-0000-000000000001", Code: "C-1", ItemCode: "SOJA", IsLineContract: false },
	{ PurchaseContractKey: CONTRACT_KEY, Code: "C-2", ItemCode: "SOJA", IsLineContract: true },
]);

QUnit.test("seção: vazia/desligada não traz ação nem texto", function (assert) {
	const view = purchaseCoverageView(null);
	assert.deepEqual([view.Lines, view.CurrentLinks, view.ReversedLinks, view.Plans], [[], [], [], []]);
	assert.strictEqual(view.CanAct, false);
	assert.strictEqual(view.CarrierText, "");
	assert.notOk("Enabled" in view, "Enabled é das opções/resumo, não da parte apresentada");
});

QUnit.test("seção: Self liga as ações por linha (saldo > 0,001) e por vínculo vivo; estornado vai à parte", function (assert) {
	const view = purchaseCoverageView(normalizePurchaseCoverage({
		Enabled: true, Carrier: "Self",
		Lines: [
			{ PurchaseInvoiceItemKey: LINE_KEY, AvailableQuantity: 5 },
			{ PurchaseInvoiceItemKey: "x", AvailableQuantity: 0.0005 },
		],
		Links: [
			{ Key: "l1", Status: "Active", StorageTransactionKey: null },
			{ Key: "l2", Status: "Active", StorageTransactionKey: "st" },
			{ Key: "l3", Status: "Pending", StorageTransactionKey: null },
			{ Key: "l4", Status: "Reversed", StorageTransactionKey: null },
		],
	}));
	assert.deepEqual(view.Lines.map(l => l.CanLink), [true, false]);
	assert.deepEqual(view.CurrentLinks.map(l => l.Key), ["l1", "l2", "l3"]);
	assert.deepEqual(view.CurrentLinks.map(l => l.CanDistribute), [true, false, true], "só vínculo vivo sem romaneio");
	assert.deepEqual(view.CurrentLinks.map(l => l.CanReverse), [true, true, true]);
	assert.deepEqual(view.ReversedLinks.map(l => l.Key), ["l4"]);
	assert.strictEqual(view.CanAct, true);
	assert.strictEqual(view.IsPlan, false);
});

QUnit.test("seção: contra-nota é só leitura (sem ação) e explica; None com recusa mostra o texto e nenhuma ação", function (assert) {
	const counter = purchaseCoverageView(normalizePurchaseCoverage({
		Enabled: true, Carrier: "CounterNote", CounterNoteKey: "k", CounterNoteNumber: "9-1",
		Lines: [{ AvailableQuantity: 5 }], Links: [{ Key: "l1", Status: "Active" }],
	}));
	assert.strictEqual(counter.CanAct, false);
	assert.deepEqual([counter.Lines[0].CanLink, counter.CurrentLinks[0].CanDistribute, counter.CurrentLinks[0].CanReverse], [false, false, false]);
	assert.strictEqual(counter.CarrierText, "A cobertura desta NF fica na contra-nota 9-1.");
	assert.strictEqual(counter.HasCounterNote, true);

	const none = purchaseCoverageView(normalizePurchaseCoverage({ Enabled: true, Carrier: "None", Refusal: "Sem cobertura." }));
	assert.strictEqual(none.CanAct, false);
	assert.strictEqual(none.Refusal, "Sem cobertura.");
	assert.strictEqual(none.HasCounterNote, false);
});

QUnit.test("seção: Plan permite planejar, lista os planos e não oferece distribuir/estornar", function (assert) {
	const view = purchaseCoverageView(normalizePurchaseCoverage({
		Enabled: true, Carrier: "Plan", Lines: [{ AvailableQuantity: 5 }], Plans: [{ Key: "p1" }],
	}));
	assert.strictEqual(view.IsPlan, true);
	assert.strictEqual(view.CanAct, true);
	assert.strictEqual(view.Lines[0].CanLink, true);
	assert.strictEqual(view.ShowPlans, true);
	assert.strictEqual(purchaseCoverageView(normalizePurchaseCoverage({ Enabled: true, Carrier: "Self" })).ShowPlans, false);
});

QUnit.test("diálogo: estado inicial pela linha — o contrato da linha vem escolhido, kg e R$ são o saldo", function (assert) {
	const seed = purchaseLinkSeed(line({ ItemCode: "SOJA", ItemName: "Soja", PurchaseContractKey: CONTRACT_KEY.toUpperCase() }), OPTIONS, "Self");
	assert.strictEqual(seed.Title, "Vincular saldo");
	assert.strictEqual(seed.ConfirmText, "Vincular");
	assert.strictEqual(seed.ContractKey, CONTRACT_KEY);
	assert.strictEqual(seed.ContractOnly, false);
	assert.strictEqual(seed.QuantityText, "10.000");
	assert.strictEqual(seed.AmountText, "20.000,00");
	assert.strictEqual(seed.LineText, "Saldo da linha da NF: 10.000 kg e R$ 20.000,00.");
	assert.strictEqual(seed.LimitText, "Máximo: 10.000 kg e R$ 20.000,00 (o saldo da linha).");
	assert.strictEqual(seed.Message, "");
	assert.deepEqual(seed.Deliveries, []);
});

QUnit.test("diálogo: sem marca IsLineContract usa a chave da linha; sem nenhum dos dois, nada escolhido; Plan muda os textos", function (assert) {
	const noFlag = OPTIONS.map(o => ({ ...o, IsLineContract: false }));
	assert.strictEqual(purchaseLinkSeed(line({ PurchaseContractKey: CONTRACT_KEY }), noFlag, "Plan").ContractKey, CONTRACT_KEY);
	const none = purchaseLinkSeed(line({ PurchaseContractKey: null }), noFlag, "Plan");
	assert.strictEqual(none.ContractKey, "");
	assert.strictEqual(none.Title, "Planejar cobertura");
	assert.strictEqual(none.ConfirmText, "Planejar");
	assert.strictEqual(purchaseLinkSeed(line(), [], "Self").ContractKey, "");
});

QUnit.module("PurchaseCoverageHelpers - contrato: painel e lista de NFs");

const DELIVERY_A = "aaaaaaaa-0000-0000-0000-00000000000a";
const DELIVERY_B = "bbbbbbbb-0000-0000-0000-00000000000b";

const contractRaw = (priced: boolean) => ({
	ContractedQuantity: 50000, DeliveredQuantity: 30000, CoveredQuantity: 20000, PendingQuantity: 5000, BalanceQuantity: 10000,
	PricePerKg: priced ? 2 : null, DeliveredAmount: priced ? 60000 : null, CoveredAmount: 40000, PendingAmount: 10000, BalanceAmount: priced ? 20000 : null,
	Deliveries: [{ StorageTransactionKey: DELIVERY_A, Code: "R-1", InvoiceNumbers: "10-1" }],
	Links: [
		{ Key: "l1", InvoiceNumber: "10", TaxDocument: "10-1", InvoiceType: "Normal", Status: "Active", Quantity: 1000, Amount: 2000, StorageTransactionKey: DELIVERY_A },
		{ Key: "l2", InvoiceNumber: "11", TaxDocument: "11-1", InvoiceType: "Return", Status: "Pending", Quantity: 500, Amount: 1000, StorageTransactionKey: DELIVERY_B },
		{ Key: "l3", InvoiceNumber: "12", TaxDocument: "12-1", InvoiceType: "Normal", Status: "Reversed", Quantity: 500, Amount: 1000, StorageTransactionKey: DELIVERY_A },
		{ Key: "l4", InvoiceNumber: "13", TaxDocument: "13-1", InvoiceType: "Normal", Status: "Active", Quantity: 300, Amount: 600, StorageTransactionKey: null },
	],
});

QUnit.test("resumo do contrato: a seção liga pelas opções, não pelo corpo", function (assert) {
	assert.strictEqual(normalizePurchaseContractSummary(contractRaw(true)).Enabled, true);
	assert.strictEqual(normalizePurchaseContractSummary(null).Enabled, true);
	assert.strictEqual(normalizePurchaseContractSummary(contractRaw(true)).Links.length, 4);
});

QUnit.test("painel do contrato: quadro, NFs vigentes (sem estornadas) e se há R$", function (assert) {
	const priced = purchaseContractCoverageView(normalizePurchaseContractSummary(contractRaw(true)));
	assert.strictEqual(priced.Board.length, 5);
	assert.strictEqual(priced.HasPrice, true);
	assert.deepEqual(priced.Links.map(l => l.Key), ["l1", "l2", "l4"]);
	assert.strictEqual(priced.Links[0].StatusText, "Ativo");
	assert.strictEqual(priced.Links[1].StatusText, "Pendente");
	assert.deepEqual([priced.Links[0].TypeText, priced.Links[1].TypeText], ["Normal", "Devolução"]);
	assert.strictEqual(priced.Deliveries.length, 1);

	const unpriced = purchaseContractCoverageView(normalizePurchaseContractSummary(contractRaw(false)));
	assert.strictEqual(unpriced.HasPrice, false);

	const empty = purchaseContractCoverageView(null);
	assert.deepEqual([empty.Board, empty.Links, empty.Deliveries, empty.HasPrice], [[], [], [], false]);
});

QUnit.test("NFs de uma entrega: só as vigentes daquele romaneio", function (assert) {
	const links = purchaseContractCoverageView(normalizePurchaseContractSummary(contractRaw(true))).Links;
	assert.deepEqual(purchaseDeliveryLinks(links, DELIVERY_A).map(l => l.Key), ["l1"], "o estornado fica de fora");
	assert.deepEqual(purchaseDeliveryLinks(links, DELIVERY_B).map(l => l.Key), ["l2"]);
	assert.deepEqual(purchaseDeliveryLinks(links, ""), [], "sem chave nada casa (nem o vínculo sem romaneio)");
	assert.deepEqual(purchaseDeliveryLinks(links, "cccccccc-0000-0000-0000-00000000000c"), []);
});

QUnit.module("PurchaseCoverageHelpers - conciliação");

QUnit.test("colunas R$/Situação/Contrato só quando o vínculo traz R$ (chave ligada)", function (assert) {
	assert.strictEqual(reconciliationShowsCoverage([{ Amount: null }, { Amount: null }]), false, "chave desligada");
	assert.strictEqual(reconciliationShowsCoverage([{ Amount: 0 }]), true, "zero é valor");
	assert.strictEqual(reconciliationShowsCoverage([{ Amount: null }, { Amount: 10 }]), true);
	assert.strictEqual(reconciliationShowsCoverage([]), false);
	assert.strictEqual(reconciliationShowsCoverage(undefined), false);
	assert.strictEqual(reconciliationShowsCoverage([{ Amount: undefined }]), false);
});

QUnit.module("PurchaseCoverageHelpers - estorno");

QUnit.test("descrição do estorno: vínculo sem romaneio diz 'sem romaneio'", function (assert) {
	assert.strictEqual(purchaseReverseDescription({ ContractCode: "00003697", StorageTransactionCode: "", Quantity: 1000, Amount: 2000 }),
		"Contrato 00003697, sem romaneio: 1.000 kg e R$ 2.000,00.");
	assert.strictEqual(purchaseReverseDescription({ ContractCode: "C-1", StorageTransactionCode: "R-9", Quantity: 500, Amount: 10 }),
		"Contrato C-1, romaneio R-9: 500 kg e R$ 10,00.");
	assert.ok(purchaseReverseDescription({ ContractCode: "", StorageTransactionCode: null, Quantity: 1, Amount: 1 }).startsWith("Contrato -, sem romaneio:"));
});

QUnit.module("PurchaseCoverageHelpers - entrega futura");

const BALANCE = { MotherKey: "m1", MotherNumber: "500", Situation: "PendingReturn", Lines: [{ InvoicedKg: 10, InvoicedAmount: 20, BalanceKg: 4, BalanceAmount: 8 }] };

QUnit.test("documento: traz o saldo da NF mãe; sem ele, null", function (assert) {
	const view = purchaseCoverageView(normalizePurchaseCoverage({ Enabled: true, Carrier: "None", FutureDelivery: BALANCE }));
	assert.strictEqual(view.FutureDelivery.SituationText, "Pendente de devolução", "também com Carrier None");
	assert.strictEqual(purchaseCoverageView(normalizePurchaseCoverage({ Enabled: true })).FutureDelivery, null);
	assert.strictEqual(purchaseCoverageView(null).FutureDelivery, null);
	const named = purchaseCoverageView(normalizePurchaseCoverage({
		Enabled: true, Carrier: "Self", Lines: [{ ItemCode: "SOJA", ItemName: "Soja" }],
		FutureDelivery: { ...BALANCE, Lines: [{ ItemCode: "SOJA" }] },
	}));
	assert.strictEqual(named.FutureDelivery.Lines[0].ItemName, "Soja", "nome vem das linhas do próprio documento");
});

QUnit.test("vínculo da NF mãe não se distribui nas entregas, mas se estorna", function (assert) {
	const [link] = purchaseCoverageView(normalizePurchaseCoverage({
		Enabled: true, Carrier: "Self", Links: [{ Key: "l1", Status: "Active", Kind: "FutureDeliveryInvoice" }],
	})).CurrentLinks;
	assert.deepEqual([link.CanDistribute, link.CanReverse], [false, true]);
});

QUnit.test("diálogo da NF mãe: só o contrato, sem escolha de entrega", function (assert) {
	const mother = purchaseLinkSeed(line(), OPTIONS, "Self", true);
	assert.deepEqual([mother.ContractOnly, mother.ContractOnlyFixed], [true, true]);
	const common = purchaseLinkSeed(line(), OPTIONS, "Self");
	assert.deepEqual([common.ContractOnly, common.ContractOnlyFixed], [false, false]);
});

QUnit.test("remessa: só os contratos com vínculo vigente da NF mãe", function (assert) {
	const mother = (links: object[]) => normalizePurchaseCoverage({ Enabled: true, Carrier: "Self", Links: links });
	const link = (overrides: object = {}) => ({ Kind: "FutureDeliveryInvoice", Status: "Active", PurchaseContractKey: CONTRACT_KEY.toUpperCase(), ...overrides });
	const covered = remittanceContracts(OPTIONS, "m1", mother([link()]));
	assert.deepEqual(covered.Contracts.map(o => o.Code), ["C-2"], "chave sem diferenciar maiúsculas");
	assert.deepEqual([covered.Warning, covered.Error], ["", ""]);
	assert.deepEqual(remittanceContracts(OPTIONS, "m1", mother([link({ Status: "Reversed" })])).Contracts, [], "estornado não cobre");
	assert.deepEqual(remittanceContracts(OPTIONS, "m1", mother([link({ Kind: "Invoice" })])).Contracts, []);
});

QUnit.test("remessa: sem mãe, mãe que nada cobre e falha na leitura são casos diferentes", function (assert) {
	assert.deepEqual(remittanceContracts(OPTIONS, "", null), { Contracts: OPTIONS, Warning: "", Error: "" }, "sem mãe");
	assert.deepEqual(remittanceContracts(OPTIONS, "m1", normalizePurchaseCoverage({ Enabled: true })), {
		Contracts: [], Warning: "", Error: "A NF mãe desta remessa não cobre nenhum contrato que esta linha possa usar.",
	}, "nada coberto");
	assert.deepEqual(remittanceContracts(OPTIONS, "m1", null), {
		Contracts: OPTIONS, Error: "",
		Warning: "Não foi possível consultar os contratos da NF mãe. O sistema confere o contrato ao gravar.",
	}, "falha: sem filtro, com aviso");
});

QUnit.test("contrato: mães com os totais das linhas; o quadro não muda e o vínculo da mãe se identifica", function (assert) {
	const raw = contractRaw(true);
	const view = purchaseContractCoverageView(normalizePurchaseContractSummary({
		...raw, FutureDelivery: [BALANCE],
		Links: [...raw.Links, { Key: "l5", InvoiceType: "Normal", Status: "Active", Kind: "FutureDeliveryInvoice", Quantity: 10, Amount: 20 }],
	}));
	assert.deepEqual(view.FutureDeliveries.map(m => [m.MotherKey, m.MotherNumberText, m.InvoicedKg, m.RemittedKg, m.BalanceKg, m.BalanceAmount]),
		[["m1", "500", 10, 0, 4, 8]]);
	assert.deepEqual(view.Board, purchaseContractCoverageView(normalizePurchaseContractSummary(raw)).Board);
	assert.strictEqual(view.Links.find(l => l.Key === "l5").TypeText, "NF mãe");
	assert.deepEqual(purchaseContractCoverageView(null).FutureDeliveries, []);
});

// O vínculo da remessa é comum (Kind Invoice): o papel sai da lista de remessas das NFs mãe do próprio resumo.
QUnit.test("NFs do contrato: a remessa de uma NF mãe do contrato aparece como Remessa", function (assert) {
	const raw = contractRaw(true);
	const view = purchaseContractCoverageView(normalizePurchaseContractSummary({
		...raw, FutureDelivery: [{ ...BALANCE, Remittances: [{ Key: "nf-remessa", Number: "14002" }] }],
		Links: [
			{ ...raw.Links[0], PurchaseInvoiceKey: "nf-remessa", Kind: "Invoice" },
			{ ...raw.Links[3], PurchaseInvoiceKey: "nf-comum", Kind: "Invoice" },
			{ ...raw.Links[1], PurchaseInvoiceKey: "", Kind: "Invoice" },
		],
	}));
	assert.deepEqual(view.Links.map(l => l.TypeText), ["Remessa", "Normal", "Devolução"]);
});
