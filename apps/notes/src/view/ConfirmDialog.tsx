import { useUnit } from 'effector-react';
import { Confirmations } from '../model';

// The questions that are open now. Each of them belongs to a running effect:
// when it gets its answer, the effect goes on and the question disappears.
export function ConfirmDialog() {
  const keys = useUnit(Confirmations.$keys);
  const key = keys[0];

  return key === undefined ? null : <Question key={key} id={key} />;
}

function Question({ id }: { id: string }) {
  const { question, answered } = useUnit(Confirmations.instance(id));

  return (
    <div className="dialog" role="alertdialog" aria-label={question}>
      <p>{question}</p>
      <div className="actions">
        <button type="button" onClick={() => answered(true)}>
          Yes, delete
        </button>
        <button type="button" onClick={() => answered(false)}>
          Keep
        </button>
      </div>
    </div>
  );
}
