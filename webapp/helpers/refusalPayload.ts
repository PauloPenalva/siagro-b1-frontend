/* O projeto roda com strictNullChecks desligado; "| null" documenta o contrato (null = não se aplica). */
/* eslint-disable @typescript-eslint/no-redundant-type-constituents */
export type RefusalDestinationKey = "Rebilling" | "Warehouse" | "Transshipment" | "TransitLoss";

export type RefusalDestinationForm = {
  DestinationIndex: number;
  DestinationWarehouseCode?: string;
  TransitLossReason?: string;
  Reason?: string;
};

const DESTINATIONS: RefusalDestinationKey[] = ["Rebilling", "Warehouse", "Transshipment", "TransitLoss"];

/** Índice do RadioButtonGroup do diálogo de recusa para o destino. Ordem fixa: 0,1,2,3. */
export function destinationFromIndex(index: number): RefusalDestinationKey {
  return DESTINATIONS[index] ?? "Rebilling";
}

/** Armazém só se aplica à devolução ao armazém (1) e ao transbordo (2). */
function needsWarehouse(destination: RefusalDestinationKey): boolean {
  return destination === "Warehouse" || destination === "Transshipment";
}

/** Erro de validação em pt-BR, ou null se o formulário pode ser enviado. */
export function validateRefusalForm(form: RefusalDestinationForm): string | null {
  const destination = destinationFromIndex(form.DestinationIndex);

  if (!form.Reason?.trim()) {
    return "Informe o motivo da recusa.";
  }

  if (needsWarehouse(destination) && !form.DestinationWarehouseCode?.trim()) {
    return "Informe o armazém de destino da mercadoria devolvida.";
  }

  if (destination === "TransitLoss" && !form.TransitLossReason?.trim()) {
    return "Informe o tipo da quebra de trajeto.";
  }

  return null;
}

/** Parâmetros que dependem do destino; os que não se aplicam vão null (nunca undefined). */
export function destinationParameters(form: RefusalDestinationForm): {
  Destination: RefusalDestinationKey;
  DestinationWarehouseCode: string | null;
  TransitLossReason: string | null;
} {
  const destination = destinationFromIndex(form.DestinationIndex);

  return {
    Destination: destination,
    DestinationWarehouseCode: needsWarehouse(destination) ? (form.DestinationWarehouseCode?.trim() ?? null) : null,
    TransitLossReason: destination === "TransitLoss" ? (form.TransitLossReason?.trim() ?? null) : null,
  };
}

const TRANSIT_LOSS_CONFIRM_TEXT =
  "A quebra de trajeto devolve os documentos selecionados e retira o volume da carga. " +
  "A mercadoria não retorna a nenhum armazém e não fica disponível para faturamento. Confirmar?";

/**
 * Texto da confirmação da quebra. A recusa conclui na hora (GAC-1226): na filial que emite NF-e pelo Siagro as
 * devoluções são confirmadas junto com a quebra e a nota fiscal de cada uma fica pendente.
 */
export function transitLossConfirmText(withNfe: boolean): string {
  return withNfe
    ? `${TRANSIT_LOSS_CONFIRM_TEXT} As devoluções são confirmadas agora e a nota fiscal de cada uma fica pendente.`
    : TRANSIT_LOSS_CONFIRM_TEXT;
}

export type RefusalSuccessKind = "ReturnsPendingNote" | "TransitLoss" | "Transshipment" | "Warehouse" | "Rebilling";

/**
 * Qual mensagem de sucesso mostrar. `returnsPendingNote`: o servidor devolveu a `RefusalKey`, ou seja, as devoluções
 * nasceram marcadas para nota e a recusa já foi concluída com elas confirmadas e a nota pendente (GAC-1226).
 */
export function refusalSuccessKind(destination: RefusalDestinationKey, returnsPendingNote: boolean): RefusalSuccessKind {
  return returnsPendingNote ? "ReturnsPendingNote" : destination;
}

/**
 * A recusa gerou devoluções acompanhadas pela nota? O servidor só preenche `RefusalKey` quando grava o registro da
 * recusa, o que acontece só para devoluções marcadas para nota; a recusa de documentos sem esse acompanhamento (papel,
 * venda do SAP não emitida pelo Siagro) também conclui na hora, mas sem a chave. A resposta é `Ok(new { ... })`, fora
 * do EDM: sai em camelCase (`refusalKey`); o PascalCase fica como reserva, como no FormController da carga.
 */
export function refusalReturnsPendingNote(result: { refusalKey?: string; RefusalKey?: string }): boolean {
  return !!(result?.refusalKey ?? result?.RefusalKey);
}
