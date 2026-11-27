import JSONModel from "sap/ui/model/json/JSONModel";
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

  const rows = odataCollection<{ Code: TCode, Name: string }>(result.data);
  // `String(Code)` e não truthiness: o código pode ser 0 ou negativo (-1 = "À Vista").
  return { ok: true, options: rows.map(row => ({ Key: String(row.Code), Code: row.Code, Name: row.Name })) };
}

/** Condições de pagamento do SAP (Code Int32, possivelmente negativo). Só usar em SAPB1. */
export function loadPaymentConditionOptions(): Promise<SapOptionsResult<number>> {
  return loadOptions<number>(`${ServerRoutes.paymentConditionOptions}()`);
}

/** Sequências de NF do SAP. Só SAPB1: em STANDALONE o servidor responde 400. */
export function loadSapNfSequences(): Promise<SapOptionsResult<string>> {
  return loadOptions<string>(`${ServerRoutes.sapNfSequences}()`);
}

/** Depósitos do SAP da filial (Branch.Code = id da filial no SAP). Só SAPB1. */
export function loadSapWarehouses(branchCode: string): Promise<SapOptionsResult<string>> {
  return loadOptions<string>(`${ServerRoutes.sapWarehouses}(BranchCode='${encodeURIComponent(branchCode)}')`);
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

/**
 * Carrega sequência de NF e depósitos do SAP nos JSONModels dos Selects da filial. Cada Select tem
 * um item vazio no começo (limpar a escolha). `branchCode` vazio deixa os depósitos vazios: eles
 * dependem da filial. Devolve a mensagem de erro do servidor, ou null se deu certo.
 */
export async function fillBranchSapModels(
  sequences: JSONModel, warehouses: JSONModel, branchCode: string): Promise<string> {
  let error: string = null;

  if (sequences) {
    const result = await loadSapNfSequences();
    if (result.ok) {
      sequences.setData([EMPTY_OPTION, ...result.options]);
    } else {
      error = result.message;
    }
  }

  if (branchCode) {
    const result = await loadSapWarehouses(branchCode);
    if (result.ok) {
      warehouses.setData([EMPTY_OPTION, ...result.options]);
    } else {
      warehouses.setData([]);
      error ??= result.message;
    }
  } else {
    warehouses.setData([]);
  }

  return error;
}
