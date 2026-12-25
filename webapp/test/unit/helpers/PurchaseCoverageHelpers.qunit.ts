import {
	normalizePurchaseCoverage, normalizePurchaseContractCoverage, normalizePurchaseCoverageDeliveries,
	normalizePurchaseCoverageContractOptions, purchaseCarrierText, purchaseLinkLimits, purchaseDistributionPayload,
	validatePurchaseDistribution, purchaseContractBoard, PurchaseCoverageLine,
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
