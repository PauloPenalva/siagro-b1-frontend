import { DIFAL_SELECT } from "siagrob1/helpers/InvoiceTaxTotalsHelpers";

/**
 * Regras de tela da NF-e do Documento de Entrada (spec 2026-10-05), puras para poderem ser testadas sem view.
 * Quem decide de verdade é o servidor; isto só esconde o botão que voltaria recusado.
 */
export type PurchaseNfeState = {
	InvoiceStatus: string;
	InvoiceType: string;
	IssuerType: string;
	IsNfeReturn: boolean;
	NfeStatus: string;
	ChaveNFe?: string;
	TaxDocumentKind?: string;
	/** Preenchido = contra-nota (spec 2026-10-10): não é devolvida; a devolução parte da escrituração. */
	ProducerInvoiceKey?: string;
};

/** Modo NF-e: a filial emite pelo Siagro (regra ativa) e o documento é de emissão própria. */
export function isPurchaseNfeMode(taxLocked: boolean, issuerType: string): boolean {
	return taxLocked === true && issuerType === "Own";
}

/**
 * Filial que calcula tributos (regra ativa) e documento que o motor calcula: emissão própria ou terceiro Normal (spec
 * terceiro-chave D1) ou complemento de ICMS (dos dois emissores). A devolução do cliente (terceiro + Devolução) fica sem natureza. Diferente de `isPurchaseNfeMode`,
 * que é só a emissão própria (travas de número/série/chave, emissão).
 */
export function isPurchaseTaxMode(taxLocked: boolean, issuerType: string, invoiceType: string): boolean {
	return taxLocked === true && (issuerType === "Own" ||
		(issuerType === "ThirdParty" && (invoiceType === "Normal" || invoiceType === "IcmsComplement")));
}

/**
 * Chave da NF-e/CT-e do fornecedor obrigatória: terceiro Normal ou complemento (valor ou ICMS) do tipo NF-e ou CT-e na
 * filial que emite pelo Siagro (spec terceiro-chave D3; complementos, spec 2026-10-17 — espelha o SupplierNfeKeyGuard).
 */
export function requiresSupplierKey(
	doc: { IssuerType: string; InvoiceType: string; TaxDocumentKind: string }, taxLocked: boolean
): boolean {
	return taxLocked === true && doc.IssuerType === "ThirdParty" &&
		(doc.InvoiceType === "Normal" || isComplementType(doc.InvoiceType)) &&
		(doc.TaxDocumentKind === "Nfe" || doc.TaxDocumentKind === "Cte");
}

/**
 * Aviso de natureza faltando na entrada que calcula tributos: nomeia os produtos das linhas sem natureza (linha sem
 * produto aparece como "(sem produto)"; código repetido aparece uma vez).
 */
export function missingUsageMessage(itemCodes: string[]): string {
	const names = [...new Set(itemCodes.map((code) => (code ?? "").trim() || "(sem produto)"))];
	const subject = names.length === 1 ? "do item" : "dos itens";

	return `Informe a natureza de operação ${subject} ${names.join(", ")}: os tributos da entrada são calculados por ela.`;
}

/** "Autorizada na SEFAZ — protocolo X em dd/mm/aaaa hh:mm" (consulta do confirmar em Produção); vazio sem protocolo. */
export function supplierNfeAuthorizationText(protocol: string, checkedAt: string): string {
	if (!protocol) {
		return "";
	}

	const date = checkedAt ? new Date(checkedAt) : null;
	const when = date && !isNaN(date.getTime())
		? ` em ${date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`
		: "";

	return `Autorizada na SEFAZ — protocolo ${protocol}${when}`;
}

/**
 * Entrada própria Normal, complemento próprio de valor ou de ICMS (NF-e complementar, spec 2026-10-14) ou devolução de compra,
 * Pendente, sem NF-e ou com a anterior rejeitada.
 */
export function canIssuePurchaseNfe(doc: PurchaseNfeState, nfeMode: boolean): boolean {
	const issuable = doc.InvoiceType === "Normal" || isComplementType(doc.InvoiceType) ||
		(doc.InvoiceType === "Return" && doc.IsNfeReturn === true);
	return nfeMode === true && issuable && doc.InvoiceStatus === "Pending" &&
		(doc.NfeStatus === "None" || doc.NfeStatus === "Rejected" || !doc.NfeStatus);
}

/** "Devolver": entrada própria Normal, confirmada, com NF-e autorizada — e que não seja contra-nota (spec 2026-10-10 D9). */
export function canReturnPurchase(doc: PurchaseNfeState, nfeMode: boolean): boolean {
	return nfeMode === true && doc.InvoiceType === "Normal" && doc.IsNfeReturn !== true && !doc.ProducerInvoiceKey &&
		doc.InvoiceStatus === "Confirmed" && doc.NfeStatus === "Authorized";
}

/** "Devolver" da entrada de TERCEIRO (NF-e do fornecedor): filial que emite pelo Siagro, Normal, confirmada, com a chave. */
export function canReturnThirdPartyPurchase(doc: PurchaseNfeState, taxLocked: boolean): boolean {
	// Só NF-e: o servidor recusa devolver CT-e e "outro documento".
	return taxLocked === true && doc.IssuerType === "ThirdParty" && doc.InvoiceType === "Normal" && doc.TaxDocumentKind === "Nfe" &&
		doc.InvoiceStatus === "Confirmed" && /^\d{44}$/.test(doc.ChaveNFe ?? "");
}

/**
 * "Gerar contra-nota" (spec 2026-10-10 §5 e §9): escrituração NF-e do produtor (terceiro, Normal, confirmada, chave de 44)
 * na filial que emite pelo Siagro, sem contra-nota válida e com TODA linha numa natureza que "Permite contra-nota"
 * (`allUsagesAllow`, ver {@link allUsagesAllowCounterNote}). O servidor confere de novo; aqui é só para não oferecer o
 * botão em toda NF-e de terceiro confirmada.
 */
export function canCreateCounterNote(
	doc: PurchaseNfeState, taxLocked: boolean, hasValidCounterNote: boolean, allUsagesAllow: boolean
): boolean {
	return canReturnThirdPartyPurchase(doc, taxLocked) && doc.TaxDocumentKind === "Nfe" && hasValidCounterNote !== true &&
		allUsagesAllow === true;
}

/**
 * Toda linha tem natureza e toda natureza dessas linhas tem "Permite contra-nota" (spec §5). Sem linhas = não permite.
 * Código nulo/indefinido = linha sem natureza. `usages` é o que voltou da leitura de `/Usages`: natureza que não voltou
 * conta como não permitida.
 */
export function allUsagesAllowCounterNote(
	lineUsageCodes: number[], usages: { Code: number; AllowsCounterNote: boolean }[]
): boolean {
	return lineUsageCodes.length > 0 && lineUsageCodes.every((code) =>
		code != null && usages.some((usage) => usage.Code === code && usage.AllowsCounterNote === true));
}

/** Contra-nota que ainda trava a escrituração: não cancelada e com a NF-e fora de cancelada, inutilizada ou denegada (§7). */
export function isValidCounterNote(note: { InvoiceStatus: string; NfeStatus: string }): boolean {
	return note.InvoiceStatus !== "Cancelled" && !["Cancelled", "Voided", "Denied"].includes(note.NfeStatus);
}

const NFE_STATUS_TEXT: Record<string, string> = {
	Processing: "em processamento", Authorized: "Autorizada", Rejected: "Rejeitada", Denied: "Denegada",
	Cancelled: "Cancelada", Voided: "Inutilizada",
};

/** "DE000123 — NF-e 10 Autorizada"; sem número, "DE000123 — NF-e não emitida". */
export function counterNoteText(note: { InvoiceNumber: string; TaxDocumentNumber: string; NfeStatus: string }): string {
	const number = note.TaxDocumentNumber ? String(Number(note.TaxDocumentNumber)) : "";
	const status = NFE_STATUS_TEXT[note.NfeStatus];

	return number && status ? `${note.InvoiceNumber} — NF-e ${number} ${status}` : `${note.InvoiceNumber} — NF-e não emitida`;
}

/** Linha do diálogo "Devolver" no que toca ao nItem da nota de origem. */
export type PurchaseReturnItemRow = {
	OriginItemKey: string;
	ItemCode: string;
	/** nItem já gravado na linha de origem; nulo na entrada de terceiro sem o número. */
	// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- strictNullChecks desligado; null é intencional
	ItemNumber: number | null;
	/** O que o usuário digitou quando falta o número. */
	// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- strictNullChecks desligado; null é intencional
	TypedItemNumber: number | null;
};

/**
 * `ItemNumbers` da action, paralelo a `keys`: 0 quando a linha de origem já tem o número (o servidor usa o dela), o
 * digitado quando falta (1 a 990, sem repetir no documento). Só a entrada de terceiro valida o digitado: na própria
 * (`thirdParty` falso) a coluna não existe, então vai um 0 por chave e o servidor dá a mensagem certa. Quem decide de
 * verdade é o servidor.
 */
export function buildPurchaseItemNumbers(
	rows: PurchaseReturnItemRow[], keys: string[], thirdParty: boolean
): { ok: true; itemNumbers: number[] } | { ok: false; message: string } {
	if (thirdParty !== true) {
		return { ok: true, itemNumbers: keys.map(() => 0) };
	}

	const present = (value: number) => value !== null && value !== undefined;
	const used = new Set(rows.filter((r) => present(r.ItemNumber)).map((r) => Number(r.ItemNumber)));
	const itemNumbers: number[] = [];

	for (const key of keys) {
		const row = rows.find((r) => r.OriginItemKey === key);

		if (!row || present(row.ItemNumber)) {
			itemNumbers.push(0);
			continue;
		}

		const typed = present(row.TypedItemNumber) ? Number(row.TypedItemNumber) : NaN;

		if (!Number.isInteger(typed) || typed < 1 || typed > 990) {
			return { ok: false, message: `Item ${row.ItemCode}: informe o número do item na NF-e do fornecedor.` };
		}

		if (used.has(typed)) {
			return { ok: false, message: `Item ${row.ItemCode}: o número ${typed} já é de outro item desta NF-e do fornecedor.` };
		}

		used.add(typed);
		itemNumbers.push(typed);
	}

	return { ok: true, itemNumbers };
}

/**
 * Na filial que emite NF-e pelo Siagro, a devolução de compra própria só nasce pelo "Devolver" (o servidor recusa
 * a manual). Enquanto o tipo ainda é escolhível (inclusão), uma Devolução marcada antes de virar Emissão Própria
 * volta para Normal. A devolução do cliente (De terceiro) e a filial sem NF-e seguem escolhendo o tipo.
 */
export function mustFallBackToNormal(invoiceType: string, isNfeReturn: boolean, nfeMode: boolean, typeEditable: boolean): boolean {
	return nfeMode === true && typeEditable === true && invoiceType === "Return" && isNfeReturn !== true;
}

/**
 * Complemento de valor de EMISSÃO PRÓPRIA no modo NF-e (spec 2026-10-14): cada linha nasce de um item de uma entrada
 * própria autorizada ("Incluir Item" abre a lista) e herda produto, unidade e natureza, travados na grade (o contrato
 * também, quando o original tem: D5).
 */
export function isOwnComplement(nfeMode: boolean, invoiceType: string): boolean {
	return nfeMode === true && isComplementType(invoiceType);
}

/** Tipos de complemento (NF-e finNFe=2): de valor ou de ICMS. */
export function isComplementType(invoiceType: string): boolean {
	return invoiceType === "ValueComplement" || invoiceType === "IcmsComplement";
}

/**
 * Literal de string do OData para um parâmetro de function: o apóstrofo do valor vai dobrado ('D''AGUA'), e o valor é
 * codificado para a URL (espaço, &, # e afins).
 */
function odataStringLiteral(value: string): string {
	return `'${encodeURIComponent((value ?? "").replace(/'/g, "''"))}'`;
}

/** URL da function de candidatos: os dois códigos como literais de string do OData. */
export function complementCandidatesPath(base: string, cardCode: string, branchCode: string): string {
	return `${base}(CardCode=${odataStringLiteral(cardCode)},BranchCode=${odataStringLiteral(branchCode)})`;
}

/**
 * $select das linhas no Detail/Edit. Explícito porque as colunas fiscais só aparecem no modo NF-e — informação
 * que ainda não chegou quando o UI5 monta o $select automático — e o diálogo fiscal lê a fotografia inteira.
 */
export const PURCHASE_ITEM_SELECT =
	"Key,ItemCode,ItemName,UnitOfMeasureCode,Quantity,UnitPrice,Total,AssessedShortage,Difference," +
	"SalesInvoiceItemKey,PurchaseContractKey,PurchaseInvoiceItemOriginKey,ComplementedItemKey,UsageCode,UsageName,Cfop,Ncm,GoodsOrigin," +
	"CstIcms,IcmsBase,IcmsRate,IcmsValue,IcmsBaseReduction,IcmsDeferral,IcmsOperationValue,IcmsDeferredValue," +
	"IcmsBenefitCode,CstPis,PisBase,PisRate,PisValue,CstCofins,CofinsBase,CofinsRate,CofinsValue,IbsCbsCst," +
	"IbsCbsClassCode,IbsCbsBase,CbsRate,CbsRateReduction,CbsValue,IbsStateRate,IbsMunicipalRate,IbsRateReduction," +
	"IbsStateValue,IbsMunicipalValue,NfeItemNumber,SapTaxCode,FreightValue,InsuranceValue,DiscountValue,OtherExpensesValue,ComplementAmount," +
	"FunruralBase,FunruralInssRate,FunruralInssValue,FunruralRatRate,FunruralRatValue,FunruralSenarRate,FunruralSenarValue," +
	DIFAL_SELECT;

/* ------------------------------------------------------------------ */
/* Nota de entrada no SAP (GAC-1226, SAPB1)                             */
/* ------------------------------------------------------------------ */

/**
 * Campos do documento de entrada que decidem a nota no SAP. `sapMode` é tri-state como em NfeHelpers: true = SAPB1,
 * false = STANDALONE, undefined = modo ainda não lido — nos dois últimos nada é oferecido (no STANDALONE nada muda).
 */
export type PurchaseSapFields = {
	InvoiceStatus?: string; IssuerType?: string; InvoiceType?: string; TaxDocumentKind?: string;
	SapDocEntry?: number; SapDocNum?: number; SapPendingReason?: string; SapAdopted?: boolean;
};

/** Desfecho do "Atualizar situação" (`PurchaseInvoiceSapStatusDto`), já com os nomes do OData. */
export type PurchaseSapStatusOutcome = { InvoiceStatus?: string; SapDocNum?: number; SapPendingReason?: string };

const present = (value: unknown): boolean => value !== null && value !== undefined;

/**
 * Documento que o Confirmar lança no SAP: SAPB1, terceiro, Normal e NF-e. A filial ligada é a quarta condição, que só o
 * servidor sabe; a tela oferece pelas três e o servidor recusa com a mensagem dele.
 */
export function isSapTrackedPurchase(doc: PurchaseSapFields, sapMode?: boolean): boolean {
	return sapMode === true && doc?.IssuerType === "ThirdParty" && doc?.InvoiceType === "Normal" &&
		doc?.TaxDocumentKind === "Nfe";
}

/**
 * O Estornar/Cancelar cancela a nota no SAP: documento acompanhado, Confirmado e com `SapDocEntry` (o servidor só
 * cancela nesse caso; um Pendente com DocEntry não toca o SAP). Nota adotada (lançada pelo fiscal) o Siagro nunca
 * cancela: estornar só desfaz no Siagro.
 */
export function hasSapPurchaseNote(doc: PurchaseSapFields, sapMode?: boolean): boolean {
	return isSapTrackedPurchase(doc, sapMode) && doc.InvoiceStatus === "Confirmed" && present(doc.SapDocEntry) &&
		doc.SapAdopted !== true;
}

/**
 * Cabeçalho: "Nota no SAP: 139120"; vazio sem nota ou fora do acompanhado. Vale para o terceiro lançado pelo Confirmar
 * e para a contra-nota emitida pelo SAP.
 */
export function sapPurchaseNoteText(doc: CounterNoteSapFields, sapMode?: boolean): string {
	// Sem filtro de situação: o cabeçalho mostra a nota gravada, seja qual for a situação do documento.
	if (!present(doc?.SapDocEntry) || !present(doc.SapDocNum)) {
		return "";
	}
	if (isSapPurchaseReturn(doc, sapMode)) {
		return `Nota de crédito no SAP: ${doc.SapDocNum}`;
	}
	return isSapTrackedPurchase(doc, sapMode) || isSapCounterNote(doc, sapMode) ? `Nota no SAP: ${doc.SapDocNum}` : "";
}

/**
 * "Atualizar situação", só onde o servidor tem o que fazer: Confirmado com a nota (confere a nota no SAP) ou Pendente
 * com aviso do SAP ou erro na faixa (adota a nota de um lançamento que não terminou). Pendente que nunca tentou lançar
 * e Confirmado sem nota (filial desligada) dariam sempre 400. `lastError` = `ui>/purchaseSapLastError`.
 */
export function canRefreshPurchaseSapStatus(doc: PurchaseSapFields, sapMode?: boolean, lastError?: string): boolean {
	if (!isSapTrackedPurchase(doc, sapMode)) {
		return false;
	}
	if (doc.InvoiceStatus === "Confirmed") {
		return present(doc.SapDocEntry);
	}
	return doc.InvoiceStatus === "Pending" && (!!doc.SapPendingReason || !!lastError);
}

/**
 * O último erro do SAP só é consultado no documento acompanhado (terceiro ou contra-nota emitida pelo SAP) que não está
 * cancelado: a contra-nota recusada pelo SAP mostra a mensagem dele na faixa de erro.
 */
export function shouldReadPurchaseSapLastError(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return (isSapTrackedPurchase(doc, sapMode) || isSapOwnPurchaseNote(doc, sapMode)) && doc.InvoiceStatus !== "Cancelled";
}

/** Faixa de aviso: `SapPendingReason` em SAPB1, no Pendente e no Confirmado; vazio no STANDALONE ou modo desconhecido. */
export function sapPurchasePendingWarning(doc: PurchaseSapFields, sapMode?: boolean): string {
	return sapMode === true ? (doc?.SapPendingReason ?? "") : "";
}

/**
 * Faixa de erro: o último erro do SAP só em SAPB1; vazio no STANDALONE ou modo desconhecido. Mora em
 * `ui>/purchaseSapLastError`, só desta tela: o `ui` é do componente e a venda usa `/sapLastError`.
 */
export function sapPurchaseErrorText(lastError: string, sapMode?: boolean, invoiceStatus?: string): string {
	// Documento cancelado nunca mostra o erro: um Confirmar recusado antes do cancelamento ficaria para sempre na faixa.
	return sapMode === true && invoiceStatus !== "Cancelled" ? (lastError ?? "") : "";
}

/** Pergunta do Confirmar: no acompanhado, condicional (a filial ligada só o servidor sabe). */
export function purchaseConfirmQuestion(doc: PurchaseSapFields, sapMode?: boolean): string {
	return isSapTrackedPurchase(doc, sapMode)
		? "Confirmar o documento? Se a filial lança pelo Siagro, a nota de entrada será lançada no SAP."
		: "Confirmar este documento de entrada ?";
}

/** Complemento das perguntas de Estornar/Cancelar quando o servidor vai cancelar a nota no SAP; vazio fora disso. */
function sapNoteCancelWarning(doc: PurchaseSapFields, sapMode?: boolean): string {
	if (!hasSapPurchaseNote(doc, sapMode)) {
		return "";
	}
	return present(doc.SapDocNum)
		? ` A nota de entrada ${doc.SapDocNum} será cancelada no SAP.`
		: " A nota de entrada será cancelada no SAP.";
}

/** Pergunta do Estornar: avisa que a nota será cancelada no SAP (ação irreversível, com efeito contábil lá). */
export function purchaseReverseQuestion(doc: PurchaseSapFields, sapMode?: boolean): string {
	return "Estornar a confirmação ? O documento volta a pendente e pode ser alterado." + sapNoteCancelWarning(doc, sapMode);
}

/** Pergunta do Cancelar (caminho comum, não SEFAZ): mesma regra do Estornar. */
export function purchaseCancelQuestion(doc: PurchaseSapFields, sapMode?: boolean): string {
	return "Cancelar este documento ? A chave da NF-e de terceiro volta a ficar livre." + sapNoteCancelWarning(doc, sapMode);
}

/** Depois de confirmar: o número da nota vem do documento relido (sem nota = confirmação sem SAP). */
export function purchaseConfirmedMessage(sapDocNum?: number): string {
	return present(sapDocNum) ? `Documento confirmado. Nota de entrada ${sapDocNum} lançada no SAP.` : "Documento confirmado.";
}

/** Depois de estornar: `hadSapNote` é lido do documento ANTES da ação (depois dela os campos do SAP vêm limpos). */
export function purchaseReversedMessage(hadSapNote: boolean): string {
	return hadSapNote === true ? "Confirmação estornada. A nota de entrada foi cancelada no SAP." : "Confirmação estornada.";
}

/** Depois de cancelar o documento: mesma regra do estorno. */
export function purchaseCancelledMessage(hadSapNote: boolean): string {
	return hadSapNote === true ? "Documento cancelado. A nota de entrada foi cancelada no SAP." : "Documento cancelado.";
}

/**
 * Resposta do "Atualizar situação" com os nomes do OData. A rota devolve camelCase (`invoiceStatus`); aceita também
 * PascalCase, e o enum volta com a inicial maiúscula.
 */
export function normalizePurchaseSapStatus(data: unknown): PurchaseSapStatusOutcome {
	const raw = (data ?? {}) as Record<string, unknown>;
	const pick = (name: string): unknown => raw[name] ?? raw[name.charAt(0).toLowerCase() + name.slice(1)] ?? undefined;
	const status = pick("InvoiceStatus") as string;
	const docNum = pick("SapDocNum") as number;
	const reason = pick("SapPendingReason") as string;

	return {
		InvoiceStatus: status ? status.charAt(0).toUpperCase() + status.slice(1) : undefined,
		SapDocNum: present(docNum) ? docNum : undefined,
		SapPendingReason: reason || undefined,
	};
}

/**
 * Mensagem do "Atualizar situação" (nunca lança nota: adota a existente ou estorna o documento cuja nota foi cancelada
 * no SAP). Aviso do SAP vence; senão, a situação em que o documento ficou.
 */
export function purchaseSapRefreshMessage(outcome: PurchaseSapStatusOutcome): { type: "success" | "warning"; text: string } {
	if (outcome?.SapPendingReason) {
		return { type: "warning", text: outcome.SapPendingReason };
	}
	if (outcome?.InvoiceStatus === "Confirmed" && present(outcome.SapDocNum)) {
		return { type: "success", text: `Situação atualizada: nota de entrada ${outcome.SapDocNum} no SAP.` };
	}
	if (outcome?.InvoiceStatus === "Pending") {
		return { type: "success", text: "Situação atualizada: o documento está pendente." };
	}
	return { type: "success", text: "Situação atualizada." };
}

/* ------------------------------------------------------------------ */
/* Natureza da linha em SAPB1 (GAC-1226)                                */
/* ------------------------------------------------------------------ */

/**
 * Coluna "Natureza" da grade (formatter posicional, partes na mesma ordem). A regra de sempre (modo de tributos,
 * complementos, natureza de outra compra no Normal) mais o tipo acompanhado em SAPB1, onde o Confirmar exige a
 * natureza e o modo de tributos é sempre falso. Não liga `ui>/taxMode`: é uma condição à parte.
 */
export function isPurchaseUsageColumnVisible(taxMode: unknown, invoiceType: unknown, hasOtherPurchaseUsages: unknown,
	sapMode: unknown, issuerType: unknown, taxDocumentKind: unknown): boolean {
	const before = taxMode === true || invoiceType === "ValueComplement" || invoiceType === "IcmsComplement" ||
		(invoiceType === "Normal" && hasOtherPurchaseUsages === true);
	return before || isSapTrackedPurchase({
		IssuerType: issuerType as string, InvoiceType: invoiceType as string, TaxDocumentKind: taxDocumentKind as string,
	}, sapMode === true);
}

/**
 * Botão "Tributos do item" (formatter posicional): modo de tributos como sempre, ou o tipo acompanhado em SAPB1 só no
 * Detalhe (`editable` falso), para ler CFOP, CST, bases e valores vindos do SAP e o código de imposto. O diálogo é
 * somente leitura; nada de tributo é editado nem calculado pelo Siagro.
 */
export function isItemFiscalButtonVisible(taxMode: unknown, editable: unknown, sapMode: unknown, issuerType: unknown,
	invoiceType: unknown, taxDocumentKind: unknown): boolean {
	return taxMode === true || (editable !== true && isSapTrackedPurchase({
		IssuerType: issuerType as string, InvoiceType: invoiceType as string, TaxDocumentKind: taxDocumentKind as string,
	}, sapMode === true));
}

/**
 * Filtro de direção da ajuda de pesquisa da natureza da linha: em SAPB1 nenhum (o OUSG não tem tipo e a direção vem
 * nula: filtrar esconderia todas, como já trata o documento de saída); fora dele, só naturezas de Entrada, como antes.
 */
export function purchaseUsageDirectionFilter(sapMode?: boolean): string {
	return sapMode === true ? undefined : "Direction eq 'Incoming'";
}

/**
 * Erro de Confirmar/Estornar/Cancelar (`action.invoke()`): o que precisa ser mostrado AQUI, ou `null` quando já foi.
 * Resposta HTTP de erro do servidor (4xx/5xx, `status` numérico) já vira mensagem técnica e o handler global de mensagens
 * do OData (Component) mostra o diálogo; pedido cancelado pela própria tela não é erro para o usuário. O resto (sem
 * resposta, exceção de código) é inesperado e não pode sumir.
 */
// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- strictNullChecks desligado; null = já mostrado
export function actionErrorMessageToShow(error: unknown): string | null {
	const e = error as { status?: unknown; canceled?: unknown; message?: unknown };
	if (e?.canceled === true || (typeof e?.status === "number" && e.status >= 400)) {
		return null;
	}
	return (typeof e?.message === "string" && e.message) || "Não foi possível concluir a operação.";
}

/* ------------------------------------------------------------------ */
/* Contra-nota do produtor emitida pelo SAP (GAC-1226, SAPB1)           */
/* ------------------------------------------------------------------ */

/** Campos da contra-nota que decidem a tela; `sapMode` tri-state como no resto: só true oferece algo. */
export type CounterNoteSapFields = PurchaseSapFields & {
	ProducerInvoiceKey?: string; NfeStatus?: string; NfeStatusReason?: string; SapWithholdingCodes?: string;
	SapWithheldAmount?: number; IsNfeReturn?: boolean;
};

/** Contra-nota própria (Own + Normal + NF-e, com a escrituração de origem) vista em SAPB1. */
export function isSapCounterNote(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return sapMode === true && doc?.IssuerType === "Own" && doc?.InvoiceType === "Normal" &&
		doc?.TaxDocumentKind === "Nfe" && !!doc?.ProducerInvoiceKey;
}

/** A retenção do SAP só é escolhida enquanto a nota não foi lançada: Pendente e sem `SapDocEntry`. */
export function canEditSapWithholding(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return isSapCounterNote(doc, sapMode) && doc.InvoiceStatus === "Pending" && !present(doc.SapDocEntry);
}

/** "" (não escolhido), "Sem retenção" ou os códigos separados por vírgula e espaço. */
export function sapWithholdingText(codes?: string): string {
	const value = (codes ?? "").trim();

	if (!value) {
		return "";
	}

	return value.toUpperCase() === "NONE" ? "Sem retenção" : value.split(",").map((code) => code.trim()).filter(Boolean).join(", ");
}

/** Texto gravado em `SapWithholdingCodes`: "NONE" com a marca, os códigos ordenados e sem repetição, ou vazio. */
export function toSapWithholdingCodes(selected: string[], none: boolean): string {
	if (none === true) {
		return "NONE";
	}

	return [...new Set((selected ?? []).filter(Boolean))].sort().join(",");
}

/** Inverso de {@link toSapWithholdingCodes} para os controles: marca "Sem retenção" e/ou os códigos selecionados. */
export function parseSapWithholdingCodes(codes?: string): { selected: string[]; none: boolean } {
	const value = (codes ?? "").trim();

	if (value.toUpperCase() === "NONE") {
		return { selected: [], none: true };
	}

	return { selected: value ? value.split(",").map((code) => code.trim()).filter(Boolean) : [], none: false };
}

/** Devolução de compra própria (Own + Return + IsNfeReturn + NF-e) vista em SAPB1: o SAP emite a nota de crédito. */
export function isSapPurchaseReturn(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return sapMode === true && doc?.IssuerType === "Own" && doc?.InvoiceType === "Return" && doc?.IsNfeReturn === true &&
		doc?.TaxDocumentKind === "Nfe";
}

/** Os documentos que o Siagro emite pelo SAP: a devolução de compra e a contra-nota do produtor. */
export function isSapOwnPurchaseNote(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return isSapPurchaseReturn(doc, sapMode) || isSapCounterNote(doc, sapMode);
}

/**
 * "Devolver" em SAPB1: terceiro Normal NF-e Confirmado com a nota no SAP, ou contra-nota Confirmada com NF-e autorizada
 * e a nota no SAP. O resto (legado sem `SapDocEntry`, produtor que ficou só no Siagro, contra-nota não autorizada,
 * própria comum) o servidor recusa.
 */
export function canReturnSapPurchase(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	if (sapMode !== true || doc?.InvoiceType !== "Normal" || doc.InvoiceStatus !== "Confirmed" || !present(doc.SapDocEntry)) {
		return false;
	}

	return isSapTrackedPurchase(doc, sapMode) || (isSapCounterNote(doc, sapMode) && doc.NfeStatus === "Authorized");
}

/** Faixa da situação da NF-e da contra-nota ou da devolução emitida pelo SAP; `None` esconde a faixa. */
export function sapOwnNoteNfeBanner(
	doc: CounterNoteSapFields, sapMode?: boolean
): { type: "Information" | "Success" | "Error" | "None"; text: string } {
	if (!isSapOwnPurchaseNote(doc, sapMode)) {
		return { type: "None", text: "" };
	}

	switch (doc.NfeStatus) {
		case "Processing":
			return { type: "Information", text: "NF-e enviada ao SAP. Aguardando autorização." };
		case "Authorized":
			return { type: "Success", text: "NF-e autorizada." };
		case "Rejected":
		case "Denied":
			return { type: "Error", text: `NF-e rejeitada: ${doc.NfeStatusReason ?? ""}` };
		default:
			return { type: "None", text: "" };
	}
}

/**
 * Faixa da contra-nota (mesmos textos de {@link sapOwnNoteNfeBanner}); `None` esconde a faixa.
 * @deprecated Compatibilidade da fatia 4: as telas usam {@link sapOwnNoteNfeBanner}.
 */
export function counterNoteNfeBanner(
	doc: CounterNoteSapFields, sapMode?: boolean
): { type: "Information" | "Success" | "Error" | "None"; text: string } {
	return sapOwnNoteNfeBanner(doc, sapMode);
}

/**
 * "Gerar contra-nota" em SAPB1: escrituração de terceiro, Normal, Confirmada, NF-e, que ficou no Siagro (sem
 * `SapDocEntry`), de filial que emite contra-nota e sem contra-nota válida. O servidor confere de novo.
 */
export function canCreateSapCounterNote(
	doc: PurchaseNfeState & { SapDocEntry?: number }, branchEmitsCounterNote: boolean, hasValidCounterNote: boolean,
	sapMode?: boolean
): boolean {
	return sapMode === true && doc?.IssuerType === "ThirdParty" && doc.InvoiceType === "Normal" &&
		doc.InvoiceStatus === "Confirmed" && doc.TaxDocumentKind === "Nfe" && !present(doc.SapDocEntry) &&
		branchEmitsCounterNote === true && hasValidCounterNote !== true;
}

/** "Emitir NF-e" da contra-nota no SAP: sem NF-e, Pendente e sem nota lançada. */
export function canIssueSapCounterNote(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return isSapOwnPurchaseNote(doc, sapMode) && doc.InvoiceStatus === "Pending" && !present(doc.SapDocEntry) &&
		(doc.NfeStatus === "None" || !doc.NfeStatus);
}

/** "Atualizar situação" da contra-nota (também adota o rascunho que ficou no SAP): qualquer uma não cancelada. */
export function canRefreshSapCounterNote(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return isSapOwnPurchaseNote(doc, sapMode) && doc.InvoiceStatus !== "Cancelled";
}

/**
 * Com a nota no SAP (`SapDocEntry`) a contra-nota não é editada, excluída, cancelada nem estornada pelo Siagro.
 * @deprecated Compatibilidade da fatia 4: as telas usam {@link isSapOwnNoteLocked} (contra-nota e devolução).
 */
export function isCounterNoteLockedBySap(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return isSapCounterNote(doc, sapMode) && present(doc.SapDocEntry);
}

/** Com a nota no SAP (`SapDocEntry`) a contra-nota ou a devolução também não é editada, excluída, cancelada nem estornada. */
export function isSapOwnNoteLocked(doc: CounterNoteSapFields, sapMode?: boolean): boolean {
	return isSapOwnPurchaseNote(doc, sapMode) && present(doc.SapDocEntry);
}

/** Líquido a pagar da contra-nota: total menos o retido no SAP, em centavos. */
export function sapNetPayable(total: number, withheld?: number): number {
	return Math.round(((total ?? 0) - (withheld ?? 0)) * 100) / 100;
}

/** Valor em reais para os campos somente leitura ("1.234,50"); vazio sem valor. */
export function sapMoneyText(value?: number): string {
	return present(value)
		? Number(value).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
}

/** "Líquido a pagar" para o campo somente leitura: total menos retido no SAP, já em reais. */
export function sapNetPayableText(total?: number, withheld?: number): string {
	return present(total) ? sapMoneyText(sapNetPayable(Number(total), present(withheld) ? Number(withheld) : 0)) : "";
}

/* ------------------------------------------------------------------ */
/* Produtor rural e nota adotada (GAC-1226 A2, SAPB1)                   */
/* ------------------------------------------------------------------ */

/**
 * "Confirmar e gerar contra-nota": entrada Pendente do produtor rural na filial que emite contra-nota. `canManage` é a
 * permissão da cobertura fiscal; o servidor confere tudo de novo.
 */
export function canConfirmWithCounterNote(
	doc: { InvoiceStatus: string; IssuerType: string; InvoiceType: string; TaxDocumentKind: string },
	sapMode: boolean, branchIssuesCounterNote: boolean, isRuralProducer: boolean, canManage: boolean
): boolean {
	return sapMode === true && doc?.InvoiceStatus === "Pending" && doc.IssuerType === "ThirdParty" &&
		doc.InvoiceType === "Normal" && doc.TaxDocumentKind === "Nfe" && branchIssuesCounterNote === true &&
		isRuralProducer === true && canManage === true;
}

/** Documento criado a partir da nota que o fiscal lançou no SAP: o Siagro não a cancela. */
export function isAdoptedSapNote(doc: { SapAdopted?: boolean; SapDocEntry?: number }): boolean {
	return doc?.SapAdopted === true && present(doc.SapDocEntry);
}
