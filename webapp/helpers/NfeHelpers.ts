import { isFiscalOnlyInvoice } from "siagrob1/helpers/FiscalAdjustmentHelpers";

/**
 * Regras de tela da NF-e STANDALONE, puras para poderem ser testadas sem view.
 * As listas são as mesmas que o servidor aceita (`PaymentMeansCodes`, `PaymentStartRule`).
 */
export type Option = { key: string; text: string };

export const PAYMENT_MEANS: Option[] = [
  { key: "01", text: "01 - Dinheiro" },
  { key: "03", text: "03 - Cartão de crédito" },
  { key: "04", text: "04 - Cartão de débito" },
  { key: "15", text: "15 - Boleto bancário" },
  { key: "16", text: "16 - Depósito bancário" },
  { key: "17", text: "17 - PIX" },
  { key: "18", text: "18 - Transferência bancária" },
  { key: "90", text: "90 - Sem pagamento" },
  { key: "99", text: "99 - Outros" },
];

export const PAYMENT_START_RULES: Option[] = [
  { key: "IssueDate", text: "Data de emissão" },
  { key: "NextMonth", text: "Fora o mês (1º dia do mês seguinte)" },
];

const START_RULE_CODES: Record<string, number> = { IssueDate: 1, NextMonth: 2 };

/**
 * URL da função de prévia. O enum vai pelo número (o parâmetro é Edm.Int32) e o total com ponto
 * decimal; os dias vão entre aspas e codificados (a vírgula faz parte do valor).
 */
export function paymentPreviewUrl(
  days: string, startRule: string, paymentMeans: string, total: number, issueDate: string
): string {
  const safeTotal = Number.isFinite(total) ? total : 0;
  return "/odata/PaymentConditionsPreview(" +
    `Days='${encodeURIComponent(days ?? "")}',` +
    `StartRule=${START_RULE_CODES[startRule] ?? 1},` +
    `PaymentMeans='${encodeURIComponent(paymentMeans ?? "")}',` +
    `Total=${safeTotal},` +
    `IssueDate=${issueDate})`;
}

const DAY = 24 * 60 * 60 * 1000;

/** Dias inteiros até a validade (negativo = vencido), contados por data, sem hora; sem validade devolve undefined. */
export function certificateDaysToExpire(validUntil: string, today: Date): number {
  if (!validUntil) {
    return undefined;
  }

  const end = new Date(validUntil);
  const endDay = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());

  return Math.round((endDay - todayDay) / DAY);
}

/** ObjectStatus do certificado: alerta abaixo de 30 dias (spec §7.2). */
export function certificateState(days: number): "None" | "Error" | "Warning" | "Success" {
  if (days === undefined) {
    return "None";
  }

  if (days < 0) {
    return "Error";
  }

  return days < 30 ? "Warning" : "Success";
}

/** O parâmetro `Environment` da action é Edm.Int32: Production = 1, Homologation = 2. */
export function environmentCode(name: string): number {
  return name === "Production" ? 1 : 2;
}

/** Conteúdo do arquivo em base64, sem o prefixo `data:...;base64,` (mesmo padrão do anexo do contrato). */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.includes(",") ? result.split(",")[1] : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export type NfeOutcome = {
  NfeStatus: string;
  InvoiceStatus?: string;
  StatusCode?: string;
  Reason?: string;
  AccessKey?: string;
  ConfirmationError?: string;
  CancellationError?: string;
  ImportedCorrections?: number;
};

/** Mensagem do desfecho de emitir/consultar/concluir (o servidor devolve 200 com o desfecho). */
function baseNfeOutcomeMessage(outcome: NfeOutcome): { type: "success" | "warning" | "error"; text: string } {
  const codeAndReason = [outcome.StatusCode, outcome.Reason].filter(Boolean).join(" - ");

  switch (outcome.NfeStatus) {
    case "Authorized":
      // Consulta de autorizada com outro retorno (nem 100 nem 150): mostra o cStat e o motivo (spec §7.4).
      if (outcome.StatusCode && outcome.StatusCode !== "100" && outcome.StatusCode !== "150") {
        return { type: "warning", text: `Situação na SEFAZ: ${codeAndReason}` };
      }
      return outcome.ConfirmationError
        ? {
          type: "warning",
          text: `NF-e autorizada, mas a confirmação do documento falhou: ${outcome.ConfirmationError} ` +
            "Corrija e use Concluir confirmação.",
        }
        : {
          type: "success",
          text: outcome.InvoiceStatus === "Confirmed" ? "NF-e autorizada e documento confirmado." : "NF-e autorizada.",
        };
    case "Rejected":
      return { type: "error", text: `NF-e rejeitada: ${codeAndReason}` };
    case "Denied":
      return { type: "error", text: `NF-e denegada: ${codeAndReason}` };
    case "Cancelled":
      return outcome.CancellationError
        ? {
          type: "warning",
          text: `NF-e cancelada na SEFAZ, mas o cancelamento do documento falhou: ${outcome.CancellationError} ` +
            "Corrija e use Concluir cancelamento.",
        }
        : { type: "success", text: "NF-e cancelada e documento cancelado." };
    case "Voided":
      return outcome.StatusCode === "102"
        ? { type: "success", text: "Numeração da NF-e inutilizada." }
        : {
          type: "warning",
          text: `Numeração já inutilizada na SEFAZ (${codeAndReason}): o comprovante não está disponível.`,
        };
    default:
      return { type: "warning", text: outcome.Reason ?? "NF-e em processamento." };
  }
}

export function nfeOutcomeMessage(outcome: NfeOutcome): { type: "success" | "warning" | "error"; text: string } {
  const message = baseNfeOutcomeMessage(outcome);
  return outcome.ImportedCorrections > 0
    ? { ...message, text: `${message.text} ${outcome.ImportedCorrections} carta(s) de correção importada(s) da SEFAZ.` }
    : message;
}

/** NF-e já emitida (em processamento, autorizada, rejeitada, denegada ou cancelada). Nulo/None = nunca emitida. */
export function isEmittedNfeStatus(nfeStatus?: string): boolean {
  return !!nfeStatus && nfeStatus !== "None";
}

/**
 * "Informar Nota Fiscal" manual não vale quando a NF-e já foi emitida, no documento Normal do tipo NF-e de filial
 * que emite pelo Siagro, nem na devolução própria (criada pelo Devolver, sai com NF-e do Siagro). O documento Normal
 * do tipo Outro (papel/talão) e as demais devoluções seguem manuais.
 */
export function isManualTaxDocumentBlocked(
  nfeStatus: string, taxLocked: boolean, invoiceType: string, isNfeReturn = false, taxDocumentKind = "Nfe"
): boolean {
  return isEmittedNfeStatus(nfeStatus) || isNfeReturn === true
    || (taxLocked === true && invoiceType === "Normal" && taxDocumentKind === "Nfe");
}

/** Campos do cabeçalho (entrada ou saída) que nomeiam o DANFE. */
export type DanfeDocument = { ChaveNFe: string; TaxDocumentNumber: string; TaxDocumentSeries: string };

/**
 * Título e nome do arquivo do DANFE no visualizador. O número vem com zeros à esquerda ("000000009") e o
 * título mostra "nº 9"; o arquivo segue o padrão do XML (`<chave>-procNFe.xml`) para os dois andarem juntos.
 */
export function danfeViewerOptions(doc: DanfeDocument): { title: string; fileName: string } {
  const number = (doc.TaxDocumentNumber ?? "").trim();
  const series = (doc.TaxDocumentSeries ?? "").trim();
  const key = (doc.ChaveNFe ?? "").trim();

  let title = "DANFE";
  if (number) {
    title += ` – NF-e nº ${number.replace(/^0+(?=\d)/, "")}`;
    if (series) {
      title += ` série ${series}`;
    }
  }

  return { title, fileName: key ? `${key}-danfe.pdf` : "danfe.pdf" };
}

export const NFE_CANCEL_MIN = 15;
export const NFE_CANCEL_MAX = 255;

/** Justificativa do cancelamento (xJust): 15 a 255 caracteres depois do trim, como o servidor conta. */
export function isValidNfeCancelJustification(text: string): boolean {
  const length = (text ?? "").trim().length;
  return length >= NFE_CANCEL_MIN && length <= NFE_CANCEL_MAX;
}

/** "Cancelar" vai pela SEFAZ (com justificativa): NF-e autorizada de documento ainda ativo. */
export function canCancelNfe(nfeStatus?: string, invoiceStatus?: string): boolean {
  return nfeStatus === "Authorized" && invoiceStatus !== "Cancelled";
}

/** NF-e cancelada na SEFAZ e documento ainda ativo: falta a fase local. */
export function needsNfeCancellationCompletion(nfeStatus?: string, invoiceStatus?: string): boolean {
  return nfeStatus === "Cancelled" && invoiceStatus !== "Cancelled";
}

/**
 * "Inutilizar numeração": a NF-e rejeitada de um documento já cancelado nunca foi autorizada e o número
 * fica sem uso. Entrada de terceiro (issuerType "ThirdParty") não tem número do Siagro; a saída não informa issuerType.
 */
export function canVoidNfeNumber(nfeStatus?: string, invoiceStatus?: string, issuerType?: string): boolean {
  return invoiceStatus === "Cancelled" && nfeStatus === "Rejected" && (issuerType === undefined || issuerType === "Own");
}

/** Estorno de confirmação: recusado com NF-e em processamento, autorizada ou cancelada. */
export function isReversibleNfeStatus(nfeStatus?: string): boolean {
  return nfeStatus !== "Processing" && nfeStatus !== "Authorized" && nfeStatus !== "Cancelled";
}

export const NFE_CORRECTION_MIN = 15;
export const NFE_CORRECTION_MAX = 1000;

const TYPOGRAPHIC: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201C": "\"", "\u201D": "\"", "\u2013": "-", "\u2014": "-", "\u2026": "...",
};

// Espelha char.IsWhiteSpace do .NET do servidor (o /\s do JS difere: aceita U+FEFF e ignora U+0085).
// eslint-disable-next-line no-control-regex
const NET_WHITESPACE = /[\u0009-\u000D\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/;

/** xCorrecao como o servidor envia: aspas/travessão/reticências em ASCII, todo espaço em branco vira um espaço. */
export function normalizeNfeCorrectionText(text: string): string {
  return Array.from(text ?? "")
    .map((c) => TYPOGRAPHIC[c] ?? (NET_WHITESPACE.test(c) ? " " : c))
    .join("")
    .replace(/ {2,}/g, " ")
    .replace(/^ +| +$/g, "");
}

/** Caracteres que a SEFAZ recusa (fora de U+0020–U+00FF), um de cada, na ordem em que aparecem. */
export function invalidNfeCorrectionChars(text: string): string[] {
  return [...new Set(Array.from(normalizeNfeCorrectionText(text)).filter((c) => c < " " || c > "\u00FF"))];
}

/** Texto da CC-e: 15 a 1000 caracteres depois da normalização e nada fora do Latin-1 — a mesma conta do servidor. */
export function isValidNfeCorrectionText(text: string): boolean {
  const length = normalizeNfeCorrectionText(text).length;
  return length >= NFE_CORRECTION_MIN && length <= NFE_CORRECTION_MAX && invalidNfeCorrectionChars(text).length === 0;
}

/** "Carta de Correção": NF-e autorizada, documento ativo e, na entrada, emissão própria. */
export function canSendNfeCorrection(nfeStatus?: string, invoiceStatus?: string, issuerType?: string): boolean {
  return nfeStatus === "Authorized" && invoiceStatus !== "Cancelled" && (issuerType === undefined || issuerType === "Own");
}

export type FailedNfeCorrection = { key: string; text: string };

/**
 * Texto com que o diálogo da CC-e reabre: o que o usuário digitou e a SEFAZ/servidor recusou (do MESMO documento)
 * vence a última carta registrada, para não perder o texto nem reenviar uma carta antiga.
 */
export function pickNfeCorrectionPrefill(
  failed: FailedNfeCorrection, key: string, previous: string
): string {
  return failed && failed.key === key ? failed.text : previous;
}

/** Título e arquivo do PDF da CC-e no visualizador (mesmo padrão do DANFE). */
export function correctionViewerOptions(doc: DanfeDocument, sequence: number): { title: string; fileName: string } {
  const danfe = danfeViewerOptions(doc);
  const key = (doc.ChaveNFe ?? "").trim();
  return {
    title: danfe.title.replace(/^DANFE/, `Carta de Correção nº ${sequence}`),
    fileName: key ? `${key}-cce-${sequence}.pdf` : `cce-${sequence}.pdf`,
  };
}

/** Campos do documento de saída que decidem se "Transmitir NF-e" é oferecido. */
export type NfeFlowDocument = {
  InvoiceStatus?: string; NfeStatus?: string; SapDraftEntry?: number; SapDocEntry?: number; NfeStatusReason?: string;
  IsNfeReturn?: boolean; TaxDocumentIssuedByThirdParty?: boolean;
};

/**
 * `sapMode` é tri-state: `true` SAPB1, `false` STANDALONE, `undefined` ainda desconhecido (nada é oferecido).
 * STANDALONE: documento Confirmado cuja NF-e nunca saiu ou foi rejeitada. SAPB1: Confirmado, com esboço criado no
 * SAP e ainda sem a nota (a transmissão transforma o esboço em nota; depois disso o SAP é quem manda).
 */
export function canTransmitNfe(doc: NfeFlowDocument, sapMode?: boolean): boolean {
  // Modo ainda desconhecido (a resposta do servidor não chegou): não oferece, para não aplicar a regra errada.
  if (doc?.InvoiceStatus !== "Confirmed" || typeof sapMode !== "boolean") {
    return false;
  }
  if (sapMode) {
    return doc.SapDraftEntry != null && doc.SapDocEntry == null;
  }
  return doc.NfeStatus === "None" || doc.NfeStatus === "Rejected";
}

/** Texto da situação "Processing": no SAPB1 quem transmite é o add-on do SAP. */
export function nfeProcessingText(sapMode: boolean): string {
  return sapMode ? "Aguardando autorização do SAP" : "Em processamento";
}

/** Documento cujo esboço foi criado no SAP pelo Siagro: número/série/chave vêm do SAP, não se informa à mão. */
export function isIssuedBySiagroInSap(sapDraftEntry?: number): boolean {
  return sapDraftEntry != null;
}

/** Documento do vínculo antigo com a NF do SAP (nota vinculada sem esboço criado pelo Siagro). */
export function isLinkedToSapInvoice(sapDocEntry?: number, sapDraftEntry?: number): boolean {
  return sapDocEntry != null && sapDraftEntry == null;
}

/**
 * Ações de SEFAZ do STANDALONE (cancelar NF-e, CC-e, DANFE, XML, concluir confirmação/cancelamento, inutilizar):
 * em SAPB1 o Siagro nunca transmite à SEFAZ — quem transmite é o add-on do SAP. Tri-state como `canTransmitNfe`:
 * só o STANDALONE conhecido (`false`) as oferece; modo desconhecido não oferece.
 */
export function sefazActionsAvailable(sapMode?: boolean): boolean {
  return sapMode === false;
}

/**
 * "Cancelar" pela SEFAZ (com justificativa): NF-e autorizada no STANDALONE, de documento que não foi emitido pelo
 * SAP. Fora disso vai pelo cancelamento comum, que o servidor recusa com mensagem própria quando não cabe.
 */
export function cancelsThroughSefaz(doc: NfeFlowDocument, sapMode?: boolean): boolean {
  return sefazActionsAvailable(sapMode) && doc?.SapDraftEntry == null
    && canCancelNfe(doc?.NfeStatus, doc?.InvoiceStatus);
}

/**
 * DANFE e XML visíveis. SAPB1: só a NF-e autorizada que já virou nota no SAP (o add-on do SAP guarda os arquivos e o
 * servidor só os entrega para a autorizada), nunca a nota emitida pelo cliente na devolução (não há NF-e nossa no
 * add-on). STANDALONE: autorizada ou cancelada, como sempre. Modo desconhecido não oferece.
 */
export function fiscalFilesAvailable(doc: NfeFlowDocument, sapMode?: boolean): boolean {
  if (sapMode === true) {
    return doc?.NfeStatus === "Authorized" && doc?.SapDocEntry != null && doc?.TaxDocumentIssuedByThirdParty !== true;
  }
  return sapMode === false && (doc?.NfeStatus === "Authorized" || doc?.NfeStatus === "Cancelled");
}

// Textos de NfeStatusReason que o servidor grava enquanto o cancelamento pelo TaxPlus não terminou.
// Espelham o backend: mudar lá exige mudar aqui.
export const SAP_CANCEL_WAITING_SEFAZ = "Cancelamento da NF-e solicitado ao TaxPlus. Aguardando a SEFAZ.";
export const SAP_CANCEL_WAITING_SAP = "NF-e cancelada na SEFAZ. Aguardando o cancelamento da nota no SAP.";

/** Há um pedido de cancelamento aberto no TaxPlus: o Cancelar só o continua, sem pedir justificativa de novo. */
export function sapCancellationInProgress(nfeStatusReason?: string): boolean {
  return nfeStatusReason === SAP_CANCEL_WAITING_SEFAZ || nfeStatusReason === SAP_CANCEL_WAITING_SAP;
}

/**
 * "Cancelar" pelo TaxPlus em SAPB1: documento emitido pelo Siagro no SAP (esboço e nota), com NF-e autorizada ou com
 * o cancelamento já em andamento, e ainda ativo.
 */
export function cancelsThroughSap(doc: NfeFlowDocument, sapMode?: boolean): boolean {
  return sapMode === true && doc?.SapDraftEntry != null && doc?.SapDocEntry != null
    && doc?.InvoiceStatus !== "Cancelled"
    && (doc?.NfeStatus === "Authorized" || sapCancellationInProgress(doc?.NfeStatusReason));
}

/**
 * Caminho do "Cancelar" do documento de saída:
 * - `SefazWithJustification`: NF-e autorizada no STANDALONE (`cancelsThroughSefaz`);
 * - `SapWithJustification`: SAPB1, nota emitida pelo Siagro no SAP com NF-e autorizada — venda ou devolução de NF-e
 *   própria (`cancelsThroughSap`), pedido novo ao TaxPlus;
 * - `SapWithoutJustification`: SAPB1, cancelamento já em andamento (o servidor só o continua) ou devolução com a nota do
 *   cliente informada (o servidor recusa com a mensagem dele: cancela-se a nota de crédito no SAP);
 * - `Plain`: o cancelamento comum (inclusive a devolução com nota pendente, que reabre a recusa) e o modo desconhecido.
 */
export type SalesInvoiceCancelRoute = "SefazWithJustification" | "SapWithJustification" | "SapWithoutJustification" | "Plain";

export function salesInvoiceCancelRoute(doc: NfeFlowDocument, sapMode?: boolean): SalesInvoiceCancelRoute {
  if (cancelsThroughSefaz(doc, sapMode)) {
    return "SefazWithJustification";
  }
  if (cancelsThroughSap(doc, sapMode)) {
    return sapCancellationInProgress(doc?.NfeStatusReason) ? "SapWithoutJustification" : "SapWithJustification";
  }
  if (sapMode === true && salesReturnTaxDocumentState(doc) === "Informed") {
    return "SapWithoutJustification";
  }
  return "Plain";
}

/**
 * Botão "Cancelar" habilitado: documento Pendente/Confirmado e NF-e fora de processamento/cancelada. Em SAPB1 o
 * cancelamento em andamento no TaxPlus mantém o botão ligado para o usuário continuá-lo.
 */
export function isCancelEnabled(
  invoiceStatus?: string, nfeStatus?: string, nfeStatusReason?: string, sapMode?: boolean
): boolean {
  if (invoiceStatus !== "Pending" && invoiceStatus !== "Confirmed") {
    return false;
  }
  return (nfeStatus !== "Processing" && nfeStatus !== "Cancelled")
    || (sapMode === true && sapCancellationInProgress(nfeStatusReason));
}

/**
 * "Transmitir NF-e" visível: filial que emite pelo Siagro, documento Normal do tipo NF-e que não é devolução própria.
 * Em SAPB1 exige também o esboço criado no SAP (documento avulso, faturado antes de a filial ser ligada ou com NF
 * informada à mão não tem o que transmitir). STANDALONE e modo desconhecido seguem a regra de sempre.
 */
export function isTransmitNfeVisible(
  doc: { InvoiceType?: string; IsNfeReturn?: boolean; TaxDocumentKind?: string; SapDraftEntry?: number },
  nfeFlow?: boolean, sapMode?: boolean
): boolean {
  // Complemento e devolução fiscal (GAC-1226) são NF-e do Siagro como a venda: a devolução fiscal é `IsNfeReturn`, mas
  // quem a transmite é este botão (o da devolução do cliente não vale para ela).
  const transmitsHere = isFiscalOnlyInvoice(doc?.InvoiceType)
    || (doc?.InvoiceType === "Normal" && doc?.IsNfeReturn !== true);
  return nfeFlow === true && transmitsHere
    && doc?.TaxDocumentKind === "Nfe" && (sapMode !== true || doc?.SapDraftEntry != null);
}

/**
 * Desfecho do "Atualizar situação" (SAPB1): a nota ainda não transmitida ou aguardando o SAP tem texto próprio — a
 * mensagem genérica diria "NF-e em processamento." para o documento nunca transmitido. Os demais desfechos são os
 * da transmissão.
 */
export function sapStatusRefreshMessage(outcome: NfeOutcome): { type: "success" | "warning" | "error"; text: string } {
  switch (outcome?.NfeStatus) {
    case "None":
      return { type: "success", text: "Situação atualizada: a nota ainda não foi transmitida." };
    case "Processing":
      return { type: "success", text: "Situação atualizada: aguardando autorização do SAP." };
    default:
      return nfeOutcomeMessage(outcome);
  }
}

/* ------------------------------------------------------------------ */
/* Nota da devolução de venda (GAC-1226, spec 2026-11-30 §6.4)          */
/* ------------------------------------------------------------------ */

/** Estado da nota da devolução. Espelha `SalesReturnTaxDocumentState` do servidor: mudar lá exige mudar aqui. */
export type SalesReturnTaxDocumentState = "NotTracked" | "Pending" | "Processing" | "Rejected" | "Issued" | "Informed";

/** Campos do documento de saída que decidem a nota da devolução e os botões dela. */
export type SalesReturnTaxDocumentFields = {
  IsNfeReturn?: boolean; InvoiceStatus?: string; NfeStatus?: string; TaxDocumentIssuedByThirdParty?: boolean;
  SapDraftEntry?: number; SapDocEntry?: number; NfeConfirmationError?: string;
  /** Opcional: a devolução fiscal (GAC-1226) é `IsNfeReturn`, mas a nota dela sai do SAP, não do cliente. */
  InvoiceType?: string;
};

/**
 * Espelho de `SalesReturnTaxDocument.StateOf` (backend): o estado não é coluna, é derivado. NotTracked = não é
 * devolução marcada para nota (IsNfeReturn) ou está cancelada.
 */
export function salesReturnTaxDocumentState(doc: SalesReturnTaxDocumentFields): SalesReturnTaxDocumentState {
  if (doc?.IsNfeReturn !== true || doc.InvoiceStatus === "Cancelled") {
    return "NotTracked";
  }
  if (doc.TaxDocumentIssuedByThirdParty === true) {
    return "Informed";
  }
  switch (doc.NfeStatus) {
    case "Authorized":
      return "Issued";
    case "Processing":
      return "Processing";
    case "Rejected":
    case "Denied":
      return "Rejected";
    default:
      return "Pending";
  }
}

/** Nota pendente (acionável): devolução Confirmada, com a nota Pendente ou Rejeitada — `IsPending` do servidor. */
export function isSalesReturnTaxDocumentPending(doc: SalesReturnTaxDocumentFields): boolean {
  const state = salesReturnTaxDocumentState(doc);
  return doc?.InvoiceStatus === "Confirmed" && (state === "Pending" || state === "Rejected");
}

/** Texto da situação da nota. "Autorizada" é o mesmo texto de `formatter.formatNfeStatus`. */
export function salesReturnTaxDocumentText(state: SalesReturnTaxDocumentState, sapMode?: boolean): string {
  switch (state) {
    case "Pending":
      return "Nota pendente";
    case "Rejected":
      return "Nota pendente (NF-e rejeitada)";
    case "Processing":
      return nfeProcessingText(sapMode === true);
    case "Issued":
      return "Autorizada";
    case "Informed":
      return "Nota do cliente informada";
    default:
      return "";
  }
}

/** Cor (ObjectStatus) da situação da nota. */
export function salesReturnTaxDocumentStatusState(state: SalesReturnTaxDocumentState): "None" | "Warning" | "Success" | "Error" {
  switch (state) {
    case "Pending":
    case "Processing":
      return "Warning";
    case "Rejected":
      return "Error";
    case "Issued":
    case "Informed":
      return "Success";
    default:
      return "None";
  }
}

/**
 * "Confirmar" visível: todo documento, inclusive a devolução própria (que agora confirma primeiro e recebe a nota
 * depois). Só o complemento de ICMS não confirma à mão: quem o confirma é a autorização da NF-e.
 */
export function isConfirmButtonVisible(invoiceType: string): boolean {
  // Complemento e devolução fiscal nascem confirmados (a emissão cria e confirma): não há o que confirmar à mão.
  return invoiceType !== "IcmsComplement" && !isFiscalOnlyInvoice(invoiceType);
}

/**
 * "Transmitir NF-e" da devolução Confirmada com nota pendente. Com nota do cliente informada não se transmite.
 * STANDALONE: a regra de `canTransmitNfe` (NF-e nunca emitida ou rejeitada; a tela pede a série). SAPB1 (sem escolha de
 * série: ela vem do esboço): nota própria ainda não transmitida — sem nota de crédito e sem NF-e, COM OU SEM esboço: o
 * servidor recria o esboço baseado de hoje quando ele sumiu (rodada residual R1) e recusa com texto claro quando não
 * cabe. A NF-e rejeitada em SAPB1 já tem a nota de crédito no SAP: quem a retransmite é o add-on, não o Siagro.
 */
export function canTransmitSalesReturnNfe(doc: SalesReturnTaxDocumentFields, sapMode?: boolean): boolean {
  // A devolução fiscal transmite pelo "Transmitir NF-e" geral (isTransmitNfeVisible): um botão só.
  if (isFiscalOnlyInvoice(doc?.InvoiceType) || !isSalesReturnTaxDocumentPending(doc)) {
    return false;
  }
  if (sapMode === true) {
    return salesReturnTaxDocumentState(doc) === "Pending" && doc.SapDocEntry == null;
  }
  return canTransmitNfe(doc, sapMode);
}

/**
 * "Informar Nota Fiscal" da devolução (nota emitida pelo cliente), nos dois modos: devolução Confirmada com nota
 * pendente. NF-e própria denegada, cancelada ou inutilizada não aceita (o servidor manda registrar outra devolução).
 * SAPB1: a NF-e própria rejeitada também não — a nota de crédito nossa existe no SAP e o servidor recusa; a nota do
 * cliente lançada e não concluída (nota de crédito sem NF-e) aceita, para informar de novo.
 */
export function canInformSalesReturnTaxDocument(doc: SalesReturnTaxDocumentFields, sapMode?: boolean): boolean {
  // Devolução fiscal: a nota é a do SAP, nunca a do cliente.
  if (typeof sapMode !== "boolean" || isFiscalOnlyInvoice(doc?.InvoiceType) || !isSalesReturnTaxDocumentPending(doc)) {
    return false;
  }
  if (sapMode && salesReturnTaxDocumentState(doc) === "Rejected") {
    return false;
  }
  return doc.NfeStatus !== "Denied" && doc.NfeStatus !== "Cancelled" && doc.NfeStatus !== "Voided";
}

/** "Remover nota informada": só no STANDALONE (em SAPB1 cancela-se a nota de crédito no SAP). */
export function canRemoveSalesReturnTaxDocument(doc: SalesReturnTaxDocumentFields, sapMode?: boolean): boolean {
  return sapMode === false && !isFiscalOnlyInvoice(doc?.InvoiceType) && salesReturnTaxDocumentState(doc) === "Informed";
}

/**
 * "Concluir confirmação" (ação de SEFAZ do STANDALONE): o documento Pendente com NF-e autorizada, como sempre, e a
 * devolução já Confirmada cuja contabilização falhou na autorização (`NfeConfirmationError` preenchido).
 */
export function canCompleteNfeConfirmation(doc: SalesReturnTaxDocumentFields, sapMode?: boolean): boolean {
  if (!sefazActionsAvailable(sapMode) || doc?.NfeStatus !== "Authorized") {
    return false;
  }
  return doc.InvoiceStatus === "Pending"
    || (doc.InvoiceStatus === "Confirmed" && doc.IsNfeReturn === true && !!doc.NfeConfirmationError);
}

export const NFE_ACCESS_KEY_LENGTH = 44;

/** Só os dígitos do texto (a chave colada da consulta da SEFAZ vem com espaços e pontos). */
export function onlyDigits(text: string): string {
  return (text ?? "").replace(/\D/g, "");
}

/**
 * Valor do campo da chave depois de digitar/colar: só os dígitos, no máximo 44. O campo aceita mais caracteres que
 * isso (maxLength 60) para a chave colada com espaços e pontos não ser cortada antes de os separadores saírem.
 */
export function normalizeAccessKeyInput(text: string): string {
  return onlyDigits(text).slice(0, NFE_ACCESS_KEY_LENGTH);
}

/** Contador do campo da chave de acesso: "dígitos/44". */
export function accessKeyCounterText(accessKey: string): string {
  return `${onlyDigits(accessKey).length}/${NFE_ACCESS_KEY_LENGTH}`;
}

/** Número (posições 26–34) e série (23–25) da chave completa, sem zeros à esquerda; chave incompleta = null. */
export function numberAndSeriesFromAccessKey(accessKey: string): { number: string; series: string } {
  const key = onlyDigits(accessKey);
  if (key.length !== NFE_ACCESS_KEY_LENGTH) {
    return null;
  }
  return { number: String(Number(key.slice(25, 34))), series: String(Number(key.slice(22, 25))) };
}

export type ReturnTaxDocumentForm = { Number?: string; Series?: string; AccessKey?: string; IssueDate?: string };

/** Confirmar do diálogo da nota do cliente: os quatro campos preenchidos e a chave com 44 dígitos (só dígitos). */
export function isReturnTaxDocumentFormComplete(form: ReturnTaxDocumentForm): boolean {
  return !!form?.Number?.trim() && !!form.Series?.trim() && !!form.IssueDate
    && new RegExp(`^\\d{${NFE_ACCESS_KEY_LENGTH}}$`).test(form.AccessKey ?? "");
}

/**
 * $filter estático do value help da natureza no Complemento Fiscal do contrato de venda: STANDALONE só as de Saída;
 * SAPB1 sem filtro de direção (a natureza do SAP, OUSG, não tem direção e o servidor também não valida por ela).
 */
export function fiscalComplementUsageFilter(sapMode: boolean): string {
  return sapMode === true ? undefined : "Direction eq 'Outgoing'";
}

/* ------------------------------------------------------------------ */
/* Revisão final da devolução de venda (GAC-1226)                       */
/* ------------------------------------------------------------------ */

const NFE_STATUS_TEXT: Record<string, string> = {
  Processing: "Em processamento", Authorized: "Autorizada", Rejected: "Rejeitada", Denied: "Denegada",
  Cancelled: "Cancelada", Voided: "Inutilizada",
};

const NFE_STATUS_STATE: Record<string, "None" | "Warning" | "Success" | "Error"> = {
  Processing: "Warning", Authorized: "Success", Rejected: "Error", Denied: "Error", Cancelled: "Error", Voided: "None",
};

/** Texto da situação da NF-e (vazio sem NF-e). É o de `formatter.formatNfeStatus`. */
export function nfeStatusText(nfeStatus: string): string {
  return NFE_STATUS_TEXT[nfeStatus] ?? "";
}

/** Cor (ObjectStatus) da situação da NF-e. É a de `formatter.stateNfeStatus`. */
export function nfeStatusState(nfeStatus: string): "None" | "Warning" | "Success" | "Error" {
  return NFE_STATUS_STATE[nfeStatus] ?? "None";
}

/** NF-e própria que não volta mais (denegada, cancelada, inutilizada): a tela mostra a situação dela, não a nota. */
function isFinalOwnNfe(nfeStatus: string): boolean {
  return nfeStatus === "Denied" || nfeStatus === "Cancelled" || nfeStatus === "Voided";
}

/**
 * Rótulo da nota da devolução acompanhada nas telas (revisão final A-M6/N5). "Nota pendente" só na devolução
 * Confirmada — a ainda Pendente (antes da confirmação ou depois de um estorno) não tem rótulo de nota, salvo a NF-e
 * rejeitada, que aparece como tal. NF-e própria cancelada, inutilizada ou denegada: a situação real da NF-e. Vazio
 * fora da devolução acompanhada.
 */
export function salesReturnTaxDocumentLabel(doc: SalesReturnTaxDocumentFields, sapMode?: boolean): string {
  const state = salesReturnTaxDocumentState(doc);
  if (state === "NotTracked") {
    return "";
  }
  if (isFinalOwnNfe(doc.NfeStatus)) {
    return nfeStatusText(doc.NfeStatus);
  }
  if ((state === "Pending" || state === "Rejected") && doc.InvoiceStatus !== "Confirmed") {
    return nfeStatusText(doc.NfeStatus);
  }
  return salesReturnTaxDocumentText(state, sapMode);
}

/** Cor do rótulo acima, pela mesma regra. */
export function salesReturnTaxDocumentLabelState(doc: SalesReturnTaxDocumentFields): "None" | "Warning" | "Success" | "Error" {
  const state = salesReturnTaxDocumentState(doc);
  if (state === "NotTracked") {
    return "None";
  }
  if (isFinalOwnNfe(doc.NfeStatus)
    || ((state === "Pending" || state === "Rejected") && doc.InvoiceStatus !== "Confirmed")) {
    return nfeStatusState(doc.NfeStatus);
  }
  return salesReturnTaxDocumentStatusState(state);
}

/**
 * "Estornar" visível (teste no navegador N2): a devolução marcada para nota que pertence a uma recusa de carga não
 * estorna (o servidor recusa; a saída é Cancelar). A do "Devolver", sem carga, estorna como sempre.
 */
export function isSalesInvoiceReverseVisible(
  doc: { IsNfeReturn?: boolean; ShipmentLoadRefusalKey?: string; ShipmentLoadKey?: string; InvoiceType?: string }
): boolean {
  // Complemento e devolução fiscal não desfazem a confirmação (não há efeito físico a voltar): a saída é Cancelar.
  if (isFiscalOnlyInvoice(doc?.InvoiceType)) {
    return false;
  }
  return !(doc?.IsNfeReturn === true && (doc.ShipmentLoadRefusalKey != null || doc.ShipmentLoadKey != null));
}

/**
 * $filter da "Situação NF-e" da lista de documentos de saída (teste no navegador N3). Situações da NF-e: filtro estático
 * do enum (string crua — o UI5 não monta literal de enum). As duas da devolução acompanhada pelos campos reais: nota
 * pendente (= `IsPending` do servidor, sem a rejeitada/denegada de fora) e nota do cliente informada. Vazio = sem filtro.
 */
export function salesInvoiceNfeStatusFilter(key: string, siagroPrefix = ""): string {
  // `siagroPrefix` ("SalesInvoice/" na lista unificada): campos que só a nota do Siagro tem.
  const p = siagroPrefix;
  switch (key) {
    case "":
    case undefined:
    case null:
      return null;
    case "ReturnNotePending":
      return `(${p}IsNfeReturn eq true and InvoiceStatus eq 'Confirmed' and ${p}TaxDocumentIssuedByThirdParty eq false`
        + " and NfeStatus ne 'Authorized' and NfeStatus ne 'Processing')";
    case "ReturnNoteInformed":
      return `${p}TaxDocumentIssuedByThirdParty eq true`;
    default:
      return `NfeStatus eq '${String(key).replace(/'/g, "''")}'`;
  }
}

/** "Nota / Série" da grade de devoluções da carga (N5): vazio sem nota, só o número sem série. */
export function taxDocumentNumberSeriesText(number: string, series: string): string {
  if (!number) {
    return "";
  }
  return series ? `${number} / ${series}` : number;
}
