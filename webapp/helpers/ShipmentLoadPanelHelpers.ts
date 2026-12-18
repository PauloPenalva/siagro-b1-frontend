/** Raia do Painel de Cargas: a lista, a situação que ela mostra e o contador do cabeçalho. */
export type PanelLane = { id: string; status: string; count: string };

/** GAC-1226: NF emitida antes da expedição. Só existe com a cobertura fiscal ligada. */
export const ADVANCE_LANE_ID = "listAdvanceInvoiced";

/** As raias do painel, na ordem em que a carga anda. */
const LANES: PanelLane[] = [
  { id: "listPlanned", status: "Planned", count: "countPlanned" },
  // GAC-1226: nada expedido ainda — logo depois da Planejada; ao expedir, a carga passa a Faturada ou Faturada Parcial.
  { id: ADVANCE_LANE_ID, status: "AdvanceInvoiced", count: "countAdvanceInvoiced" },
  { id: "listOpen", status: "Open", count: "countOpen" },
  // GAC-1181, Task 11: entre Carregada e Faturada Parcial — a carga descarregou num armazém
  // intermediário e aguarda a saída do transbordo antes de seguir o ciclo de faturamento.
  { id: "listInTransshipment", status: "InTransshipment", count: "countInTransshipment" },
  { id: "listPartiallyInvoiced", status: "PartiallyInvoiced", count: "countPartiallyInvoiced" },
  { id: "listInvoiced", status: "Invoiced", count: "countInvoiced" },
  // GAC-1171 (melhorias): entre Faturada e Devolvida, a carga marcada como descarregada no destino.
  { id: "listDischarged", status: "Discharged", count: "countDischarged" },
  // Spec 2026-10-09: recusa registrada aguardando as NF-e de entrada; a carga fica travada até concluir ou cancelar.
  { id: "listRefusalPending", status: "RefusalPending", count: "countRefusalPending" },
  { id: "listReturned", status: "Returned", count: "countReturned" },
  // GAC-1213: logo após Devolvida — também é um encerramento sem faturar, com a mercadoria perdida.
  { id: "listTransitLoss", status: "TransitLoss", count: "countTransitLoss" },
  { id: "listCompleted", status: "Completed", count: "countCompleted" },
];

/**
 * Raias que o painel lê. Cobertura fiscal desligada (ou STANDALONE): sem a Faturada antecipada, que ficaria sempre vazia
 * e custaria uma consulta a mais a cada atualização.
 */
export function panelLanes(coverageEnabled: boolean): PanelLane[] {
  return coverageEnabled === true ? LANES : LANES.filter(l => l.id !== ADVANCE_LANE_ID);
}

/**
 * `$filter` de uma raia. O status entra como string crua, e não via `sap.ui.model.Filter`: filtro de enum monta o literal
 * errado no V4 e estoura "Unsupported type".
 */
export function laneFilter(status: string, date: string, branchCode: string): string {
  const filters = [`Status eq '${status}'`];

  if (date) {
    // LoadDate é datetime: o dia inteiro precisa de um intervalo, não de igualdade.
    filters.push(`LoadDate ge ${date}T00:00:00Z`);
    filters.push(`LoadDate le ${date}T23:59:59Z`);
  }

  if (branchCode) {
    filters.push(`BranchCode eq '${branchCode.replace(/'/g, "''")}'`);
  }

  return filters.join(" and ");
}
