import { model, union, type UnionRef } from '../../../lib';
import { useModel } from '../../../lib/view/react';

const Tasks = model({ title: '', done: false }).api({
  mark: (task, done: boolean) => ({ ...task, done }),
});
const Counters = model({ n: 0 }, { set: (_, n: number) => ({ n }) });
const Mixed = union({ task: Tasks, counter: Counters });
type MixedRef = UnionRef<typeof Mixed.models>;

function useSelected(ref: MixedRef | null) {
  const row = useModel(Mixed, ref);
  if (row?.kind === 'task') {
    row.mark(true);
    row.instance.update({ title: 'Title' });
    // @ts-expect-error counter commands cannot be sent to a task
    row.set(1);
  } else if (row) {
    row.set(1);
    // @ts-expect-error no task fields on the counter
    void row.done;
  }
  // @ts-expect-error unknown kind
  useModel(Mixed, { kind: 'other', id: 'x' });
}
void useSelected;
