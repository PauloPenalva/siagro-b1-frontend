import formatter from "siagrob1/model/formatter";

/** Configuração da integração SAP da empresa (modelo devolvido pelos três endpoints). */
export type SapIntegrationSettings = {
  InvoiceSyncEnabled: boolean;
  InvoiceSyncIntervalMinutes: number;
  InvoiceSyncLastRunAt: string;
  /** Códigos (OCRG) dos grupos de fornecedor que são produtor rural, separados por vírgula. */
  RuralProducerGroupCodes: string;
  // Cobertura fiscal da saída pela carga (GAC-1226).
  FiscalCoverageEnabled: boolean;
  /** Data pura `yyyy-MM-dd` (sem hora, para o fuso não mudar o dia); null = ainda não definida (strictNullChecks está desligado). */
  FiscalCoverageStartDate: string;
  /** Cobertura fiscal da compra (GAC-1226); exige a cobertura da venda ligada e uma data de início. */
  PurchaseCoverageEnabled: boolean;
  /** Data pura `yyyy-MM-dd`; null = ainda não definida. */
  PurchaseCoverageStartDate: string;
  /** Utilização padrão da NF mãe e da remessa de entrega futura na compra; null = sem padrão. */
  FutureDeliveryMotherUsageCode: number;
  FutureDeliveryRemittanceUsageCode: number;
  AdvanceBillingEnabled: boolean;
  /** Ajustes fiscais de venda (complemento e devolução fiscal); exige a cobertura ligada. */
  FiscalAdjustmentsEnabled: boolean;
  CoverageRequireSameItem: boolean;
  /** kg, 3 casas. Double: o OData rejeita decimal como texto. */
  CoverageToleranceQuantity: number;
  /** R$, 2 casas. */
  CoverageToleranceAmount: number;
  NfeCancellationDeadlineHours: number;
  NfeCancellationWarningText: string;
};

/** Texto do aviso quando nada foi gravado: o mesmo que o servidor devolve (SapIntegrationSettings.DefaultCancellationWarningText). */
export const DEFAULT_CANCELLATION_WARNING_TEXT =
  "O prazo regular de cancelamento pode variar por estado; em São Paulo é de 24 horas. Cancelar fora do prazo, ou depois de a mercadoria sair, pode gerar multa. Confirme com a contabilidade.";
export const DEFAULT_CANCELLATION_DEADLINE_HOURS = 24;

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
  const num = (name: string, fallback: number) => {
    const raw = pick(name);
    const value = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
    return Number.isFinite(value) ? value : fallback;
  };
  const startDate = pick("FiscalCoverageStartDate");
  const purchaseStartDate = pick("PurchaseCoverageStartDate");
  const warningText = pick("NfeCancellationWarningText");

  return {
    InvoiceSyncEnabled: pick("InvoiceSyncEnabled") === true,
    InvoiceSyncIntervalMinutes: interval > 0 ? interval : 15,
    InvoiceSyncLastRunAt: (pick("InvoiceSyncLastRunAt") as string) || null,
    RuralProducerGroupCodes: (pick("RuralProducerGroupCodes") as string) || "",
    FiscalCoverageEnabled: pick("FiscalCoverageEnabled") === true,
    // O servidor devolve DateTime ("2026-12-01T00:00:00"): só o dia interessa.
    FiscalCoverageStartDate: typeof startDate === "string" && startDate ? startDate.slice(0, 10) : null,
    PurchaseCoverageEnabled: pick("PurchaseCoverageEnabled") === true,
    PurchaseCoverageStartDate: typeof purchaseStartDate === "string" && purchaseStartDate ? purchaseStartDate.slice(0, 10) : null,
    // Têm de chegar ao estado: o salvar manda null para o que falta, e null apaga a utilização gravada.
    FutureDeliveryMotherUsageCode: num("FutureDeliveryMotherUsageCode", null),
    FutureDeliveryRemittanceUsageCode: num("FutureDeliveryRemittanceUsageCode", null),
    AdvanceBillingEnabled: pick("AdvanceBillingEnabled") === true,
    FiscalAdjustmentsEnabled: pick("FiscalAdjustmentsEnabled") === true,
    CoverageRequireSameItem: pick("CoverageRequireSameItem") !== false,
    CoverageToleranceQuantity: num("CoverageToleranceQuantity", 0),
    CoverageToleranceAmount: num("CoverageToleranceAmount", 0),
    NfeCancellationDeadlineHours: num("NfeCancellationDeadlineHours", DEFAULT_CANCELLATION_DEADLINE_HOURS),
    NfeCancellationWarningText: typeof warningText === "string" && warningText.trim() ? warningText : DEFAULT_CANCELLATION_WARNING_TEXT,
  };
}

/**
 * Estado depois de mexer na chave da cobertura: desligá-la desliga o que depende dela (ajustes fiscais e cobertura de compra), que na tela
 * fica desabilitado enquanto a cobertura está desligada. Único lugar dessa regra; o save envia o estado como está.
 */
export function applyCoverageSwitch(settings: SapIntegrationSettings, coverageEnabled: boolean): SapIntegrationSettings {
  return { ...settings, FiscalCoverageEnabled: coverageEnabled, FiscalAdjustmentsEnabled: coverageEnabled && settings.FiscalAdjustmentsEnabled,
    PurchaseCoverageEnabled: coverageEnabled && settings.PurchaseCoverageEnabled };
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

/**
 * Recusa da cobertura fiscal, na mesma ordem e com as mesmas frases do servidor (SapIntegrationSettingsService):
 * "" = válido. Antecipa a frase; quem decide é o servidor.
 */
export function validateCoverageSettings(settings: SapIntegrationSettings): string {
  if (settings.FiscalCoverageEnabled && !settings.FiscalCoverageStartDate) {
    return "Informe a data de início da cobertura fiscal.";
  }
  if (settings.AdvanceBillingEnabled && !settings.FiscalCoverageEnabled) {
    return "A emissão de NF antes da expedição exige a cobertura fiscal ligada.";
  }
  if (settings.FiscalAdjustmentsEnabled && !settings.FiscalCoverageEnabled) {
    return "Os ajustes fiscais exigem a cobertura fiscal ligada.";
  }
  if (settings.PurchaseCoverageEnabled && !settings.PurchaseCoverageStartDate) {
    return "Informe a data de início da cobertura fiscal de compra.";
  }
  if (settings.PurchaseCoverageEnabled && !settings.FiscalCoverageEnabled) {
    return "A cobertura fiscal de compra exige a cobertura fiscal ligada.";
  }
  if (Number(settings.CoverageToleranceQuantity) < 0 || Number(settings.CoverageToleranceAmount) < 0) {
    return "A tolerância não pode ser negativa.";
  }
  // O campo é um Input Number: chega o texto digitado ("" ou "1,5", conforme o navegador), não só número.
  const deadline = settings.NfeCancellationDeadlineHours as unknown;
  const text = typeof deadline === "string" ? deadline.trim() : deadline;
  if (text === "" || text === null || text === undefined) {
    return "O prazo de cancelamento deve ser de pelo menos 1 hora.";
  }
  const hours = Number(text);
  if (!Number.isInteger(hours)) {
    return "O prazo de cancelamento deve ser um número inteiro de horas.";
  }
  if (hours < 1) {
    return "O prazo de cancelamento deve ser de pelo menos 1 hora.";
  }
  return "";
}

export const BRANCH_DEADLINE_REFUSAL =
  "Informe o prazo de cancelamento da NF-e em horas inteiras, a partir de 1, ou deixe em branco.";

/**
 * Prazo de cancelamento da filial (GAC-1226 §10): vazio vale o da Integração SAP; preenchido, só inteiro a partir de 1.
 * Recebe o texto digitado (e não o valor do modelo): o tipo Int32 do campo rejeita "1,5" sem gravar, e o modelo
 * ficaria com o valor anterior. "" = válido.
 */
export function branchCancellationDeadlineRefusal(raw: unknown): string {
  const text = (typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : "").trim();
  if (text === "") {
    return "";
  }
  return /^\d+$/.test(text) && Number(text) >= 1 ? "" : BRANCH_DEADLINE_REFUSAL;
}

/**
 * Checagem do prazo da filial antes de gravar, a mesma no incluir e no alterar: lê o texto digitado no campo (o tipo Int32
 * recusa "1,5" sem gravar, e o modelo ficaria com o valor anterior). Campo fora da tela (STANDALONE): nada a checar.
 * `false` = recusado, já avisado por `warn`.
 */
export function checkBranchCancellationDeadline(
  byId: (id: string) => unknown, warn: (message: string) => void): boolean {
  const input = byId("branchNfeCancellationDeadlineHours") as { getValue?: () => string } | null;
  const refusal = branchCancellationDeadlineRefusal(input?.getValue?.());
  if (refusal) {
    warn(refusal);
    return false;
  }
  return true;
}

/**
 * Corpo do POST de gravação (SapIntegrationSettingsSave), montado do estado da tela. Datas são `yyyy-MM-dd` puras (nada de
 * toISOString, que é UTC) ou null quando vazias; tolerâncias e prazo são número (o OData recusa decimal como texto); a
 * cobertura de compra só vai ligada com a cobertura fiscal ligada (a tela já desliga a chave junto, a regra é do servidor).
 */
export function buildSapIntegrationSettingsBody(
  state: SapIntegrationSettings & { RuralProducerGroupKeys: string[] }): Record<string, unknown> {
  return {
    InvoiceSyncEnabled: state.InvoiceSyncEnabled === true,
    InvoiceSyncIntervalMinutes: Number(state.InvoiceSyncIntervalMinutes),
    RuralProducerGroupCodes: keysToGroupCodes(state.RuralProducerGroupKeys),
    FiscalCoverageEnabled: state.FiscalCoverageEnabled === true,
    FiscalCoverageStartDate: state.FiscalCoverageStartDate || null,
    PurchaseCoverageEnabled: state.FiscalCoverageEnabled === true && state.PurchaseCoverageEnabled === true,
    PurchaseCoverageStartDate: state.PurchaseCoverageStartDate || null,
    // Aqui null explícito limpa e a ausência mantém: vão sempre.
    FutureDeliveryMotherUsageCode: state.FutureDeliveryMotherUsageCode || null,
    FutureDeliveryRemittanceUsageCode: state.FutureDeliveryRemittanceUsageCode || null,
    AdvanceBillingEnabled: state.AdvanceBillingEnabled === true,
    FiscalAdjustmentsEnabled: state.FiscalAdjustmentsEnabled === true,
    CoverageRequireSameItem: state.CoverageRequireSameItem === true,
    CoverageToleranceQuantity: Number(state.CoverageToleranceQuantity),
    CoverageToleranceAmount: Number(state.CoverageToleranceAmount),
    NfeCancellationDeadlineHours: Number(state.NfeCancellationDeadlineHours),
    NfeCancellationWarningText: state.NfeCancellationWarningText ?? "",
  };
}
