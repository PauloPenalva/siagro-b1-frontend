import Detail from "siagrob1/controller/shipmentLoads/Detail.controller";

type RefreshableDetail = {
	currentLoadKey: () => string;
	getView: () => unknown;
	byId: (id: string) => unknown;
	refreshDischarges: () => void;
	_coverage: { refresh: (key: string) => Promise<void> };
};

/**
 * GAC-1226 §6 e §9: o ticket muda a apuração (Sem apuração → Provisória) e o Real. Gravar, alterar ou excluir uma
 * descarga no detalhe da carga relê a cobertura fiscal, senão o quadro fica parado até recarregar a página
 * (verificação ponta a ponta de 17/12: ticket de 37.920 gravado e o quadro seguia em "Sem apuração").
 */
QUnit.module("Detalhe da carga - cobertura fiscal acompanha a descarga");

QUnit.test("refreshDischarges relê a cobertura fiscal com a chave da carga", function (assert) {
	const controller = new Detail("siagrob1.controller.shipmentLoads.Detail") as unknown as RefreshableDetail;
	const refreshed: string[] = [];

	controller.currentLoadKey = () => "8949af75-51e5-49f3-a397-7fc10cd552f5";
	controller.getView = () => ({ getBindingContext: (): unknown => null });
	controller.byId = (): unknown => undefined;
	controller._coverage = {
		refresh: (key: string) => {
			refreshed.push(key);
			return Promise.resolve();
		},
	};

	controller.refreshDischarges();

	assert.deepEqual(refreshed, ["8949af75-51e5-49f3-a397-7fc10cd552f5"]);
});
