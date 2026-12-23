import {
  nfeProcessingText, salesReturnTaxDocumentState, nfeStatusText, nfeStatusState, salesReturnTaxDocumentLabel,
  salesReturnTaxDocumentLabelState, taxDocumentNumberSeriesText,
} from "siagrob1/helpers/NfeHelpers";
import { licenseState, trailersText, truckBodyTypeText, truckKindText, truckWheelTypeText } from "siagrob1/helpers/TransportHelpers";
import {
  allocationOriginHighlight,
  allocationOriginIcon,
  allocationOriginState,
  allocationOriginText,
  allocationOriginTooltip,
} from "siagrob1/helpers/AllocationOriginHelpers";
import {
  draftStatusText,
  draftStatusValueState,
  draftTypeText,
  signatoryRoleText,
  signerSideText,
  signerStatusText,
  signerStatusValueState,
  templateScopeText,
} from "siagrob1/model/contractDrafts";
import {
  calculateFreightPrice,
  FreightCalculationMethod,
  freightUnitDescription,
} from "siagrob1/helpers/FreightHelpers";
import { isFiscalOnlyInvoice } from "siagrob1/helpers/FiscalAdjustmentHelpers";
import { discountDescription, pricePerBagDescription } from "siagrob1/helpers/StorageExpenseHelpers";

// O objeto tem nome para que um formatter possa chamar outro (ver
// `formatDischargedAgainstLoaded`, que reusa `formatDecimal`); a exportação default continua
// sendo ele mesmo, então nenhum import muda.
const formatter = {
	formatValue: (value: string) => {
		return value?.toUpperCase();
	},

  formatYesNo: (value: string) => {
    if (!value) return "" 

    const m = new Map<string, string>();
    m.set("Y", "Sim");
    m.set("N", "Não");
    
    return m.get(value);
  },

  /**
   * Célula "(código) nome" de um cadastro opcional (ex.: Região Logística do contrato). O texto
   * composto direto no XML — `({Code}) {Name}` — pinta "() " quando o registro não tem o cadastro.
   */
  formatCodeAndName: (code: string, name: string): string => {
    if (!code) return "";

    return name ? `(${code}) ${name}` : `(${code})`;
  },

  formatDecimal: (
    number: number | string, 
    decimals: number = 4,
    useGrouping = true,
    locale = 'pt-BR'
  ): string  => {
    const num = typeof number === 'string' ? parseFloat(number) : number;
    
    if (isNaN(num)) {
        throw new Error('O valor fornecido não é um número válido');
    }
    
    return num.toLocaleString(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
        useGrouping: useGrouping
    });
  },

  formatCnpj: (value: string) => {
    if (!value) return "";

    const digits = value.toString().replace(/\D/g, '');

    if (digits.length <= 11) {
      // CPF
      return digits
        .replace(/^(\d{3})(\d)/, '$1.$2')
        .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
        .replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2')
        .substring(0, 14); // limita ao formato completo
    } else if (digits.length == 14) {
      // CNPJ
      return digits
        .replace(/^(\d{2})(\d)/, '$1.$2')
        .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
        .replace(/\.(\d{3})(\d)/, '.$1/$2')
        .replace(/(\d{4})(\d)/, '$1-$2')
        .substring(0, 18); // limita ao formato completo
    } else {
      return value;
    }
  },

  formatDate: (value: string) => {
    if (!value) return "";
    const date = new Date(value); // o JS aceita micros sem problema
    return date.toLocaleDateString("pt-BR"); // 19/11/2025
  },

  formatDateTime: (value: string) => {
    if (!value) return "";
    // Mesma razão do formatDate: o datetime2 do SQL Server serializa 7 casas de
    // fração de segundo, que o sap.ui.model.odata.type.DateTimeOffset rejeita sem
    // a faceta Precision. O Date do JS aceita.
    const date = new Date(value);
    return `${date.toLocaleDateString("pt-BR")} ${date.toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    })}`; // 19/11/2025 15:34
  },

  formatDateISO: (dataISO: string): string => {
    if (!dataISO) return "";
    
    // Cria um objeto Date a partir da string ISO 8601
    const data = new Date(dataISO);
    
    // Verifica se a data é válida
    if (isNaN(data.getTime())) {
      throw new Error('Data inválida');
    }
    
    // Extrai dia, mês e ano
    const dia = data.getDate().toString().padStart(2, '0');
    const mes = (data.getMonth() + 1).toString().padStart(2, '0'); // Mês começa em 0
    const ano = data.getFullYear();
    
    // Retorna no formato DD/MM/YYYY
    return `${dia}/${mes}/${ano}`;
  },

  formatTime: (value: string): string =>  {
    if (!value) return "";
    
    // Divide a string pelos dois pontos
    const partes = value.split(':');
    
    // Se não tiver pelo menos horas e minutos, retorna o original
    if (partes.length < 2) {
      return value;
    }
    
    // Pega horas e minutos
    const horas = partes[0];
    const minutos = partes[1];
    
    // Pega os segundos (que podem ter milissegundos)
    const segundosComMilissegundos = partes[2] || '00';
    
    // Remove os milissegundos pegando apenas a parte inteira dos segundos
    const segundos = segundosComMilissegundos.split('.')[0];
  
    // Formata no padrão HH:mm:ss
    return `${horas.padStart(2, '0')}:${minutos.padStart(2, '0')}:${segundos.padStart(2, '0')}`;
  },
  
  formatOperation: (value: string) => {
   const m = new Map<string, string>();
    m.set("Receipt", "Entrada");
    m.set("Shipment", "Saída");
    
    return m.get(value);
  },

  formatWarehouseType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Owner", "Próprio");
    m.set("ThirdParty", "Terceiro");

    return m.get(value);
  },

  /**
   * Propriedade da mercadoria no lote de armazenagem.
   *
   * Aceita o nome do enum (binding OData) e o índice numérico: as telas de
   * transferência de titularidade leem o lote de um JSON model alimentado por DTO,
   * onde o valor chega como int cru.
   */
  formatStorageOwnershipType: (value: string | number) => {
    const m = new Map<string, string>();
    m.set("OwnedInOurCustody", "Próprio - em nosso poder");
    m.set("OwnedInThirdPartyCustody", "Próprio - em poder de terceiros");
    m.set("ThirdParty", "Terceiros - armazenagem");

    const byIndex = ["OwnedInOurCustody", "OwnedInThirdPartyCustody", "ThirdParty"];
    const key = typeof value === "number" ? byIndex[value] : value;

    return m.get(key);
  },

  /**
   * Para que o lote de armazenagem SERVE (GAC-1181 fase 2) — eixo independente de
   * `formatStorageOwnershipType` (de quem é a mercadoria).
   *
   * Aceita o nome do enum (binding OData) e o índice numérico, mesmo cuidado de
   * `formatStorageOwnershipType`.
   */
  /** Situação do lote de armazenagem; aceita o nome do enum (OData) e o índice numérico. */
  formatStorageAddressStatus: (value: string | number) => {
    const byIndex = ["Open", "Closed"];
    const key = typeof value === "number" ? byIndex[value] : value;

    return key === "Closed" ? "Encerrado" : key === "Open" ? "Aberto" : "";
  },

  /** Cor da situação do lote: encerrado em alerta, aberto em verde. */
  formatStorageAddressStatusState: (value: string | number) =>
    value === "Closed" || value === 1 ? "Warning" : "Success",

  formatStorageAddressNature: (value: string | number) => {
    const m = new Map<string, string>();
    m.set("Regular", "Comum");
    m.set("Transshipment", "Transbordo");

    const byIndex = ["Regular", "Transshipment"];
    const key = typeof value === "number" ? byIndex[value] : value;

    return m.get(key);
  },

  /**
   * Valor financeiro da fixação (volume × preço). É o número que a diretoria
   * de fato aprova — nem volume nem preço isolados dizem o tamanho do compromisso.
   */
  formatFixationTotal: (volume: number | string, price: number | string) => {
    const total = Number(volume ?? 0) * Number(price ?? 0);

    // Sem targetType 'any' na parte do binding, o modelo v4 entrega o valor já
    // formatado em pt-BR ("10.000,000") e Number() devolve NaN. Preferimos vazio
    // a estampar "NaN" na tela de aprovação da diretoria.
    if (!Number.isFinite(total)) {
      return "";
    }

    return total.toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  },

  /**
   * Peso líquido da conferência de entrega: quantidade entregue menos o desconto de
   * quebra. Calculado no cliente (e não lido do servidor) para acompanhar a digitação
   * antes de salvar o encerramento.
   *
   * As partes do binding precisam de targetType 'any': sem ele o modelo v4 entrega o
   * decimal já formatado em pt-BR ("1.000,000") e Number() devolve NaN — mesma
   * armadilha documentada em formatFixationTotal.
   */
  formatNetQuantity: (delivered: number | string, loss: number | string) => {
    const net = Number(delivered ?? 0) - Number(loss ?? 0);

    if (!Number.isFinite(net)) {
      return "";
    }

    return net.toLocaleString("pt-BR", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3,
    });
  },

  /**
   * Diferença da conferência de entrega: o que foi entregue menos o que foi faturado e ainda não
   * havia voltado. Na digitação o devolvido é o atual (ReturnedQuantity); na entrega já encerrada é a
   * fotografia da conferência (ReturnedQuantityAtDelivery).
   * Fica negativa quando chegou menos do que a nota diz, que é o caso comum de quebra.
   * Existe como coluna persistida no banco (DeliveryDifference, computed column), mas na
   * tela é calculada no cliente para acompanhar a digitação de Qtd.Entregue — a coluna do
   * servidor só mudaria depois de salvar. As duas fórmulas precisam andar juntas.
   *
   * Entrega ainda não conferida (zerada e em aberto) devolve 0, e não a quantidade inteira
   * negativa: ali não há divergência apurada, só falta digitar.
   *
   * Mesma armadilha de formatNetQuantity: sem targetType 'any' nas partes do binding, o
   * modelo v4 entrega o decimal já formatado em pt-BR e Number() devolve NaN.
   */
  formatDeliveryDifference: (
    delivered: number | string,
    quantity: number | string,
    deliveryStatus: string,
    returned: number | string
  ) => {
    const deliveredQuantity = Number(delivered ?? 0);

    const difference = deliveredQuantity === 0 && deliveryStatus === "Open"
      ? 0
      : deliveredQuantity - (Number(quantity ?? 0) - Number(returned ?? 0));

    if (!Number.isFinite(difference)) {
      return "";
    }

    return difference.toLocaleString("pt-BR", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3,
    });
  },

  /**
   * Peso em 3 casas decimais — a escala em que a balança grava o peso (GAC-1171).
   *
   * Ao contrário de formatDecimal, NÃO lança em valor inválido: um formatter que lança quebra
   * a tabela inteira, e aqui um vazio basta.
   */
  formatDecimal3: (value: number | string): string => {
    const num = Number(value ?? 0);
    return Number.isFinite(num) ? formatter.formatDecimal(num, 3) : "";
  },

  /** Valor monetário pt-BR com 2 casas para JSONModel (Edm.Decimal chega string). Como formatDecimal3, não lança. */
  formatDecimal2: (value: number | string): string => {
    const num = Number(value ?? 0);
    return Number.isFinite(num) ? formatter.formatDecimal(num, 2) : "";
  },

  /**
   * Diferença entre o peso dos TICKETS e o peso conferido do relatório da trading, exibida
   * SOMENTE quando os dois são maiores que zero (GAC-1171).
   *
   * Vazio e zero dizem coisas diferentes: sem os dois lados não há confronto, e um "0,000" ali
   * afirmaria que os números batem. Por isso a ausência devolve string vazia.
   */
  formatTicketDifference: (ticketQuantity: number | string, deliveredQuantity: number | string): string => {
    const ticket = Number(ticketQuantity ?? 0);
    const delivered = Number(deliveredQuantity ?? 0);

    if (!(ticket > 0) || !(delivered > 0)) return "";

    const difference = ticket - delivered;

    return `${difference > 0 ? "+" : ""}${formatter.formatDecimal3(difference)}`;
  },

  /** Vermelho quando ticket e relatório divergem; neutro quando batem ou falta um lado. */
  stateTicketDifference: (ticketQuantity: number | string, deliveredQuantity: number | string): string => {
    const ticket = Number(ticketQuantity ?? 0);
    const delivered = Number(deliveredQuantity ?? 0);

    if (!(ticket > 0) || !(delivered > 0)) return "None";

    return ticket === delivered ? "Success" : "Error";
  },

  /**
   * "39.500,000 de 40.000,000 (-500,000)" — descarregado, embarcado e a diferença entre os dois
   * (GAC-1171). Vazio enquanto nenhum ticket foi registrado: zero aqui pareceria "chegou nada".
   *
   * ⚠️ Os dois valores chegam como Edm.Decimal, ou seja STRING. Sem `targetType: 'any'` nas
   * partes do binding o modelo entrega o decimal já formatado em pt-BR e Number() devolve NaN.
   */
  formatDischargedAgainstLoaded: (
    discharged: number | string,
    loaded: number | string
  ): string => {
    const dischargedValue = Number(discharged ?? 0);

    if (!(dischargedValue > 0)) return "";

    // `formatDecimal` LANÇA quando o número não é válido, e um formatter que lança quebra o
    // binding inteiro — daí o embarcado ilegível virar 0 em vez de subir a exceção. O
    // descarregado já saiu por cima, no early return.
    const parsedLoaded = Number(loaded ?? 0);
    const loadedValue = Number.isFinite(parsedLoaded) ? parsedLoaded : 0;
    const difference = dischargedValue - loadedValue;

    // 3 casas: é a escala em que a balança grava o peso.
    return `${formatter.formatDecimal(dischargedValue, 3)} `
      + `de ${formatter.formatDecimal(loadedValue, 3)} `
      + `(${difference > 0 ? "+" : ""}${formatter.formatDecimal(difference, 3)})`;
  },

  /** Rótulo pt-BR do tipo de anexo da carga. O código fica em inglês, no enum do backend. */
  formatShipmentLoadAttachmentType: (type: string): string => {
    switch (type) {
      case "LoadingTicket": return "Ticket de Carga";
      case "DischargeTicket": return "Ticket de Descarga";
      case "TaxDocument": return "Nota Fiscal";
      case "FreightDocument": return "Conhecimento de Frete";
      case "Other": return "Outro";
      default: return type ?? "";
    }
  },

  formatPriceFixationStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("InApproval", "Em Aprovação");
    m.set("Confirmed", "Confirmado");
    m.set("Canceled", "Estornado");
    m.set("Rejected", "Rejeitado");

    return m.get(value);
  },

  /** Código de exibição do washout: "WO-" + sequencial do contrato. */
  formatWashoutCode: (sequence: number | string) =>
    sequence === null || sequence === undefined || sequence === "" ? "" : `WO-${sequence}`,

  formatWashoutStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("InApproval", "Em Aprovação");
    m.set("Approved", "Aprovado");
    m.set("Rejected", "Rejeitado");
    m.set("Reversed", "Estornado");

    return m.get(value) ?? "";
  },

  stateWashoutStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("InApproval", "Warning");
    m.set("Approved", "Success");
    m.set("Rejected", "Error");
    m.set("Reversed", "None");

    return m.get(value) ?? "None";
  },

  formatContractStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Draft"     , "Rascunho");
    m.set("Approved"  , "Aprovado");
    m.set("Finished"  , "Finalizado");
    m.set("Canceled"  , "Cancelado");
    m.set("InApproval", "Em Aprovação");
    m.set("Rejected"  , "Rejeitado");
    
    return m.get(value);
  },

  stateContractStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Draft"     , "None");
    m.set("Approved"  , "Success");
    m.set("Finished"  , "Information");
    m.set("Canceled"  , "Error");
    m.set("Rejected"  , "Error");
    m.set("InApproval", "Warning");
    
    return m.get(value);
  },

  /**
   * Situação da assinatura do contrato. Independente do status do contrato: pode estar
   * preenchida em contrato encerrado ou cancelado, e vazia em contrato aprovado.
   * Nulo/vazio devolve "" - "não informado" é estado legítimo, não erro.
   */
  formatSignatureStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("AwaitingSignature", "Aguardando Assinatura");
    m.set("Signed"           , "Assinado");
    m.set("NoContract"       , "Sem Contrato");

    return m.get(value) ?? "";
  },

  stateSignatureStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("AwaitingSignature", "Warning");
    m.set("Signed"           , "Success");
    // Sem Contrato é fato neutro: nada a cobrar, nada a comemorar.
    m.set("NoContract"       , "None");

    return m.get(value) ?? "None";
  },

  /** Situação da liberação de pagamento (GAC-1188). Nulo e Pending valem "Pendente". */
  formatPaymentReleaseStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending"             , "Pendente");
    m.set("UnderReview"         , "Em análise");
    m.set("IncompleteDocuments" , "Documentação incompleta");
    m.set("Approved"            , "Aprovado");
    m.set("PreApproved"         , "Pré-aprovado");

    return m.get(value) ?? "Pendente";
  },

  statePaymentReleaseStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("UnderReview"         , "Information");
    m.set("IncompleteDocuments" , "Error");
    m.set("Approved"            , "Success");
    m.set("PreApproved"         , "Success");

    return m.get(value) ?? "None";
  },

  /**
   * Sim/Não/"—" da liberação de um departamento na lista de liberações (GAC-1188). Departamento sem
   * linha em PaymentReleases vale Não. A Loja só participa de contrato de barter: fora dele, "—".
   */
  formatDepartmentRelease: (releases: { Department: string; Released: boolean }[], department: string, isBarter?: boolean) => {
    if (department === "Store" && !isBarter) return "—";

    return releases?.some((r) => r.Department === department && r.Released) ? "Sim" : "Não";
  },

  /**
   * Códigos das cargas não canceladas em que o contrato está planejado (GAC-1185), separados por
   * vírgula. Cada carga aparece uma vez: o contrato pode estar planejado nela por mais de uma
   * liberação, e cada liberação é uma linha.
   */
  formatPlannedLoads: (planned: { ShipmentLoad?: { Code?: string; Status?: string } }[]) => {
    const codes = (planned ?? [])
      .map((p) => p.ShipmentLoad)
      .filter((l) => l && l.Status !== "Cancelled" && l.Code)
      .map((l) => l.Code);

    return Array.from(new Set(codes)).join(", ");
  },

  stateDepartmentRelease: (releases: { Department: string; Released: boolean }[], department: string, isBarter?: boolean) => {
    if (department === "Store" && !isBarter) return "None";

    return releases?.some((r) => r.Department === department && r.Released) ? "Success" : "Error";
  },

  formatContractType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Fixed", "FIX - Preço Fixo");
    m.set("ToBeDetermined", "PAF - Preço a Fixar");
    
    return m.get(value);
  },

  formatFreightTerms: (value: string) => {
    const m = new Map<string, string>();
    m.set("Cif" , "CIF");
    m.set("Fob" , "FOB");
    m.set("Ter" , "TER");
    m.set("None", "SEM FRETE");
    
    return m.get(value);
  },

  // ---- Painel da home (spec 2026-10-16-home-dashboard-design) ----

  /** R$ 1.234,56 — valor em BRL do painel. Nulo/undefined vira R$ 0,00. */
  formatBrl: (value: number | string): string => {
    const num = typeof value === "string" ? parseFloat(value) : value;
    return (Number.isFinite(num) ? num : 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  },

  /** "1.240" — quantidade sem casas decimais; vazio para nulo/não numérico. */
  formatWholeQuantity: (value: number | string): string => {
    const num = typeof value === "string" ? parseFloat(value) : value;
    return Number.isFinite(num) ? formatter.formatDecimal(num, 0) : "";
  },

  /** "1.240 KG" — quantidade inteira com a UM do próprio dado; sem conversão de unidade. */
  formatQuantityUom: (quantity: number | string, uom: string): string => {
    const num = typeof quantity === "string" ? parseFloat(quantity) : quantity;
    if (!Number.isFinite(num)) return "";
    return `${formatter.formatDecimal(num, 0)} ${uom ?? ""}`.trim();
  },

  /** Lista "1.240 KG · 30 SC" das quantidades por UM de um cartão; vazio sem itens. */
  formatQuantityList: (quantities: { unitOfMeasure: string; quantity: number }[]): string =>
    (quantities ?? []).map((q) => formatter.formatQuantityUom(q.quantity, q.unitOfMeasure)).join(" · "),

  /** Hoje / Ontem / Anteontem / dd/MM, pela distância entre a data (só dia) e hoje. */
  formatRelativeDay: (date: string): string => {
    if (!date) return "";
    const d = new Date(date);
    const today = new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    const diff = Math.round(
      (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
        Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / dayMs);
    if (diff === 0) return "Hoje";
    if (diff === 1) return "Ontem";
    if (diff === 2) return "Anteontem";
    return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  },

  formatCurrency: (value: string) => {
    const m = new Map<string, string>();
    m.set("Brl" , "BRL");
    m.set("Usd" , "USD");
    
    return m.get(value);
  },

  formatCurrencySymbol: (value: string) => {
    const m = new Map<string, string>();
    m.set("Brl" , "R$");
    m.set("Usd" , "$");
    
    return m.get(value);
  },

  formatMarketType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Internal" , "Interno");
    m.set("External" , "Exportação");
    
    return m.get(value);
  },

  formatSalesContractAllocationOrigin: (value: string) => {
    const m = new Map<string, string>();
    m.set("Billing", "Faturamento");
    m.set("Reallocation", "Realocação");
    m.set("Return", "Devolução");
    m.set("Backfill", "Migração");
    m.set("Reconciliation", "Conciliação");

    return m.get(value) ?? value;
  },

  /**
   * Quantidade que a linha do ledger realmente baixou do contrato: o volume faturado menos
   * a quebra apurada na conferência — e a quebra INTEIRA sai de uma única linha (a marcada
   * com OwnsDeliveryDifference), nunca rateada entre os contratos que dividem a entrega.
   * Espelha SalesContractsRecalculateBalanceService.EffectiveVolume no backend; as duas
   * fórmulas precisam andar juntas.
   *
   * Todas as partes do binding precisam de targetType 'any': sem ele o modelo v4 entrega o
   * decimal já formatado em pt-BR ("1.000,000") e Number() devolve NaN, e o booleano chega
   * como texto — mesma armadilha documentada em formatNetQuantity.
   */
  formatAllocationEffectiveVolume: (
    volume: number | string,
    ownsDifference: boolean,
    quantity: number | string,
    delivered: number | string,
    loss: number | string,
    deliveryStatus: string,
    returnedAtDelivery: number | string
  ) => {
    const nominal = Number(volume ?? 0);
    const shortage = ownsDifference && deliveryStatus === "Closed"
      ? Number(quantity ?? 0) - Number(returnedAtDelivery ?? 0) - (Number(delivered ?? 0) - Number(loss ?? 0))
      : 0;

    const effective = nominal - shortage;

    if (!Number.isFinite(effective)) {
      return "";
    }

    return effective.toLocaleString("pt-BR", {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    });
  },

  /**
   * Diferença de entrega atribuída a ESTA linha: líquido recebido menos faturado, negativa
   * na quebra. Sai preenchida só na linha dona — nas demais fica vazia, que é justamente o
   * que mostra ao operador quem carrega a quebra do item.
   *
   * Vazia também enquanto a entrega está aberta: sem conferência não há diferença apurada.
   * Note que aqui o desconto de quebra (QuantityLoss) ENTRA na conta, ao contrário da coluna
   * DeliveryDifference do item — é este o valor que move o saldo do contrato.
   */
  formatAllocationDeliveryDifference: (
    ownsDifference: boolean,
    quantity: number | string,
    delivered: number | string,
    loss: number | string,
    deliveryStatus: string,
    returnedAtDelivery: number | string
  ) => {
    if (!ownsDifference || deliveryStatus !== "Closed") {
      return "";
    }

    const difference = (Number(delivered ?? 0) - Number(loss ?? 0))
      - (Number(quantity ?? 0) - Number(returnedAtDelivery ?? 0));

    if (!Number.isFinite(difference)) {
      return "";
    }

    return difference.toLocaleString("pt-BR", {
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    });
  },

  /**
   * O botão "Cancelar título" só deve aparecer enquanto o cancelamento é possível.
   * FinancialDocumentsCancelService recusa: já cancelado; SettledAmount != 0 ("possui baixas"); firme ou devolução da
   * Conciliação Fiscal (nasce e morre com o vínculo); provisório com composição (spec 2026-10-13, títulos firmes).
   * `!!status` segura o piscar antes dos dados: binding indefinido avalia como verdadeiro.
   * OData v4 serializa Edm.Decimal como string — coagir antes de comparar.
   */
  formatFinancialDocumentCancelable: (
    status: string, settledAmount: number | string, nature?: string, originType?: string, composedAmount?: number | string,
  ) =>
    // Só título lançado à mão (OriginType Manual) e sem baixa: o gerado pelo sistema morre com a sua origem.
    !!status && status !== "Canceled" && !Number(settledAmount) && originType === "Manual"
    && !formatter.isPurchaseFirmPayable(nature, originType) && !formatter.isSalesFirmReceivable(nature, originType) && !Number(composedAmount ?? 0),

  /** Título lançado à mão em Contas a Pagar/Receber (origem Manual, natureza Firme): o único editável e excluível. */
  isManualFinancialTitle: (nature?: string, originType?: string) =>
    nature === "Firm" && originType === "Manual",

  /** Botão Editar do título manual: não cancelado. */
  formatManualFinancialTitleEditable: (status?: string, nature?: string, originType?: string) =>
    !!status && status !== "Canceled" && nature === "Firm" && originType === "Manual",

  /**
   * Firme ou devolução da Conciliação Fiscal de Compras, ou firme do documento "Complemento de valor" (origem
   * PurchaseInvoice, spec D11): sai só por composição, dação ou encontro de contas.
   */
  isPurchaseFirmPayable: (nature?: string, originType?: string) =>
    ((nature === "Firm" || nature === "PurchaseReturn") && originType === "PurchaseFiscalReconciliation")
    || (nature === "Firm" && originType === "PurchaseInvoice"),

  /** Firme ou devolução nascidos do documento de saída (spec 2026-10-15): sai só por composição, dação ou encontro de contas. */
  isSalesFirmReceivable: (nature?: string, originType?: string) =>
    (nature === "Firm" || nature === "SalesReturn") && originType === "SalesInvoice",

  formatPriceDifferenceState: (value: number | string) => {
    // OData v4 serializa Edm.Decimal como string — coagir antes de comparar.
    const n = Number(value);
    if (!n) return "None";
    return n > 0 ? "Success" : "Error";
  },

  formatStorageTransactionType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Receipt", "Entrada");
    m.set("Shipment", "Saída");
    m.set("TechnicalLoss", "Quebra Técnica");
    m.set("SalesShipment", "Venda");
    m.set("SalesShipmentReturn", "Dev.Venda");
    m.set("Purchase", "Compra");
    m.set("PurchaseReturn", "Dev.Compra");
    m.set("PurchaseQtyComplement", "Compl.Qtd.");
    m.set("PurchasePriceComplement", "Compl.Preço");
    m.set("WarehouseLoss", "Perda Armazém");
    m.set("WarehouseGain", "Sobra Armazém");
    // Romaneio 15 (GAC-1181): entrada do transbordo em armazém de TERCEIRO.
    m.set("TransshipmentReceipt", "Entrada em Transbordo");
    m.set("PurchaseDischargeLoss", "Quebra Descarga");
    m.set("PurchaseDischargeGain", "Sobra Descarga");
    // GAC-1213: mercadoria perdida no trajeto, baixada do armazém de origem sem NF-e de entrada.
    m.set("TransitLoss", "Quebra de trajeto");

    return m.get(value);
  },

  formatStorageTransactionStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "Pendente");
    m.set("Confirmed", "Confirmado");
    m.set("Cancelled", "Cancelado");
    m.set("Invoiced", "Faturado");
    // Returned faltava: a devolução deixava a célula em branco.
    m.set("Returned", "Devolvido");
    
    return m.get(value);
  },

  stateStorageTransactionStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "None");
    m.set("Confirmed", "Information");
    m.set("Invoiced", "Success");
    m.set("Cancelled", "Error");
    m.set("Returned", "Warning");
    
    return m.get(value);
  },

  /**
   * Situacao da Entrada em Armazenagem. O enum so tem Confirmed/Cancelled, mas o termo da tela
   * e ESTORNO: a acao chama "Estornar" e a auditoria grava "Estornado por/em". Feminino porque
   * concorda com "entrada".
   */
  formatStorageEntryTransactionStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Confirmed", "Confirmada");
    m.set("Cancelled", "Estornada");

    return m.get(value);
  },

  stateStorageEntryTransactionStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Confirmed", "Success");
    m.set("Cancelled", "Error");

    return m.get(value);
  },

  /**
   * `isInTransfer` (GAC-1176, `ShipmentLoad.IsInTransfer`): a parada em aberto é uma TRANSFERÊNCIA
   * entre armazéns de terceiros. A situação é a mesma do transbordo (InTransshipment) — só o
   * rótulo muda, para o usuário ler o processo que ele está fazendo.
   */
  formatShipmentLoadStatus: (value: string, isInTransfer?: boolean) => {
    if (value === "InTransshipment" && isInTransfer === true) return "Em Transferência";

    const m = new Map<string, string>();
    m.set("Planned", "Planejada");
    m.set("Open", "Carregada");
    m.set("PartiallyInvoiced", "Faturada Parcial");
    m.set("Invoiced", "Faturada");
    m.set("Cancelled", "Cancelada");
    m.set("Returned", "Devolvida");
    m.set("Completed", "Concluída");
    // GAC-1181: descarregada num armazém intermediário, aguardando a saída do transbordo.
    m.set("InTransshipment", "Em Transbordo");
    // GAC-1171 (melhorias): faturada e marcada à mão como descarregada no destino.
    m.set("Discharged", "Descarregada");
    // Spec 2026-10-09: recusa registrada na filial com NF-e, aguardando as NF-e de entrada.
    m.set("RefusalPending", "Recusa aguardando NF-e");
    // GAC-1213: mercadoria perdida no trajeto (avaria, sinistro, roubo); encerra a carga.
    m.set("TransitLoss", "Quebra de trajeto");
    // GAC-1226: NF emitida antes da expedição, nada expedido ainda.
    m.set("AdvanceInvoiced", "Faturada antecipada");

    return m.get(value);
  },

  /**
   * Natureza da carga (GAC-1175). Normal e a expedicao de sempre; Remocao e a carga que traz
   * mercadoria de um armazem para a armazenagem propria e nao fatura.
   */
  formatShipmentLoadType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Normal", "Normal");
    m.set("Removal", "Remoção");

    return m.get(value);
  },

  stateShipmentLoadStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Planned", "None");
    m.set("Open", "Information");
    m.set("PartiallyInvoiced", "Warning");
    m.set("Invoiced", "Success");
    m.set("Cancelled", "Error");
    // Warning, e não Error: devolver ao armazém é um encerramento legítimo, não uma falha — mas
    // precisa saltar aos olhos na lista, porque a mercadoria mudou de lugar.
    m.set("Returned", "Warning");
    // A remocao concluida e um encerramento bem-sucedido, como a carga faturada.
    m.set("Completed", "Success");
    // GAC-1181: mercadoria fora da carga, no armazém intermediário — chama atenção como a
    // devolução, mas não é encerramento: a carga ainda vai receber a saída do transbordo.
    m.set("InTransshipment", "Warning");
    // GAC-1171 (melhorias): Information, e não Success, para não se confundir com Faturada na
    // lista. A Concluída (Success) é o fecho, e a Descarregada é o passo intermediário.
    m.set("Discharged", "Information");
    // Error: a carga está travada até emitir as NF-e ou cancelar a recusa.
    m.set("RefusalPending", "Error");
    // GAC-1213: perda de mercadoria — Error, não Warning, porque é prejuízo e não só mudança de lugar.
    m.set("TransitLoss", "Error");
    // GAC-1226: Information, como a Carregada: a NF existe, mas a mercadoria ainda não saiu.
    m.set("AdvanceInvoiced", "Information");

    return m.get(value);
  },

  /** Tipo de quebra de trajeto (GAC-1213); vazio quando a carga/romaneio não é uma quebra. */
  /** Romaneio de quebra guarda só o armazém de origem da carga: não é destino, então fica em branco. */
  formatRefusalReturnWarehouse: (transactionType: string, code: string, name: string): string =>
    transactionType === "TransitLoss" ? "" : `(${code}) ${name}`,

  formatTransitLossReason: (value: string): string => {
    const m = new Map<string, string>();
    m.set("Damage", "Avaria / mercadoria derrubada");
    m.set("Accident", "Sinistro");
    m.set("Theft", "Roubo de carga");
    m.set("Other", "Outros");

    return m.get(value) ?? "";
  },

  formatShipmentLoadMovementType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Assembled", "Carga Montada");
    m.set("Billed", "Faturamento");
    m.set("BillingCancelled", "Faturamento Cancelado");
    m.set("ReturnRequested", "Devolução Solicitada");
    m.set("Returned", "Devolução Confirmada");
    m.set("ReturnReversed", "Devolução Estornada");
    m.set("BillingDeleted", "Faturamento Excluído");
    m.set("Cancelled", "Carga Cancelada");
    m.set("Planned", "Carga Planejada");
    m.set("TransactionsAttached", "Romaneios Vinculados");
    m.set("TransactionsDetached", "Romaneios Desvinculados");
    m.set("Updated", "Dados Alterados");
    m.set("Refused", "Recusa Registrada");
    m.set("ReturnedToWarehouse", "Devolvida ao Armazém");
    m.set("ReleaseChanged", "Troca de Liberação");
    m.set("Completed", "Carga Concluída");
    m.set("Reopened", "Carga Reaberta");
    m.set("StorageEntriesAttached", "Entradas Vinculadas");
    m.set("StorageEntriesDetached", "Entradas Desvinculadas");
    m.set("TransshipmentStarted", "Transbordo Iniciado");
    m.set("TransshipmentEntered", "Entrada do Transbordo Registrada");
    m.set("TransshipmentReversed", "Transbordo Estornado");
    m.set("Discharged", "Carga Descarregada");
    m.set("DischargeUndone", "Descarregada Desfeita");
    m.set("RefusalCancelled", "Recusa Cancelada");
    m.set("TransitLoss", "Quebra de trajeto");
    // GAC-1176: transferência entre armazéns de terceiros — a carga encerra sem faturamento.
    m.set("TransferCompleted", "Transferência Concluída");
    m.set("TransferReopened", "Transferência Reaberta");

    return m.get(value);
  },

  /**
   * Tipo da parada (GAC-1176): Transbordo recarrega e segue viagem; Transferência termina no
   * armazém de terceiro. Linha anterior ao chamado não tem o campo e é Transbordo.
   */
  formatTransshipmentType: (value: string) => (value === "Transfer" ? "Transferência" : "Transbordo"),

  /**
   * De onde o transbordo (GAC-1181) nasceu: Planejado sai da origem já sabendo que vai passar
   * por um armazém intermediário; Recusa nasce de uma carga faturada e devolvida (Task 8).
   */
  formatTransshipmentOrigin: (value: string) => {
    const m = new Map<string, string>();
    m.set("Planned", "Planejado");
    m.set("Refusal", "Recusa");

    return m.get(value);
  },

  /**
   * Situação do transbordo (GAC-1181, quatro estados desde a fase 2/Task 10). Sem entrada
   * registrada, "Aguardando entrada".
   *
   * Com entrada registrada, a ORDEM importa:
   * 1. `linkedTransshipmentKeys` inclui esta chave → "Concluído". É o array de chaves de
   *    transbordo cuja Expedição de venda (`SalesShipment`, o 7) já foi vinculada, montado por
   *    `BaseController#refreshTransshipmentLinkage` a partir da coleção `Transactions`,
   *    restringindo por `TransactionType eq 'SalesShipment'` — o MESMO
   *    `ShipmentLoadTransshipmentKey` também alcança a entrada e (fase 2) a saída do lote, que
   *    NÃO concluem o transbordo, por isso o filtro de tipo. Verificado ANTES do item 2 porque a
   *    saída do lote continua vinculada (item 2) mesmo depois de a Expedição concluir o
   *    transbordo.
   * 2. Senão, `lotExitStorageTransactionKey` preenchido → "Aguardando expedição": a saída do
   *    LOTE (armazém PRÓPRIO, `ShipmentLoadTransshipment.LotExitStorageTransactionKey`, Task 10)
   *    já foi vinculada e emitiu a liberação, mas a Expedição de Grãos ainda não — a carga NÃO é
   *    faturável neste estado, por desenho. Em armazém de TERCEIRO este campo nunca é
   *    preenchido: lá a "saída" É a própria Expedição, vinculada direto pelo item 1.
   * 3. Senão, "Aguardando saída".
   *
   * GAC-1176 — transferência entre armazéns de terceiros: `finalDestinationAt` preenchido é
   * "Transferência concluída" (a carga terminou aqui, sem saída). E a linha do tipo `Transfer`
   * com entrada registrada lê "Aguardando conclusão", não "Aguardando saída": ela não tem saída.
   */
  formatTransshipmentStatus: (
    entryStorageTransactionKey: string,
    lotExitStorageTransactionKey: string,
    key: string,
    linkedTransshipmentKeys: string[],
    finalDestinationAt?: string,
    type?: string
  ) => {
    if (!entryStorageTransactionKey) return "Aguardando entrada";
    if (finalDestinationAt) return "Transferência concluída";
    if ((linkedTransshipmentKeys ?? []).includes(key)) return "Concluído";
    if (type === "Transfer") return "Aguardando conclusão";
    if (lotExitStorageTransactionKey) return "Aguardando expedição";
    return "Aguardando saída";
  },

  /**
   * Etapa do romaneio dentro da carga (GAC-1181, Task 11): sem `ShipmentLoadTransshipmentKey` o
   * romaneio é a saída de ORIGEM; com ele, é a saída de um transbordo — o texto pronto (sequência
   * + armazém) vem de `lookup` (chave do transbordo → texto), montado por
   * `BaseController#refreshTransshipmentLinkage`.
   */
  formatShipmentLoadTransactionStage: (
    transshipmentKey: string, lookup: Record<string, string>
  ) => (transshipmentKey ? ((lookup ?? {})[transshipmentKey] ?? "Transbordo") : "Origem"),

  /**
   * Grid de romaneios da carga de Remoção (GAC-1175): o Recebimento vinculado costuma ser a
   * perna de armazenagem de uma Entrada em Armazenagem, e o romaneio que interessa ao usuário é
   * o PAR dela — o de compra (8), que baixou o contrato. `legs` é o lookup chave do Recebimento →
   * perna de compra, montado por `BaseController#refreshRemovalPurchaseLegs`. Sem par (Recebimento
   * avulso, ou carga Normal, onde o lookup fica vazio) a célula mostra o valor da própria linha.
   */
  pickRemovalPurchaseLeg: (
    key: string, legs: Record<string, Record<string, unknown>>, field: string, own: unknown
  ): unknown => (legs?.[key]?.[field] ?? own),

  formatRemovalLegStatus: (key: string, legs: Record<string, Record<string, unknown>>, own: string) =>
    formatter.formatStorageTransactionStatus(formatter.pickRemovalPurchaseLeg(key, legs, "TransactionStatus", own) as string),

  stateRemovalLegStatus: (key: string, legs: Record<string, Record<string, unknown>>, own: string) =>
    formatter.stateStorageTransactionStatus(formatter.pickRemovalPurchaseLeg(key, legs, "TransactionStatus", own) as string),

  /** "(código) nome" de Armazém (`prefix` "Warehouse") ou Fornecedor ("Card"), do par de compra se houver. */
  formatRemovalLegCodeAndName: (
    key: string, legs: Record<string, Record<string, unknown>>, prefix: string, ownCode: string, ownName: string
  ) => {
    const leg = legs?.[key];
    // Carga Normal só traz o Code da Compra no lookup: sem o campo, fica o da própria linha.
    return leg && leg[`${prefix}Code`] !== undefined
      ? formatter.formatCodeAndName(leg[`${prefix}Code`] as string, leg[`${prefix}Name`] as string)
      : formatter.formatCodeAndName(ownCode, ownName);
  },

  formatRemovalLegDate:(key: string, legs: Record<string, Record<string, unknown>>, own: string) =>
    formatter.formatDate(formatter.pickRemovalPurchaseLeg(key, legs, "TransactionDate", own) as string),

  /**
   * Rótulo padrão de um transbordo (GAC-1181, Task 11): "Transbordo N — armazém (X) Nome".
   * Extraído porque o mesmo texto era montado em dois lugares (o Select "Vincular como" da
   * página `Attach` e o `lookup` de `BaseController#refreshTransshipmentLinkage`) — uma mudança
   * futura de formato só precisa mexer aqui.
   */
  formatTransshipmentLabel: (
    transshipment: { Sequence?: number; WarehouseCode?: string; WarehouseName?: string; Type?: string }
  ) => (
    `${formatter.formatTransshipmentType(transshipment.Type)} ${transshipment.Sequence ?? ""} — armazém (${transshipment.WarehouseCode ?? ""}) ${transshipment.WarehouseName ?? ""}`
  ),

  /**
   * Rótulo do campo no log de alterações da carga. O backend grava o código
   * (ShipmentLoadChangeLogFields), não o texto - a tradução é aqui para não travar o i18n.
   * Código desconhecido cai para ele mesmo: linha antiga nunca fica em branco.
   */
  formatShipmentLoadChangeLogField: (value: string) => {
    const m = new Map<string, string>();
    // Singular: e a colecao de comentarios (CommentEntries). Nao confundir com "Comments"
    // abaixo, que e a observacao do cabecalho.
    m.set("Comment", "Comentário");
    m.set("PlannedPurchaseContract", "Contrato de compra planejado");
    m.set("PlannedSalesContract", "Contrato de venda planejado");
    m.set("Comments", "Observações");
    m.set("LoadDate", "Data");
    m.set("TruckCode", "Veículo");
    m.set("TruckDriver", "Motorista");
    m.set("Carrier", "Transportadora");
    m.set("CardCode", "Cliente");
    m.set("Warehouse", "Armazém");
    m.set("Item", "Produto");
    m.set("UnitOfMeasure", "Unidade");
    m.set("Branch", "Filial");
    m.set("HasExcess", "Excesso");
    m.set("FreightPrice", "Valor do frete");
    m.set("Status", "Situação");
    m.set("CancellationReason", "Motivo do cancelamento");
    m.set("LoadType", "Tipo de carga");
    // GAC-1226 §8: aviso de NF cancelada no SAP, dispensado pelo usuário (o valor antigo é o texto do aviso).
    m.set("FiscalAlert", "Aviso fiscal");

    return m.get(value) ?? value;
  },

  formatOwnershipTransferStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Open", "Em Aberto");
    m.set("Closed", "Encerrado");
    m.set("Cancelled", "Cancelado");
    
    return m.get(value);
  },

  stateOwnershipTransferStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Open", "None");
    m.set("Closed", "Information");
    m.set("Cancelled", "Error");

    return m.get(value);
  },

  formatWarehouseReconciliationStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Draft", "Rascunho");
    m.set("InApproval", "Em aprovação");
    m.set("Approved", "Aprovada");
    m.set("Rejected", "Rejeitada");
    m.set("Cancelled", "Cancelada");

    return m.get(value);
  },

  stateWarehouseReconciliationStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Draft", "None");
    m.set("InApproval", "Warning");
    m.set("Approved", "Success");
    m.set("Rejected", "Error");
    m.set("Cancelled", "Error");

    return m.get(value);
  },

  /** Diferença negativa = Perda, positiva = Sobra. Aceita número ou string (JSON model/OData). */
  formatWarehouseReconciliationDirection: (difference: number | string) => {
    const n = Number(difference);
    if (!difference && difference !== 0) return "";
    if (n < 0) return "Perda";
    if (n > 0) return "Sobra";
    return "Sem diferença";
  },

  stateWarehouseReconciliationDirection: (difference: number | string) => {
    const n = Number(difference);
    if (n < 0) return "Error";
    if (n > 0) return "Success";
    return "None";
  },

  /** Frase da distribuição da perda na tela de Conferência de Saldo, com números em pt-BR (3 casas). */
  formatLossDistributionInfo: (distributed: number | string, loss: number | string, isGain?: boolean): string => {
    const fmt = (n: number | string) =>
      Number(n ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

    if (isGain) {
      return `Distribuído ${fmt(distributed)} de ${fmt(loss)}. A soma precisa fechar com a sobra ` +
        `para enviar à aprovação. A aprovação cria, em cada contrato escolhido, uma liberação de Sobra ` +
        `que embarca pela Expedição de Grãos sem debitar o contrato.`;
    }

    return `Distribuído ${fmt(distributed)} de ${fmt(loss)}. A soma precisa fechar com a perda ` +
      `para enviar à aprovação. Liberação pausada ou sem saldo hoje não recebe perda.`;
  },

  formatShipmentReleaseStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "Pendente");
    m.set("Actived", "Ativo");
    m.set("Completed", "Finalizado");
    m.set("Cancelled", "Cancelado");
    m.set("Paused", "Pausado")

    return m.get(value);
  },

  stateShipmentReleaseStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "None");
    m.set("Actived", "Success");
    m.set("Completed", "Information");
    m.set("Cancelled", "Error");
    m.set("Paused", "Information");

    return m.get(value);
  },

  formatSalesInvoiceStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "Pendente");
    m.set("Confirmed", "Confirmada");
    m.set("Cancelled", "Cancelada");
    m.set("Returned", "Retornada");
    
    return m.get(value);
  },

  /** Situação da NF-e STANDALONE. "None" (nunca emitida) fica em branco. */
  formatNfeStatus: (value: string): string => nfeStatusText(value),

  /** Situação da NF-e conforme o modo: no SAPB1 "em processamento" é a espera pelo add-on do SAP. */
  formatNfeStatusForMode: (value: string, sapMode: boolean): string => {
    return value === "Processing" ? nfeProcessingText(sapMode === true) : formatter.formatNfeStatus(value);
  },

  /**
   * Situação da NF-e na lista de documentos de saída: a devolução marcada para nota mostra o estado da nota (GAC-1226:
   * "Nota pendente", "Nota do cliente informada"...); os demais documentos seguem `formatNfeStatus`. Booleano com
   * targetType any: o valor cru do modelo.
   */
  formatSalesInvoiceNfeStatus: (nfeStatus: string, isNfeReturn: boolean, invoiceStatus: string,
    issuedByThirdParty: boolean, sapMode?: boolean): string => {
    const state = salesReturnTaxDocumentState({
      NfeStatus: nfeStatus, IsNfeReturn: isNfeReturn, InvoiceStatus: invoiceStatus, TaxDocumentIssuedByThirdParty: issuedByThirdParty,
    });
    return state === "NotTracked"
      ? formatter.formatNfeStatus(nfeStatus)
      : salesReturnTaxDocumentLabel({
        NfeStatus: nfeStatus, IsNfeReturn: isNfeReturn, InvoiceStatus: invoiceStatus,
        TaxDocumentIssuedByThirdParty: issuedByThirdParty,
      }, sapMode);
  },

  /** Cor da coluna acima, pela mesma regra. */
  stateSalesInvoiceNfeStatus: (nfeStatus: string, isNfeReturn: boolean, invoiceStatus: string,
    issuedByThirdParty: boolean): string => {
    const state = salesReturnTaxDocumentState({
      NfeStatus: nfeStatus, IsNfeReturn: isNfeReturn, InvoiceStatus: invoiceStatus, TaxDocumentIssuedByThirdParty: issuedByThirdParty,
    });
    return state === "NotTracked"
      ? formatter.stateNfeStatus(nfeStatus)
      : salesReturnTaxDocumentLabelState({
        NfeStatus: nfeStatus, IsNfeReturn: isNfeReturn, InvoiceStatus: invoiceStatus,
        TaxDocumentIssuedByThirdParty: issuedByThirdParty,
      });
  },

  /**
   * Situação da nota da devolução (vazio quando o documento não é devolução acompanhada pela nota, e na devolução ainda
   * Pendente — revisão final A-M6): regra em `salesReturnTaxDocumentLabel`.
   */
  formatSalesReturnTaxDocument: (isNfeReturn: boolean, invoiceStatus: string, nfeStatus: string,
    issuedByThirdParty: boolean, sapMode?: boolean): string => {
    return salesReturnTaxDocumentLabel({
      IsNfeReturn: isNfeReturn, InvoiceStatus: invoiceStatus, NfeStatus: nfeStatus, TaxDocumentIssuedByThirdParty: issuedByThirdParty,
    }, sapMode);
  },

  stateSalesReturnTaxDocument: (isNfeReturn: boolean, invoiceStatus: string, nfeStatus: string,
    issuedByThirdParty: boolean): string => {
    return salesReturnTaxDocumentLabelState({
      IsNfeReturn: isNfeReturn, InvoiceStatus: invoiceStatus, NfeStatus: nfeStatus, TaxDocumentIssuedByThirdParty: issuedByThirdParty,
    });
  },

  /** "Nota / Série" (vazio sem nota; teste no navegador N5). */
  formatTaxDocumentNumberSeries: (number: string, series: string): string => taxDocumentNumberSeriesText(number, series),

  stateNfeStatus: (value: string): string => nfeStatusState(value),

  stateSalesInvoiceStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "None");
    m.set("Confirmed", "Success");
    m.set("Cancelled", "Error");
    m.set("Returned", "Warning");

    return m.get(value);
  },

  /**
   * GAC-1171 (rateio): uma parcela do ticket na aba Descargas — "000100 (20.000,000)". Nota ainda
   * sem número aparece como "(sem número)". Edm.Decimal chega como string.
   */
  formatDischargeShare: (invoiceNumber: string, quantity: number | string): string =>
    `${invoiceNumber || "(sem número)"} (${Number(quantity ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })})`,

  /** GAC-1171 (rateio): nota Confirmada com parte dela devolvida — o selo "Dev. parcial". */
  isPartiallyReturned: (status: string, returnedQuantity: number | string): boolean =>
    status === "Confirmed" && Number(returnedQuantity ?? 0) > 0,

  /** Texto do selo no cabeçalho do documento: quanto voltou. */
  formatPartialReturn: (returnedQuantity: number | string): string =>
    `Devolução parcial: ${Number(returnedQuantity ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}`,

  /**
   * Diferença entre um peso apurado (ticket ou Conferência) e o Peso Efetivo do documento (GAC-1195),
   * com sinal: negativa quando chegou menos do que seguiu.
   */
  formatQuantityDifference: (value: number | string, effective: number | string): string => {
    const diff = Number(value ?? 0) - Number(effective ?? 0);
    const text = Math.abs(diff).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    return diff < -0.0005 ? `-${text}` : text;
  },

  /** Documento físico da carga (entrega ou devolução): falso só para Complemento e Devolução fiscal (GAC-1226). */
  isPhysicalInvoice: (value: string) => !isFiscalOnlyInvoice(value),

  /** Complemento ou Devolução fiscal (GAC-1226): o inverso de `isPhysicalInvoice`, para o que só esses documentos mostram. */
  isAdjustmentInvoice: (value: string) => isFiscalOnlyInvoice(value),

  formatSalesInvoiceType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Normal", "Normal");
    m.set("Return", "Retorno");
    m.set("IcmsComplement", "Complemento de ICMS");
    m.set("Complement", "Complemento");
    m.set("FiscalReturn", "Devolução fiscal");
    
    return m.get(value);
  },

  formatCardType: (value: string) => {
    const m = new Map<string, string>();
    m.set("C", "Cliente");
    m.set("S", "Fornecedor");
    
    return m.get(value);
  },

  formatTransactionCode: (value: string) => {
    const m = new Map<string, string>();
    m.set("PurchaseContract", "Contrato de Compra");
    m.set("WeighingTicket", "Ticket de Pesagem");
    m.set("StorageAddress", "Lote de Armazenagem");
    m.set("StorageTransaction", "Romaneio");
    m.set("ShippingOrder", "Ordem de Carregamento");
    m.set("SalesContract", "Contrato de Venda");
    m.set("SalesInvoice", "Documento de Saída");
    m.set("OwnershipTransfer", "Transferencia Propriedade");
    m.set("StorageInvoice", "Fatura de Serviço");
    m.set("ShipmentLoad", "Carga");
    m.set("FinancialDocument", "Financeiro");
    m.set("WarehouseReconciliation", "Conferência de Saldo");
    m.set("PurchaseInvoice", "Documento de Entrada");
    m.set("Customer", "Cliente");
    m.set("Supplier", "Fornecedor");
    m.set("Item", "Produto");
    
    return m.get(value);
  },

   formatStorageInvoiceStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Open", "Aberta");
    m.set("PartiallyInvoiced", "Faturada parcial");
    m.set("Invoiced", "Faturada");
    m.set("Paid", "Paga");
    m.set("Cancelled", "Cancelada");
    
    return m.get(value);
  },

  stateStorageInvoiceStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Open", "Information");
    m.set("PartiallyInvoiced", "Warning");
    m.set("Invoiced", "Indication05");
    m.set("Paid", "Success");
    m.set("Cancelled", "None");
    
    return m.get(value);
  },

  /** Faturamento da fatura de armazenagem: valor em pt-BR com 2 casas. */
  formatAmount2: (value: number | string) =>
    value === null || value === undefined || value === ""
      ? ""
      : Number(value).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),

  /** Data ISO (yyyy-MM-ddTHH:mm...) para dd/MM/yyyy, sem conversão de fuso. */
  formatIsoDate: (value: string) => {
    if (!value) return "";
    const [y, m, d] = String(value).substring(0, 10).split("-");
    return d + "/" + m + "/" + y;
  },

  formatBillingInvoiceStatus: (value: string) =>
    ({ Pending: "Pendente", Confirmed: "Confirmado", Cancelled: "Cancelado", Returned: "Retornado" } as Record<string, string>)[value] ?? value,

  formatBillingReceivableStatus: (value: string) =>
    ({ Open: "Em aberto", PartiallySettled: "Baixado parcial", Settled: "Baixado", Canceled: "Cancelado" } as Record<string, string>)[value] ?? value,

  formatWeighTicketStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Waiting", "Aguardando");
    m.set("Processing", "Em Processo");
    m.set("Complete", "Completo");
    m.set("Cancelled", "Cancelado");
    
    return m.get(value);
  },

  stateWeighTicketStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Waiting"   , "None");
    m.set("Cancelled" , "Error");
    m.set("Complete"  , "Success");
    m.set("Processing", "Information");

    return m.get(value);
  },

  /**
   * Rótulo do campo no log de alterações do contrato. O backend grava o código
   * (ContractChangeLogFields), não o texto - a tradução é aqui para não travar o i18n.
   * Código desconhecido cai para ele mesmo: linha antiga nunca fica em branco.
   */
  formatContractChangeLogField: (value: string) => {
    const m = new Map<string, string>();
    m.set("DeliveryLocation", "Local de entrega");
    m.set("Attachment", "Anexo");
    m.set("PriceFixation", "Fixação de preço");
    m.set("Washout", "Washout");
    // Singular: é a coleção de comentários do Detail (CommentEntries). Não confundir com
    // "Comments" abaixo, que é a observação do cabeçalho.
    m.set("Comment", "Comentário");
    m.set("PlannedPurchaseContract", "Contrato de compra planejado");
    m.set("PlannedSalesContract", "Contrato de venda planejado");
    // Legado: a observação já foi editável depois de aprovada e deixou linhas gravadas.
    // Hoje ela só muda em rascunho, mas as linhas antigas precisam continuar legíveis.
    m.set("Comments", "Observação");

    // Conferência de entregas: linhas de LOG DE ITEM (SalesInvoiceItemKey preenchido).
    m.set("DeliveredQuantity", "Qtd. entregue");
    m.set("QuantityLoss", "Desconto");
    m.set("DeliveryStatus", "Situação da entrega");

    m.set("SignatureStatus", "Situação da assinatura");
    m.set("PaymentReleaseStatus", "Situação da liberação de pagamento");
    m.set("DepartmentRelease", "Liberação de departamento");
    m.set("EarlyPaymentAuthorized", "Antecipação Liberada pela Diretoria");
    m.set("IsBarter", "Barter");
    m.set("IsOnWheels", "Sobre rodas");

    // Documento de saída: operação sem nota fiscal (GAC-1174).
    m.set("WithoutTaxDocument", "Operação sem nota fiscal");

    // Devolução: NF de devolução do SAP vinculada/desvinculada (GAC-1226).
    m.set("SapReturnInvoice", "NF de devolução do SAP");

    return m.get(value) ?? value;
  },

  // ---------------------------------------------------------------------------
  // Cadastros de centro de custo e conta contábil
  // ---------------------------------------------------------------------------

  /**
   * Para colunas booleanas. Diferente de formatYesNo, que recebe o "Y"/"N" do SAP.
   *
   * Aceita string porque sem targetType: 'any' no binding o UI5 converte o Edm.Boolean
   * para texto antes de chamar o formatter — e aí "false" é truthy e toda linha vira "Sim".
   */
  /** Tipo da natureza de operação. Vazio em SAPB1 (o OUSG não tem tipo). */
  formatUsageDirection: (value: string) => {
    if (value === "Incoming") return "Entrada";
    if (value === "Outgoing") return "Saída";
    return "";
  },

  formatBooleanYesNo: (value: boolean | string) =>
    (typeof value === "string" ? value.toLowerCase() === "true" : !!value) ? "Sim" : "Não",

  /**
   * Vem vazio em modo SAPB1: o SAP não classifica a conta nestes quatro grupos.
   */
  formatLedgerAccountType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Asset", "Ativo");
    m.set("Liability", "Passivo");
    m.set("Revenue", "Receita");
    m.set("Expense", "Despesa");
    m.set("Equity", "Patrimônio Líquido");

    return m.get(value) ?? "";
  },

  formatLedgerAccountNature: (value: string) =>
    value === "Debit" ? "Devedora" : value === "Credit" ? "Credora" : "",

  // ---------------------------------------------------------------------------
  // Natureza de operação
  // ---------------------------------------------------------------------------

  /**
   * Efeito da natureza sobre o SALDO FÍSICO do contrato de venda.
   */
  formatContractBalanceEffect: (value: string) => {
    const m = new Map<string, string>();
    m.set("None", "Não altera");
    m.set("Consume", "Consome saldo");
    m.set("Restore", "Devolve saldo");

    return m.get(value) ?? "";
  },

  // ---------------------------------------------------------------------------
  // Documento de entrada
  // ---------------------------------------------------------------------------

  /**
   * Tipo do documento de entrada. Só dois: compra de mercadoria, venda futura e remessa são
   * NATUREZAS DE OPERAÇÃO, não tipos.
   */
  formatPurchaseInvoiceType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Normal", "Normal");
    m.set("Return", "Devolução");
    m.set("ValueComplement", "Complemento de valor");
    m.set("IcmsComplement", "Complemento de ICMS");

    return m.get(value) ?? "";
  },

  /** Tipo de documento do documento de entrada: NF-e, CT-e (frete) ou outro (serviço, papel/talão). */
  formatTaxDocumentKind: (value: string) => {
    const m = new Map<string, string>();
    m.set("Nfe", "NF-e");
    m.set("Cte", "CT-e");
    m.set("Other", "Outro");
    m.set("Nfse", "NFS");

    return m.get(value) ?? "";
  },

  formatPurchaseInvoiceIssuerType: (value: string) => {
    const m = new Map<string, string>();
    m.set("ThirdParty", "De terceiro");
    m.set("Own", "Própria");

    return m.get(value) ?? "";
  },

  formatPurchaseInvoiceStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "Pendente");
    m.set("Confirmed", "Confirmado");
    m.set("Cancelled", "Cancelado");
    m.set("Returned", "Devolvido");

    return m.get(value) ?? "";
  },

  statePurchaseInvoiceStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Confirmed", "Success");
    m.set("Cancelled", "Error");
    m.set("Returned", "Warning");

    return m.get(value) ?? "None";
  },

  /**
   * Diferença entre o devolvido e a quebra apurada.
   *
   * Zero é o caso em que fiscal e físico batem. Diferente de zero só ALERTA — arredondamento
   * e devolução parcial são legítimos, e quem decide é o usuário.
   */
  stateInvoiceDifference: (value: number | string) => {
    const difference = Number(value ?? 0);

    return !isNaN(difference) && difference === 0 ? "Success" : "Warning";
  },

  /**
   * Saldo do contrato na escolha do documento de saída.
   *
   * A lista NÃO filtra por saldo (complemento de preço e ajuste de quebra atendem contrato já
   * entregue), então o estado é o que separa o que ainda tem saldo do que não tem.
   */
  stateContractBalance: (value: number | string) => {
    const balance = Number(value ?? 0);

    return !isNaN(balance) && balance > 0 ? "Success" : "Warning";
  },

  /**
   * Natureza sem efeito configurado é bloqueada no documento — o alerta é para o usuário ver
   * o que falta antes de tentar usá-la.
   */
  stateConfiguredEffects: (value: boolean | string) =>
    (typeof value === "string" ? value.toLowerCase() === "true" : !!value)
      ? "Success"
      : "Warning",

  /**
   * Efeito da natureza sobre o VALOR apurado do contrato (diferença de preço).
   */
  formatContractValueEffect: (value: string) => {
    const m = new Map<string, string>();
    m.set("None", "Não altera");
    m.set("Add", "Soma ao apurado");
    m.set("Subtract", "Subtrai do apurado");

    return m.get(value) ?? "";
  },

  // ---------------------------------------------------------------------------
  // Notificação por WhatsApp
  // ---------------------------------------------------------------------------

  formatActive: (value: boolean) => (value ? "Ativo" : "Inativo"),

  stateActive: (value: boolean) => (value ? "Success" : "None"),

  /**
   * Curto de propósito ("Compra"/"Venda"): a coluna já se chama Tipo e está numa tela de
   * contratos, então "Contrato de" só empurrava as colunas seguintes para fora da tela.
   * O texto longo, esse sim, aparece no cabeçalho da mensagem de WhatsApp (backend).
   */
  formatNotificationDocumentType: (value: string) => {
    const m = new Map<string, string>();
    m.set("PurchaseContract", "Compra");
    m.set("SalesContract", "Venda");

    return m.get(value) ?? value;
  },

  /**
   * Evento que originou a notificação. O backend grava o enum; a tradução fica aqui, como
   * no resto do projeto. Valor desconhecido cai para ele mesmo, para que uma linha antiga
   * nunca apareça em branco.
   */
  formatNotificationEventType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Created", "Incluído");
    m.set("HeaderUpdated", "Alterado");
    m.set("SentForApproval", "Enviado para aprovação");
    m.set("Approved", "Aprovado");
    m.set("Rejected", "Rejeitado");
    m.set("Canceled", "Cancelado");
    m.set("Closed", "Encerrado");
    m.set("Reopened", "Reaberto");
    m.set("ApprovalWithdrawn", "Aprovação retirada");
    m.set("PriceFixationCreated", "Fixação de preço incluída");
    m.set("PriceFixationApproved", "Fixação de preço aprovada");
    m.set("PriceFixationRejected", "Fixação de preço rejeitada");
    // Estornada, não cancelada: a fixação volta para "Em aprovação".
    m.set("PriceFixationReversed", "Fixação de preço estornada");
    m.set("WashoutCreated", "Washout incluído");
    m.set("WashoutApproved", "Washout aprovado");
    m.set("WashoutRejected", "Washout rejeitado");
    m.set("WashoutReversed", "Washout estornado");

    return m.get(value) ?? value;
  },

  formatNotificationOutboxStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "Pendente");
    m.set("Sent", "Enviada");
    m.set("PartiallySent", "Enviada parcialmente");
    m.set("Failed", "Falhou");
    // Ignorada não é erro: ou nenhum grupo assinava o evento, ou o envio está desligado.
    m.set("Skipped", "Ignorada");

    return m.get(value) ?? value;
  },

  stateNotificationOutboxStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Pending", "Information");
    m.set("Sent", "Success");
    m.set("PartiallySent", "Warning");
    m.set("Failed", "Error");
    m.set("Skipped", "None");

    return m.get(value) ?? "None";
  },

  formatNotificationDeliveryStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Sent", "Enviado");
    m.set("Failed", "Falhou");
    m.set("Skipped", "Ignorado");

    return m.get(value) ?? value;
  },

  stateNotificationDeliveryStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Sent", "Success");
    m.set("Failed", "Error");
    m.set("Skipped", "None");

    return m.get(value) ?? "None";
  },

  /**
   * Iniciais para o avatar: primeira letra do primeiro e do último nome.
   *
   * Partículas ("da", "de", "dos"...) são ignoradas - "João da Silva" precisa render "JS", e não
   * "JD". O `Avatar` do UI5 aceita no máximo duas letras.
   */
  formatInitials: (fullName?: string): string => {
    const particles = ["da", "de", "do", "das", "dos", "e"];

    const parts = (fullName ?? "")
      .trim()
      .split(/\s+/)
      .filter(part => part.length > 0 && !particles.includes(part.toLowerCase()));

    if (parts.length === 0) {
      return "";
    }

    const first = parts[0].charAt(0);
    const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : "";

    return (first + last).toUpperCase();
  },

  /**
   * Preço unitário do diálogo de faturamento: mostra o preço na UoM comercial do item quando
   * configurada (`CommercialPrice`), senão cai pro preço em KG (`price`) — nunca fica em branco.
   */
  formatCommercialOrKgPrice: (
    commercialPrice?: string | number,
    price?: string | number,
  ): string => {
    const raw = commercialPrice ?? price;
    if (raw == null) return "";

    const num = typeof raw === "string" ? parseFloat(raw) : raw;
    if (isNaN(num)) return "";

    return num.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
  },

  /** Acompanha `formatCommercialOrKgPrice`: a UoM do valor exibido. */
  formatCommercialOrKgUnit: (
    commercialUnitOfMeasureCode?: string,
    unitOfMeasureCode?: string,
  ): string => {
    return commercialUnitOfMeasureCode ?? unitOfMeasureCode ?? "";
  },

  formatFinancialDirection: (value: string) => {
    const m = new Map<string, string>();
    m.set("Payable", "A pagar");
    m.set("Receivable", "A receber");

    return m.get(value) ?? "";
  },

  formatFinancialNature: (value: string) => {
    const m = new Map<string, string>();
    m.set("Provisional", "Provisório");
    m.set("Firm", "Firme");
    m.set("Advance", "Adiantamento");
    m.set("TaxWithholding", "Retenção");
    m.set("PurchaseReturn", "Devolução");
    m.set("SalesReturn", "Devolução de venda");

    return m.get(value) ?? "";
  },

  formatFinancialStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Open", "Em aberto");
    m.set("PartiallySettled", "Baixado parcial");
    m.set("Settled", "Quitado");
    m.set("Canceled", "Cancelado");

    return m.get(value) ?? "";
  },

  stateFinancialStatus: (value: string) => {
    const m = new Map<string, string>();
    m.set("Open", "Information");
    m.set("PartiallySettled", "Warning");
    m.set("Settled", "Success");
    m.set("Canceled", "Error");

    return m.get(value) ?? "None";
  },

  /**
   * Rótulo do campo no log de alterações do título. O backend grava o CÓDIGO
   * (FinancialDocumentChangeLogFields), não o texto - a tradução é aqui, no molde de
   * `formatContractChangeLogField`. Código desconhecido cai para ele mesmo, para que
   * um campo novo no backend nunca deixe a linha em branco.
   */
  formatFinancialChangeLogField: (value: string) => {
    const m = new Map<string, string>();
    m.set("DueDate", "Vencimento");
    m.set("Comments", "Comentários");
    m.set("Contract", "Contrato");
    // Provisório ajustado no lugar pelo washout.
    m.set("NetAmount", "Valor");
    m.set("Composition", "Composição");
    m.set("AdvanceApplication", "Compensação de adiantamento");
    m.set("AdvanceTransfer", "Transferência de adiantamento");
    // Título lançado à mão.
    m.set("Partner", "Parceiro");
    m.set("DocumentDate", "Emissão");
    m.set("Branch", "Filial");
    m.set("Currency", "Moeda");
    m.set("PaymentTerms", "Condição de pagamento");
    m.set("TaxDocumentNumber", "Documento");

    return m.get(value) ?? value;
  },

  /** Origem do documento financeiro (enum FinancialDocumentOrigin). */
  formatFinancialOrigin: (value: string) => {
    const m = new Map<string, string>();
    m.set("Manual", "Manual");
    m.set("PurchaseContractPriceFixation", "Fixação de contrato de compra");
    m.set("SalesContractPriceFixation", "Fixação de contrato de venda");
    m.set("PurchaseInvoice", "Documento de entrada");
    m.set("SalesInvoice", "Documento de saída");
    m.set("FinancialDocument", "Documento financeiro");
    m.set("PurchaseContractWashout", "Washout de contrato de compra");
    m.set("PurchaseFiscalReconciliation", "Conciliação fiscal de compras");
    m.set("SalesContractWashout", "Washout de contrato de venda");

    return m.get(value) ?? value ?? "";
  },

  /** Origem da linha do ledger de baixas (enum FinancialSettlementOrigin). Código novo cai para ele mesmo. */
  formatFinancialSettlementOrigin: (value: string) => {
    const m = new Map<string, string>();
    m.set("Manual", "Manual");
    m.set("Reversal", "Estorno");
    m.set("InvoiceOffset", "Abatimento");
    m.set("AdvanceApplication", "Amortização de adiantamento");
    m.set("Netting", "Encontro de contas");
    m.set("AdvanceRefund", "Devolução de adiantamento");
    m.set("Dation", "Dação");
    m.set("AdvanceTransfer", "Transferência de adiantamento");

    return m.get(value) ?? value ?? "";
  },

  formatFinancialAccountType: (value: string) => {
    const m = new Map<string, string>();
    m.set("Cash", "Caixa");
    m.set("Bank", "Banco");

    return m.get(value) ?? "";
  },

  /**
   * `ReleaseOrigin` da liberação de embarque, que trafega como inteiro no OData:
   * 0 Compra, 1 Transferência de titularidade, 2 Devolução ao armazém,
   * 3 Transbordo (GAC-1181). Sem o `case` 3 o valor caía no fallback e a liberação de
   * transbordo lia "Compra" na Expedição de Grãos.
   */
  releaseOriginText: (value: number) => {
    const m = new Map<number, string>();
    m.set(0, "Compra");
    m.set(1, "Transferência");
    m.set(2, "Devolução");
    m.set(3, "Transbordo");
    m.set(4, "Sobra");

    return m.get(value) ?? "Compra";
  },

  /**
   * Cor da origem na Expedição de Grãos. Devolução em `Warning` de propósito: é mercadoria que
   * VOLTOU, e reembarcá-la é uma decisão diferente de embarcar uma compra nova. Transbordo (3)
   * recebe o mesmo tratamento de Transferência (1): a mercadoria já está fisicamente em nosso
   * poder (armazém intermediário), não é uma devolução/recusa que peça atenção redobrada.
   */
  releaseOriginState: (value: number) => {
    const m = new Map<number, string>();
    m.set(0, "None");
    m.set(1, "Information");
    m.set(2, "Warning");
    m.set(3, "Information");
    // Sobra de armazém (GAC-1210): grão da empresa já no armazém, como a transferência.
    m.set(4, "Information");

    return m.get(value) ?? "None";
  },

  /**
   * Situação do romaneio no grid "Romaneios da Carga" (GAC-1177 v2: troca de liberação).
   * Substituída: era a Expedição vigente da carga, mas uma troca a tirou de circulação
   * (ReplacedByShippingReleaseChangeKey preenchido) — continua listada para contexto.
   * Estorno de troca / Expedição de troca: as duas pernas que a própria troca gerou.
   * Vigente: o caso comum, nunca passou por uma troca.
   *
   * TransactionType chega como nome de enum (string) — precisa de targetType 'any' no
   * binding, como todo enum nesta tela. As duas chaves de troca são Edm.Guid nuláveis.
   */
  formatShipmentLoadTransactionSituation: (
    type?: string,
    replacedBy?: string,
    changeKey?: string,
  ): string => {
    if (replacedBy) return "Substituída";
    if (type === "SalesShipmentReturn") return "Estorno de troca";
    if (changeKey && type === "SalesShipment") return "Expedição de troca";
    return "Vigente";
  },

  /** Estado visual que acompanha formatShipmentLoadTransactionSituation — mesma regra. */
  stateShipmentLoadTransactionSituation: (
    type?: string,
    replacedBy?: string,
    changeKey?: string,
  ): string => {
    if (replacedBy) return "Warning";
    if (type === "SalesShipmentReturn") return "Information";
    if (changeKey && type === "SalesShipment") return "Success";
    return "None";
  },

  // Origem da entrega do contrato de compra (GAC-1164): perda de conferência de armazém x normal.
  allocationOriginHighlight,
  allocationOriginIcon,
  allocationOriginState,
  allocationOriginText,
  allocationOriginTooltip,

  // Minutas de contrato e assinatura eletrônica: rótulos pt-BR dos enums do backend, que chegam
  // como o NOME do membro. Os mapas vivem em model/contractDrafts.
  draftStatusText,
  draftStatusValueState,
  draftTypeText,
  signatoryRoleText,
  signerSideText,
  signerStatusText,
  signerStatusValueState,
  templateScopeText,

  /** Situação do saldo de royalty (ITS): enum do backend chega como o nome do membro. */
  royaltySituation: (value: string): string => {
    return ({ Declared: "Declarada", Tested: "Testada", Conventional: "Convencional",
      ParticipantWarehouse: "Armazém Participante" } as Record<string, string>)[value] ?? value ?? "";
  },

  /**
   * Total do Frete/Remoção (GAC-1191) mostrado em "Valores". Binding composto sobre método,
   * unitário e peso bruto, para acompanhar a digitação — o `FreightPrice` gravado é o que o
   * backend recalcula no save, pela mesma regra.
   */
  formatFreightPrice: (
    method: FreightCalculationMethod,
    unitPrice: number | string,
    grossWeight: number | string,
  ): string => formatter.formatDecimal(calculateFreightPrice(method, unitPrice, grossWeight), 2),

  freightUnitDescription,
  /** GAC-1197: desconto em % e valor por saca ao lado da unidade, no romaneio. */
  discountDescription,
  pricePerBagDescription,
  truckKindText,
  truckWheelTypeText,
  truckBodyTypeText,
  licenseState,
  trailersText,
};

export default formatter;
