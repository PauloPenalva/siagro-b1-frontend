import Button from "sap/m/Button";
import Dialog from "sap/m/Dialog";
import Label from "sap/m/Label";
import { ButtonType } from "sap/m/library";
import MessageBox from "sap/m/MessageBox";
import TableSelectDialog, { TableSelectDialog$ConfirmEvent } from "sap/m/TableSelectDialog";
import TextArea from "sap/m/TextArea";
import Fragment from "sap/ui/core/Fragment";
import { ValueState } from "sap/ui/core/library";
import UIComponent from "sap/ui/core/UIComponent";
import Controller from "sap/ui/core/mvc/Controller";
import Device from "sap/ui/Device";
import Filter from "sap/ui/model/Filter";
import { valueHelpSearchFilter } from "siagrob1/helpers/FilterHelpers";
import Context from "sap/ui/model/odata/v4/Context";
import ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import formatter from "siagrob1/model/formatter";
import TableLayoutService from "siagrob1/services/TableLayoutService";
import { activeRecordsStaticFilter, isActiveOnlyDialog } from "siagrob1/helpers/ActiveRecordsValueHelp";

/**
 * Um TableSelectDialog por (view, fragmento).
 *
 * O reaproveitamento antigo era código morto: o id era montado como
 * `view.getId() + "_" + name` e procurado com `view.byId(id)`, que prefixa o id
 * da view outra vez - a busca nunca casava. Resultado: cada abertura criava um
 * diálogo novo e o deixava pendurado como dependent da view para sempre.
 */
const selectDialogCache = new Map<string, TableSelectDialog>();

/**
 * Últimos `defaultFilters` de cada diálogo.
 *
 * O handler de busca é ligado UMA vez, na criação, e fecharia sobre os filtros da primeira
 * abertura. Com filtro que muda a cada abertura (ex.: contratos do produto DAQUELA linha),
 * pesquisar depois de trocar de linha traria o resultado da linha anterior — sem erro
 * nenhum, só com a lista errada. Guardar por chave faz a busca ler sempre o filtro vigente.
 */
const selectDialogFilters = new Map<string, Filter[]>();

/** Campos numéricos que a busca de cada diálogo compara por `eq` (ver `valueHelpSearchFilter`); mesmo ciclo do mapa acima. */
const selectDialogNumericFields = new Map<string, string[]>();

async function getSelectDialog(
  oController: Controller,
  name: string,
  filters: string[],
  defaultFilters: Filter[],
  numericFields: string[] = []
): Promise<TableSelectDialog> {
  const view = oController.getView();
  const key = `${view.getId()}_${name}`;
  const oCached = selectDialogCache.get(key);

  selectDialogFilters.set(key, defaultFilters);
  selectDialogNumericFields.set(key, numericFields);

  // A view é destruída ao navegar (clearControlAggregation), levando junto os
  // seus dependents - por isso o cache precisa validar antes de reaproveitar.
  if (oCached && !oCached.isDestroyed()) {
    return oCached;
  }

  const oDlg = await Fragment.load({
    name: "siagrob1.dialogs.fragments." + name,
    controller: oController,
    id: key
  }) as TableSelectDialog;

  // A busca não depende da abertura, então é ligada uma única vez.
  oDlg.attachSearch(ev => {
    const value = ev.getParameter("value");
    // `contains` nos campos de texto; texto inteiro também por `eq` nos campos numéricos da abertura VIGENTE.
    const oFilters = valueHelpSearchFilter(value, filters, selectDialogNumericFields.get(key) ?? []);

    // Lê o filtro VIGENTE, não o da criação do diálogo.
    const aCurrentDefaults = selectDialogFilters.get(key) ?? [];

    (ev.getSource().getBinding("items") as ODataListBinding).filter([oFilters, ...aCurrentDefaults]);
  });

  if (Device.system.desktop) {
    oDlg.addStyleClass("sapUiSizeCompact");
  }

  view.addDependent(oDlg);
  selectDialogCache.set(key, oDlg);

  return oDlg;
}

/**
 * Abre o diálogo e responde com o que `read` tira da confirmação, ou com `empty` se o usuário cancelar OU navegar.
 *
 * Os handlers são ligados por abertura e desligados no primeiro disparo: como o diálogo é reaproveitado, deixá-los presos
 * resolveria a Promise de uma abertura anterior.
 *
 * Navegação (Voltar com a lista aberta): o UI5 não fecha o diálogo aqui, porque com `clearControlAggregation` a página nova
 * já é a corrente quando ele decide se houve troca. A view sai da página e volta, e a lista é refeita sem os filtros da
 * abertura (mostrava NF mãe de outro emitente). Por isso a troca de rota destrói o diálogo; a próxima abertura cria outro.
 */
function openAndWait<T>(
  oController: Controller,
  oDlg: TableSelectDialog,
  read: (ev: TableSelectDialog$ConfirmEvent) => T,
  empty: T
): Promise<T> {
  const router = UIComponent.getRouterFor(oController);

  return new Promise<T>(resolve => {
    const finish = (result: T) => {
      oDlg.detachConfirm(onConfirm);
      oDlg.detachCancel(onCancel);
      router?.detachBeforeRouteMatched(onNavigate, undefined);
      resolve(result);
    };

    const onConfirm = (ev: TableSelectDialog$ConfirmEvent) => finish(read(ev));

    const onCancel = () => finish(empty);

    const onNavigate = () => {
      finish(empty);
      oDlg.destroy();
    };

    oDlg.attachConfirm(onConfirm);
    oDlg.attachCancel(onCancel);
    router?.attachBeforeRouteMatched(onNavigate);

    oDlg.open("");
  });
}

/**
 * $filter estático do value help (ex.: enum, que sap.ui.model.Filter não sabe formatar).
 *
 * Só mexe nos parâmetros quando há filtro: no UI5 1.141, `changeParameters({ $filter: undefined })`
 * APAGA o $filter que o fragmento declarou no XML (contratos aprovados, séries por transação,
 * origens confirmadas...), e todo chamador que não passa filtro estático perderia o dele.
 */
export function applyStaticFilter(binding: ODataListBinding, staticFilter?: string): void {
  if (staticFilter === undefined) {
    return;
  }

  binding.changeParameters({ $filter: staticFilter });
}

export default {

  formatter: formatter,

  createDialog: async (oController: Controller, name: string, bindingContext?: Context): Promise<Dialog> => {
    const id = oController.getView().getId() + "_" + name;
    const oDlg = await Fragment.load({
      name,
      controller: oController,
      id
    }) as Dialog;

    // Contexto próprio ANTES de virar dependente da view. Sem isso o diálogo herda o contexto da
    // view (ex.: o documento) e cada campo relativo vira uma late property do objeto errado —
    // um 404 na cara do usuário na primeira abertura.
    if (bindingContext) {
      oDlg.setBindingContext(bindingContext);
    }

    if (oController.getView().indexOfDependent(oDlg) < 0) {
       if (Device.system.desktop) {
        oDlg.addStyleClass("sapUiSizeCompact");
      }
      oController.getView().addDependent(oDlg);
    }

    // Um Dialog renderiza por conta própria e não passa pelo `onBeforeRendering` da view, então o
    // registro do layout das tabelas (GAC-1163) precisa acontecer aqui.
    TableLayoutService.registerTables(oDlg);

    return oDlg;
  },
  
  /**
   * Abre um TableSelectDialog e resolve com o contexto escolhido.
   *
   * Resolve com `undefined` quando o usuário cancela (botão Cancelar, Esc ou
   * clique fora) ou navega com a lista aberta - antes disso a Promise simplesmente nunca era resolvida, e
   * todo cancelamento deixava um `await` pendurado para sempre.
   *
   * `elementPath` atende os diálogos cuja lista é **relativa** a um pai (ex.: os
   * locais de entrega de um contrato, em `/SalesContracts(guid)/DeliveryLocations`,
   * que só existem sob a rota de navegação). A ligação é refeita a cada abertura:
   * o diálogo é reaproveitado por (view, fragmento) e o pai muda entre navegações.
   */
  openTableSelectDialog: async (
    oController: Controller,
    name: string,
    filters: string[],
    defaultFilters: Filter[] = [],
    elementPath?: string,
    staticFilter?: string,
    includeInactive = false,
    numericSearchFields: string[] = []
  ): Promise<Context | undefined> => {
    const oDlg = await getSelectDialog(oController, name, filters, defaultFilters, numericSearchFields);
    // o mesmo fragmento pode ter sido aberto em múltipla seleção nesta view
    oDlg.setMultiSelect(false);

    if (isActiveOnlyDialog(name)) {
      // GAC-1196: parceiro, armazém e produto inativos no SAP não entram num documento. Vai no
      // $filter (e não em sap.ui.model.Filter) porque a busca do diálogo substitui os filtros
      // de aplicação a cada tecla. Sempre aplicado, inclusive `undefined`: o diálogo é
      // reaproveitado por (view, fragmento) e precisa largar o filtro da abertura anterior —
      // nenhum destes fragmentos declara $filter no XML.
      (oDlg.getBinding("items") as ODataListBinding).changeParameters({
        $filter: activeRecordsStaticFilter(name, staticFilter, includeInactive)
      });
    } else {
      applyStaticFilter(oDlg.getBinding("items") as ODataListBinding, staticFilter);
    }

    if (elementPath) {
      oDlg.bindElement(elementPath);
    }

    // Os filtros também valem na ABERTURA, não só depois de uma busca. Antes disso
    // `defaultFilters` só era aplicado dentro do attachSearch, e a lista abria
    // inteira - passava despercebido porque todo diálogo com filtro fixo o repete
    // no `filters:` do XML. Filtro que muda a cada abertura (ex.: contratos do
    // produto da transferência) não cabe no XML e depende desta linha.
    //
    // Guardado por lista não-vazia de propósito: chamar `.filter([])` substituiria
    // as application filters e apagaria o filtro declarado no XML de quem não passa
    // defaultFilters (é o caso do HarvestSeasonsSelectDialog).
    if (defaultFilters.length) {
      (oDlg.getBinding("items") as ODataListBinding).filter(defaultFilters);
    }

    return openAndWait<Context | undefined>(oController, oDlg,
      ev => ev.getParameter("selectedItem")?.getBindingContext() as Context, undefined);
  },

  /**
   * Mesmo diálogo de {@link openTableSelectDialog}, em múltipla seleção: resolve com os registros
   * marcados (lista vazia se o usuário cancelar).
   */
  openTableMultiSelectDialog: async (
    oController: Controller,
    name: string,
    filters: string[],
  ): Promise<Context[]> => {
    const oDlg = await getSelectDialog(oController, name, filters, []);
    oDlg.setMultiSelect(true);

    return openAndWait<Context[]>(oController, oDlg, ev => (ev.getParameter("selectedContexts") ?? []) as Context[], []);
  },

  async confirmDialog(title: string, message?: string) {
    return new Promise(resolve =>{
      MessageBox.confirm(title, {
        title: message ?? "",
        onClose: (value: string) => {
          if (value === MessageBox.Action.OK.toString()) {
            resolve(true);
            return;
          }

          resolve(false);
        }
      });
    })
  },

  /**
   * Pede um texto obrigatório ao usuário (ex.: motivo de cancelamento).
   * Resolve com o texto informado, ou string vazia se o usuário desistir.
   */
  async promptDialog(title: string, label: string, placeholder = ""): Promise<string> {
    return new Promise<string>(resolve => {
      const oTextArea = new TextArea({
        width: "100%",
        rows: 3,
        placeholder,
        required: true,
        liveChange: () => oTextArea.setValueState(ValueState.None),
      });

      let confirmed = false;

      const oDialog = new Dialog({
        title,
        contentWidth: "30rem",
        content: [
          new Label({ text: label, labelFor: oTextArea }),
          oTextArea,
        ],
        beginButton: new Button({
          type: ButtonType.Emphasized,
          text: "Confirmar",
          press: () => {
            if (!oTextArea.getValue().trim()) {
              oTextArea.setValueState(ValueState.Error);
              oTextArea.setValueStateText("Campo obrigatório");
              return;
            }

            confirmed = true;
            oDialog.close();
          },
        }),
        endButton: new Button({
          text: "Cancelar",
          press: () => oDialog.close(),
        }),
        afterClose: () => {
          const value = oTextArea.getValue().trim();
          oDialog.destroy();
          resolve(confirmed ? value : "");
        },
      });

      if (Device.system.desktop) {
        oDialog.addStyleClass("sapUiSizeCompact");
      }

      oDialog.addStyleClass("sapUiContentPadding");
      oDialog.open();
    });
  }

}
