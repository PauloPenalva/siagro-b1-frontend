import ServerRoutes from "siagrob1/model/ServerRoutes";
import { odataCollection, sendJson } from "siagrob1/helpers/FetchHelpers";

/** Opção de Select vinda do SAP: `Key` é sempre texto (chave de Select); o código original fica em `Code`. */
export type SapOption<TCode = string> = { Key: string, Code: TCode, Name: string };

// Não é união discriminada: o tsconfig roda sem strictNullChecks e o narrowing por `ok` não funciona.
export type SapOptionsResult<TCode = string> = { ok: boolean, options?: SapOption<TCode>[], message?: string };

async function loadOptions<TCode extends string | number>(url: string): Promise<SapOptionsResult<TCode>> {
  const result = await sendJson("GET", url);
  if (!result.ok) {
    return { ok: false, message: result.message };
  }

  return { ok: true, options: toSapOptions(odataCollection<{ Code: TCode, Name: string }>(result.data)) };
}

/** `String(Code)` e não truthiness: o código pode ser 0 ou negativo (-1 = "À Vista"). */
export function toSapOptions<TCode extends string | number>(rows: { Code: TCode, Name: string }[]): SapOption<TCode>[] {
  return rows.map(row => ({ Key: String(row.Code), Code: row.Code, Name: row.Name }));
}

/**
 * Garante que o valor já gravado apareça no Select mesmo fora da lista do SAP (código inativo ou
 * removido): sem isso o Select renderiza vazio e salvar gravaria null em silêncio. `current`
 * vazio (null/undefined) não acrescenta nada; 0 e negativos contam como valor.
 */
export function withCurrentOption<TCode extends string | number>(
  options: SapOption<TCode>[], current: TCode, missingLabel = "não encontrada no SAP"): SapOption<TCode>[] {
  if (current === null || current === undefined || (current as unknown) === "") {
    return options;
  }
  const key = String(current);
  return options.some(option => option.Key === key)
    ? options
    : [...options, { Key: key, Code: current, Name: `${key} (${missingLabel})` }];
}

/**
 * Condições de pagamento do SAP. O servidor devolve `Code` como TEXTO (pode ser "0" ou negativo, "-1" = À Vista);
 * a conversão para o Int32 do complemento fiscal fica no salvar (`selectKeyToInt`). Só usar em SAPB1.
 */
export function loadPaymentConditionOptions(): Promise<SapOptionsResult<string>> {
  return loadOptions<string>(`${ServerRoutes.paymentConditionOptions}()`);
}

/** Literal de string do OData: a aspa simples dobra. */
export function escapeODataString(value: string): string {
  return value.replace(/'/g, "''");
}

/** `<rota>(BranchCode='<código>')` com o literal escapado e codificado para a URL. */
function branchFunctionUrl(route: string, branchCode: string): string {
  return `${route}(BranchCode='${encodeURIComponent(escapeODataString(branchCode ?? ""))}')`;
}

/** URL das sequências de NF da filial: as da filial (código numérico) mais as da empresa toda. */
export function sapNfSequencesOfBranchUrl(branchCode: string): string {
  return branchFunctionUrl(ServerRoutes.sapNfSequencesOfBranch, branchCode);
}

/** URL dos depósitos do SAP da filial (Branch.Code = id da filial no SAP). */
export function sapWarehousesUrl(branchCode: string): string {
  return branchFunctionUrl(ServerRoutes.sapWarehouses, branchCode);
}

/**
 * Sequências de NF da filial. O servidor só aceita gravar uma sequência desta lista. Só SAPB1: em STANDALONE o
 * servidor responde 400.
 */
export function loadSapNfSequencesOfBranch(branchCode: string): Promise<SapOptionsResult<string>> {
  return loadOptions<string>(sapNfSequencesOfBranchUrl(branchCode));
}

/** Depósitos do SAP da filial. Só SAPB1. */
export function loadSapWarehouses(branchCode: string): Promise<SapOptionsResult<string>> {
  return loadOptions<string>(sapWarehousesUrl(branchCode));
}

/** Chave de Select -> Int32 do EDM: vazio vira null, nunca string (o binder do OData recusa). */
export function selectKeyToInt(key: string): number {
  return key === null || key === undefined || key === "" ? null : Number(key);
}

/** Chave de Select -> texto opcional: vazio vira null. */
export function selectKeyToText(key: string): string {
  return key === null || key === undefined || key === "" ? null : key;
}

const EMPTY_OPTION = { Key: "", Code: null as string, Name: "" };

/** Texto do item dos Selects da filial: "código - nome" (ex.: "44 - NF-e Saída", "02 - Armazém X"). */
export function withCodeInName<TCode extends string | number>(options: SapOption<TCode>[]): SapOption<TCode>[] {
  return options.map(option => ({ ...option, Name: `${option.Key} - ${option.Name}` }));
}

const MISSING_IN_SAP = "não encontrado no SAP";

/**
 * Sequência/depósito já gravados na filial e que o SAP não lista mais continuam no Select como
 * "<código> (não encontrado no SAP)" — sem isso o Select renderiza vazio. Lista que falhou ou veio vazia (código
 * da filial em branco) fica como veio: não inventa item quando nem a consulta deu certo.
 */
export function withSavedBranchOptions(
  result: BranchSapOptions, savedSequence: number | string, savedWarehouse: string): BranchSapOptions {
  const sequence = savedSequence === null || savedSequence === undefined ? null : String(savedSequence);
  return {
    ...result,
    sequences: result.sequencesFailed || result.sequences.length === 0
      ? result.sequences : withCurrentOption(result.sequences, sequence, MISSING_IN_SAP),
    warehouses: result.warehousesFailed || result.warehouses.length === 0
      ? result.warehouses : withCurrentOption(result.warehouses, savedWarehouse, MISSING_IN_SAP),
  };
}

export type BranchSapOptions = {
  sequences: SapOption[],
  sequencesFailed: boolean,
  warehouses: SapOption[],
  warehousesFailed: boolean,
  error: string,
};

/**
 * Busca as sequências de NF e os depósitos da filial no SAP, as duas listas dependem do código da filial. Cada
 * lista já traz um item vazio no começo (limpar a escolha). `branchCode` vazio dá as duas listas vazias, sem
 * consulta. Não grava em modelo nenhum: quem chama decide se a resposta ainda vale (resposta tardia).
 */
export async function fetchBranchSapOptions(branchCode: string): Promise<BranchSapOptions> {
  const out: BranchSapOptions = { sequences: [], sequencesFailed: false, warehouses: [], warehousesFailed: false, error: null };
  if (!branchCode) {
    return out;
  }

  const [sequences, warehouses] = await Promise.all([
    loadSapNfSequencesOfBranch(branchCode), loadSapWarehouses(branchCode),
  ]);

  if (sequences.ok) {
    out.sequences = [EMPTY_OPTION, ...withCodeInName(sequences.options)];
  } else {
    out.sequencesFailed = true;
    out.error = sequences.message;
  }

  if (warehouses.ok) {
    out.warehouses = [EMPTY_OPTION, ...withCodeInName(warehouses.options)];
  } else {
    out.warehousesFailed = true;
    out.error ??= warehouses.message;
  }

  return out;
}
