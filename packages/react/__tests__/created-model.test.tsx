/** @vitest-environment jsdom */

import { createEvent, fork, sample } from 'effector';
import { Provider } from 'effector-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  contract,
  define,
  type TNumber,
  type TString,
} from '@effector-kit/models';
import { component } from '../lib';

afterEach(cleanup);

function createDialog() {
  return component({
    contract: contract({
      opened: define.store(define.schema<TNumber>(), 0),
    })(),
    model: ({ opened }) => {
      const open = createEvent<void>();
      const close = createEvent<void>();

      sample({ clock: open, fn: () => 1, target: opened });
      sample({ clock: close, fn: () => 0, target: opened });

      return { opened, open, close };
    },
    view: ({ opened, onClose }) => (
      <div>
        <div data-testid="dialog-opened">{String(opened)}</div>
        <button onClick={() => onClose()} type="button">
          close from dialog
        </button>
      </div>
    ),
  });
}

test('an owned created model is driven from the parent model, the parent view and its own component', () => {
  const Dialog = createDialog();
  const Page = component({
    contract: contract({
      title: define.store(define.schema<TString>(), ''),
    })(),
    model: ({ title }) => {
      const dialog = Dialog.create({ opened: 0 });
      const openDialog = createEvent<void>();

      sample({ clock: openDialog, target: dialog.open });

      return { title, dialog, openDialog };
    },
    view: ({ dialog, onOpenDialog }) => (
      <div>
        <div data-testid="page-dialog-opened">{String(dialog.opened)}</div>
        <button onClick={() => onOpenDialog()} type="button">
          open from model
        </button>
        <button onClick={() => dialog.onOpen()} type="button">
          open from view
        </button>
        <button onClick={() => dialog.onClose()} type="button">
          close from view
        </button>
        <Dialog model={dialog} />
      </div>
    ),
  });

  render(
    <Provider value={fork()}>
      <Page title="Settings" />
    </Provider>,
  );

  const pageValue = () => screen.getByTestId('page-dialog-opened').textContent;
  const dialogValue = () => screen.getByTestId('dialog-opened').textContent;
  const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }));

  expect([pageValue(), dialogValue()]).toEqual(['0', '0']);

  click('open from model');
  expect([pageValue(), dialogValue()]).toEqual(['1', '1']);

  click('close from view');
  expect([pageValue(), dialogValue()]).toEqual(['0', '0']);

  click('open from view');
  expect([pageValue(), dialogValue()]).toEqual(['1', '1']);

  click('close from dialog');
  expect([pageValue(), dialogValue()]).toEqual(['0', '0']);
});
