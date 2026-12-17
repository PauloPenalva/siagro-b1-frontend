import Dialog from "sap/m/Dialog";
import Button from "sap/m/Button";
import TextArea from "sap/m/TextArea";
import MessageStrip from "sap/m/MessageStrip";
import VBox from "sap/m/VBox";
import Label from "sap/m/Label";
import Control from "sap/ui/core/Control";
import Text from "sap/m/Text";
import DialogHelper from "siagrob1/dialogs/DialogHelper";
import { NFE_CANCEL_MAX, isValidNfeCancelJustification } from "siagrob1/helpers/NfeHelpers";
import {
  cancellationBlocked, cancellationWarningLines, requestCancellationWarning,
} from "siagrob1/helpers/FiscalCoverageHelpers";

/** Textos do diálogo de justificativa; o padrão é o do cancelamento. */
export type NfeJustificationTexts = { title: string; confirm: string; warning: string };

const CANCEL_TEXTS: NfeJustificationTexts = {
  title: "Cancelar NF-e",
  confirm: "Cancelar NF-e",
  warning: "O cancelamento é enviado à SEFAZ e não pode ser desfeito. O documento será cancelado e os saldos estornados.",
};

/** Aviso de cancelamento da cobertura fiscal (GAC-1226 §8) já em linhas; `blocked` = há dependentes vivos. */
export type NfeCancelWarnings = { lines: string[]; blocked: boolean };

const NO_WARNINGS: NfeCancelWarnings = { lines: [], blocked: false };

/**
 * Lê o aviso de cancelamento do documento de saída para o diálogo. Cobertura desligada ou STANDALONE: nenhuma
 * requisição nova e nenhum aviso. Se a consulta falhar, o diálogo abre sem ele (avisa, não bloqueia).
 */
export async function loadSalesInvoiceCancelWarnings(
  invoiceKey: string, setBusy: (busy: boolean) => void): Promise<NfeCancelWarnings> {
  setBusy(true);
  try {
    const warning = await requestCancellationWarning(invoiceKey);
    return { lines: cancellationWarningLines(warning), blocked: cancellationBlocked(warning) };
  } catch {
    return NO_WARNINGS;
  } finally {
    setBusy(false);
  }
}

/**
 * Aviso: faixa (Error com dependentes, que não confirmam; Warning sem) e as linhas num Text, que mostra as quebras de
 * linha (a faixa não garante).
 */
function warningBox(warnings: string[], blocked: boolean): VBox {
  return new VBox({
    items: [
      new MessageStrip({
        type: blocked ? "Error" : "Warning", showIcon: true,
        text: blocked ? "Este cancelamento será recusado: há documentos dependentes." : "Confira antes de cancelar:",
      }),
      new Text({ text: warnings.join("\n") }).addStyleClass("sapUiTinyMarginTop sapUiSmallMarginBottom"),
    ],
  });
}

/**
 * Pede a justificativa do cancelamento da NF-e. Devolve o texto (com trim) ou `null` se o usuário
 * desistiu. O botão só habilita com 15 a 255 caracteres — a mesma conta do servidor. Com `warnings` (aviso da cobertura
 * fiscal), mostra as linhas; `blocked` (dependentes vivos) deixa o botão sempre desabilitado.
 */
export function openNfeCancelDialog(owner: Control, texts: NfeJustificationTexts = CANCEL_TEXTS,
  warnings: string[] = [], blocked = false): Promise<string> {
  return new Promise((resolve) => {
    let result: string = null;

    const confirm = new Button({
      text: texts.confirm, type: "Reject", enabled: false,
      press: () => { result = text.getValue().trim(); dialog.close(); },
    });

    // Contador nativo do TextArea: só aparece com showExceededText=true ("n caracteres restantes" e,
    // acima do limite, o excesso). Nesse modo o maxLength não corta a digitação: os 255 continuam
    // garantidos pelo botão, que só habilita com 15 a 255 caracteres.
    const text = new TextArea({
      width: "100%", rows: 4, maxLength: NFE_CANCEL_MAX, showExceededText: true,
      placeholder: "Mínimo de 15 caracteres",
      liveChange: () => confirm.setEnabled(!blocked && isValidNfeCancelJustification(text.getValue())),
    });

    const dialog = new Dialog({
      title: texts.title,
      contentWidth: "32rem",
      content: new VBox({
        items: [
          new MessageStrip({
            type: "Warning", showIcon: true,
            text: texts.warning,
          }).addStyleClass(warnings.length > 0 ? "sapUiTinyMarginBottom" : ""),
          ...(warnings.length > 0 ? [warningBox(warnings, blocked)] : []),
          new Label({ text: "Justificativa", required: true, labelFor: text }),
          text,
        ],
      }).addStyleClass("sapUiSmallMargin"),
      beginButton: confirm,
      endButton: new Button({ text: "Voltar", press: () => dialog.close() }),
      afterClose: () => { dialog.destroy(); resolve(result); },
    });

    owner.addDependent(dialog);
    dialog.open();
  });
}

/**
 * Confirmação simples do cancelamento (sem justificativa), com o aviso da cobertura fiscal. Sem aviso, é a confirmação de
 * hoje (DialogHelper.confirmDialog). Com dependentes, o "Cancelar" fica desabilitado.
 */
export function confirmCancelWithWarnings(owner: Control, question: string, warnings: NfeCancelWarnings): Promise<boolean> {
  if (warnings.lines.length === 0) {
    return DialogHelper.confirmDialog(question) as Promise<boolean>;
  }

  return new Promise((resolve) => {
    let result = false;
    const dialog = new Dialog({
      title: "Confirmação",
      type: "Message",
      state: warnings.blocked ? "Error" : "Warning",
      contentWidth: "32rem",
      content: new VBox({
        items: [
          new Text({ text: question }).addStyleClass("sapUiSmallMarginBottom"),
          warningBox(warnings.lines, warnings.blocked),
        ],
      }),
      beginButton: new Button({
        text: "Cancelar documento", type: "Reject", enabled: !warnings.blocked,
        press: () => { result = true; dialog.close(); },
      }),
      endButton: new Button({ text: "Voltar", press: () => dialog.close() }),
      afterClose: () => { dialog.destroy(); resolve(result); },
    });

    owner.addDependent(dialog);
    dialog.open();
  });
}
