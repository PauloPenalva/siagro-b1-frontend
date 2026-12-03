import formatter from "siagrob1/model/formatter";

/** Configuração da integração SAP da empresa (modelo devolvido pelos três endpoints). */
export type SapIntegrationSettings = {
  InvoiceSyncEnabled: boolean;
  InvoiceSyncIntervalMinutes: number;
  InvoiceSyncLastRunAt: string;
  /** Códigos (OCRG) dos grupos de fornecedor que são produtor rural, separados por vírgula. */
  RuralProducerGroupCodes: string;
};

export const MIN_SYNC_INTERVAL_MINUTES = 1;
export const MAX_SYNC_INTERVAL_MINUTES = 1440;
export const INVALID_INTERVAL_MESSAGE = "Informe um intervalo entre 1 e 1440 minutos.";

/**
 * Normaliza a resposta do servidor. Esta API já devolveu camelCase em REST puro e PascalCase em
 * OData, então os dois formatos são aceitos em vez de apostar em um.
 */
export function normalizeSapIntegrationSettings(raw: unknown): SapIntegrationSettings {
  const data = (raw ?? {}) as Record<string, unknown>;
  const pick = (name: string) => data[name] ?? data[name.charAt(0).toLowerCase() + name.slice(1)];

  const interval = Number(pick("InvoiceSyncIntervalMinutes"));

  return {
    InvoiceSyncEnabled: pick("InvoiceSyncEnabled") === true,
    InvoiceSyncIntervalMinutes: interval > 0 ? interval : 15,
    InvoiceSyncLastRunAt: (pick("InvoiceSyncLastRunAt") as string) || null,
    RuralProducerGroupCodes: (pick("RuralProducerGroupCodes") as string) || "",
  };
}

/** O intervalo vale de 1 a 1440 minutos e é inteiro (mesma regra do servidor). */
export function isValidSyncInterval(value: unknown): boolean {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= MIN_SYNC_INTERVAL_MINUTES && minutes <= MAX_SYNC_INTERVAL_MINUTES;
}

export const NEVER_RUN_TEXT = "Nunca";

/**
 * Texto da "Última execução". Calculado no controller, e não num formatter dentro de expression binding,
 * onde `.formatter.formatDateTime` pode não resolver e deixar o campo em branco.
 */
export function formatLastRunText(value?: string): string {
  return value ? formatter.formatDateTime(value) : NEVER_RUN_TEXT;
}

/** "112,113" para as chaves do MultiComboBox; vazio ou espaços dão lista vazia. */
export function groupCodesToKeys(csv?: string): string[] {
  return (csv ?? "").split(",").map((code) => code.trim()).filter(Boolean);
}

/** Chaves selecionadas para o texto gravado: ordenado (numérico) e sem repetição. */
export function keysToGroupCodes(keys: string[]): string {
  return [...new Set((keys ?? []).filter(Boolean))].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).join(",");
}
