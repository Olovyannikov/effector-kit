import { useModel } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import { Confirmations } from '../model';

// The questions that are open now. Each of them belongs to a running effect:
// when it gets its answer, the effect goes on and the question disappears.
export function ConfirmDialog() {
  const ids = useUnit(Confirmations.instances.$ids);
  const id = ids[0];

  return id === undefined ? null : <Question key={id} id={id} />;
}

function Question({ id }: { id: string }) {
  const dialog = useModel(Confirmations, id);

  if (!dialog) return null;

  const { question } = dialog;
  const onAnswer = (yes: boolean) => dialog.answered(yes);

  return (
    <div className="dialog" role="alertdialog" aria-label={question}>
      <p>{question}</p>
      <div className="actions">
        <button type="button" onClick={() => onAnswer(true)}>
          Yes, delete
        </button>
        <button type="button" onClick={() => onAnswer(false)}>
          Keep
        </button>
      </div>
    </div>
  );
}
