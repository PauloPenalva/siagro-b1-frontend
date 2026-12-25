/**
 * Dono do "ocupado" de uma leitura que pode ser substituída ou pulada (lista de entregas de um diálogo). Só a ÚLTIMA
 * leitura vale: `start` abre uma, `skip` cancela a vigente sem abrir outra (ex.: "Só o contrato"), `finish` diz se a
 * resposta ainda é a vigente. `isBusy` é verdadeiro só enquanto a vigente está a caminho, então nenhum caminho (nova
 * leitura, pulo, fechamento, resposta velha) deixa o ocupado preso.
 */
export default class LatestRequest {
	private sequence = 0;
	private inFlight = false;

	/** Abre uma leitura e devolve o token dela; qualquer leitura anterior passa a ser velha. */
	start(): number {
		this.inFlight = true;
		return ++this.sequence;
	}

	/** Cancela a leitura vigente sem abrir outra: nada a caminho. */
	skip(): void {
		this.sequence++;
		this.inFlight = false;
	}

	/** A resposta do token chegou: true se ainda é a vigente (e solta o ocupado); false se é velha e deve ser descartada. */
	finish(token: number): boolean {
		if (token !== this.sequence) return false;
		this.inFlight = false;
		return true;
	}

	isBusy(): boolean {
		return this.inFlight;
	}
}
