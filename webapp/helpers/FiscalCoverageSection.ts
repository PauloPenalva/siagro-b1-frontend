import JSONModel from "sap/ui/model/json/JSONModel";
import View from "sap/ui/core/mvc/View";
import { sendJson } from "siagrob1/helpers/FetchHelpers";
import AccountingAdjustmentDialog from "siagrob1/helpers/AccountingAdjustmentDialog";
import {
	COVERAGE_OFF, FiscalCoverageDelivery, FiscalCoverageOptions, FiscalCoverageSummary, cachedFiscalCoverageOptions, coverageModelData,
	invalidateFiscalCoverageOptions, normalizeCoverage, requestFiscalCoverageOptions,
} from "siagrob1/helpers/FiscalCoverageHelpers";

/**
 * Seção "Cobertura fiscal" de uma tela (carga, contrato, documento de saída; GAC-1226 §9): dona do JSONModel `coverage`
 * da view e da leitura do resumo. O que muda de uma tela para outra é a rota da function e como o resumo vira as partes
 * da tela (`present`, funções puras em FiscalCoverageHelpers).
 *
 * - Cobertura desligada ou STANDALONE: só as opções (lidas uma vez por sessão) e nenhuma requisição nova.
 * - Enquanto lê: `Loading`; o quadro anterior (real) continua à vista numa releitura. Nada de zeros antes da primeira
 *   resposta nem depois de uma falha (`Loaded` false); a falha fica escrita em `Error`.
 * - Resposta atrasada (de outra chave, ou de uma leitura já substituída) é descartada.
 * - Resumo com `Enabled` false (a cobertura foi desligada nesta sessão): a seção desliga, sem quadro de zeros.
 */
export default class FiscalCoverageSection<T extends object, S extends { Enabled: boolean } = FiscalCoverageSummary> {
	private readonly model: JSONModel;
	private key: string = null;
	private sequence = 0;
	/** "Ajuste contábil" de uma entrega da seção (parte B), criado na primeira abertura. */
	private accountingAdjustment: AccountingAdjustmentDialog = null;

	constructor(
		private readonly view: View,
		private readonly route: (key: string) => string,
		private readonly present: (s: S) => T,
		private readonly failureText: string,
		/** Leitura do corpo da resposta; a cobertura de venda é o padrão. */
		private readonly normalize: (raw: unknown) => S = normalizeCoverage as unknown as (raw: unknown) => S,
		/** Quais opções valem para esta tela (a cobertura de compra liga por `PurchaseEnabled`); o padrão é o que veio. */
		private readonly adapt: (options: FiscalCoverageOptions) => FiscalCoverageOptions = options => options,
	) {
		this.model = new JSONModel(this.initialData(cachedFiscalCoverageOptions() ?? COVERAGE_OFF));
		view.setModel(this.model, "coverage");
	}

	/**
	 * Troca de registro (route matched), síncrono: a view sobrevive à troca e o quadro anterior não pode aparecer. Devolve
	 * as opções já conhecidas na sessão, ou `null` se ainda não chegaram.
	 */
	reset(key: string): FiscalCoverageOptions {
		this.key = key;
		this.sequence++;
		const known = cachedFiscalCoverageOptions();
		this.model.setData(this.initialData(known ?? COVERAGE_OFF));
		return known;
	}

	/** Grava as opções que chegaram (ligada: a seção fica ocupada até a leitura). */
	applyOptions(options: FiscalCoverageOptions): void {
		this.model.setData(this.initialData(options));
	}

	/** Opções da tela + partes vazias; a seção só lê o resumo se a tela estiver ligada. */
	private initialData(options: FiscalCoverageOptions) {
		return {
			...coverageModelData(this.adapt(options), this.present as unknown as (s: FiscalCoverageSummary) => T),
			Summary: this.normalize(null),
		};
	}

	isEnabled(): boolean {
		return this.model.getProperty("/Enabled") === true;
	}

	/** reset + opções + leitura, para as telas que não têm outra coisa a esperar junto. */
	async open(key: string): Promise<FiscalCoverageOptions> {
		this.reset(key);
		const options = await requestFiscalCoverageOptions();
		if (this.key !== key) return options;

		this.applyOptions(options);
		if (this.isEnabled()) await this.refresh(key);
		return options;
	}

	/**
	 * Relê o resumo (depois de cada ação que muda Real, Fiscal ou Saldo). Desligada, ou com uma chave que já não é a da
	 * tela, não faz nada: nem toca no modelo nem derruba a leitura vigente.
	 */
	async refresh(key: string = this.key): Promise<void> {
		if (!key || key !== this.key || !this.isEnabled()) return;
		const sequence = ++this.sequence;
		const current = (): boolean => this.key === key && this.sequence === sequence;
		this.model.setProperty("/Loading", true);

		try {
			const result = await sendJson("GET", this.route(key));
			if (!current()) return;

			if (!result.ok) {
				this.fail(`${this.failureText}: ${result.message}`);
				return;
			}

			const summary = this.normalize(result.data);
			if (summary.Enabled === false) {
				// A cobertura foi desligada depois que as opções foram lidas: a seção some, em vez de um quadro de zeros, e
				// as próximas telas releem as opções.
				invalidateFiscalCoverageOptions();
				this.model.setData(this.initialData(COVERAGE_OFF));
				return;
			}
			this.model.setProperty("/Summary", summary);
			this.setParts(this.present(summary));
			this.model.setProperty("/Loaded", true);
			this.model.setProperty("/Error", "");
		} catch (e) {
			if (current()) this.fail(`${this.failureText}: ${(e as Error)?.message ?? ""}`);
		} finally {
			// Só a leitura vigente desliga o ocupado: a substituta ainda está a caminho.
			if (current()) this.model.setProperty("/Loading", false);
		}
	}

	/**
	 * Botão de linha "Ajuste contábil" (visível por `canAdjustAccountingRow`): abre o diálogo já no par e, gravado, relê o
	 * resumo como depois das outras ações da seção. Mesma lógica nas três telas (carga, contrato, documento).
	 */
	async openAccountingAdjustment(delivery: FiscalCoverageDelivery): Promise<void> {
		if (!delivery?.DeliveryItemKey || !delivery.SalesContractKey) return;
		this.accountingAdjustment ??= new AccountingAdjustmentDialog({
			controller: this.view.getController(),
			view: this.view,
			onCreated: () => void this.refresh(),
		});
		await this.accountingAdjustment.openPair(delivery);
	}

	private fail(message: string): void {
		this.model.setProperty("/Summary", this.normalize(null));
		this.setParts(this.present(null));
		this.model.setProperty("/Loaded", false);
		this.model.setProperty("/Error", message);
	}

	private setParts(parts: T): void {
		for (const [name, value] of Object.entries(parts)) {
			this.model.setProperty(`/${name}`, value);
		}
	}
}
