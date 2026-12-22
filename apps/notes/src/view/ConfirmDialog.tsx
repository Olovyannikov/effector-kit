import { useModel } from '@effector-tools/models/react';
import { useUnit } from 'effector-react';
import { Confirmations } from '../model';

export function ConfirmDialog() {
  const ids = useUnit(Confirmations.instances.$ids);
  const id = ids[0];

  return id === undefined ? null : <Question key={id} id={id} />;
}

function Question({ id }: { id: string }) {
  const dialog = useModel(Confirmations, id);

  if (!dialog) return null;

  const { question, answer } = dialog;

  return (
    <div className="dialog" role="alertdialog" aria-label={question}>
      <p>{question}</p>
      <div className="actions">
        <button type="button" onClick={() => answer(true)}>
          Yes, delete
        </button>
        <button type="button" onClick={() => answer(false)}>
          Keep
        </button>
      </div>
    </div>
  );
}
