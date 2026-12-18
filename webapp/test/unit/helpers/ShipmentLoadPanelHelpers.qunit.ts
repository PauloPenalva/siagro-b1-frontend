import { ADVANCE_LANE_ID, laneFilter, panelLanes } from "siagrob1/helpers/ShipmentLoadPanelHelpers";

/** Revisão final F-I3: a raia "Faturada antecipada" só existe com a cobertura fiscal ligada. */
QUnit.module("ShipmentLoadPanelHelpers - raias do painel");

QUnit.test("cobertura ligada: a raia antecipada entra logo depois da Planejada", function (assert) {
	const ids = panelLanes(true).map(l => l.id);
	assert.strictEqual(ids[0], "listPlanned");
	assert.strictEqual(ids[1], ADVANCE_LANE_ID);
	assert.strictEqual(panelLanes(true).find(l => l.id === ADVANCE_LANE_ID).status, "AdvanceInvoiced");
});

QUnit.test("cobertura desligada ou STANDALONE: sem a raia antecipada, as outras na mesma ordem", function (assert) {
	const off = panelLanes(false).map(l => l.id);
	assert.notOk(off.includes(ADVANCE_LANE_ID));
	assert.deepEqual(off, panelLanes(true).map(l => l.id).filter(id => id !== ADVANCE_LANE_ID));
	assert.strictEqual(off.length, 10);
});

QUnit.test("laneFilter: situação, dia inteiro e filial com aspas escapadas", function (assert) {
	assert.strictEqual(laneFilter("Planned", "", ""), "Status eq 'Planned'");
	assert.strictEqual(laneFilter("Open", "2026-12-17", "O'1"),
		"Status eq 'Open' and LoadDate ge 2026-12-17T00:00:00Z and LoadDate le 2026-12-17T23:59:59Z and BranchCode eq 'O''1'");
});
