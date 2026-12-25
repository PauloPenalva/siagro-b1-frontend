import LatestRequest from "siagrob1/helpers/LatestRequest";

QUnit.module("LatestRequest");

QUnit.test("uma leitura: ocupado até terminar", function (assert) {
	const latest = new LatestRequest();
	assert.strictEqual(latest.isBusy(), false);
	const token = latest.start();
	assert.strictEqual(latest.isBusy(), true);
	assert.strictEqual(latest.finish(token), true);
	assert.strictEqual(latest.isBusy(), false);
});

QUnit.test("leitura substituída por outra: a velha termina sem soltar o ocupado da nova", function (assert) {
	const latest = new LatestRequest();
	const first = latest.start();
	const second = latest.start();
	assert.strictEqual(latest.finish(first), false, "velha descartada");
	assert.strictEqual(latest.isBusy(), true, "a nova ainda está a caminho");
	assert.strictEqual(latest.finish(second), true);
	assert.strictEqual(latest.isBusy(), false);
});

QUnit.test("leitura pulada (Só o contrato) com outra em voo: solta o ocupado e a velha é descartada", function (assert) {
	const latest = new LatestRequest();
	const inFlight = latest.start();
	latest.skip();
	assert.strictEqual(latest.isBusy(), false, "nada a caminho: não pode ficar preso");
	assert.strictEqual(latest.finish(inFlight), false, "a resposta velha é descartada");
	assert.strictEqual(latest.isBusy(), false);
});

QUnit.test("fechar o diálogo (skip) e abrir de novo: a resposta da abertura anterior não mexe na nova", function (assert) {
	const latest = new LatestRequest();
	const old = latest.start();
	latest.skip();
	const fresh = latest.start();
	assert.strictEqual(latest.finish(old), false);
	assert.strictEqual(latest.isBusy(), true);
	assert.strictEqual(latest.finish(fresh), true);
	assert.strictEqual(latest.isBusy(), false);
});
