import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { WorkspaceAction } from '../../domain/workspace';
import { HistoryActionDialog, type HistoryActionDialogRequest } from './HistoryActionDialog';

const target = {
  oid: '0123456789abcdef0123456789abcdef01234567',
  shortOid: '0123456',
  subject: 'feat: selected commit',
  parents: [] as string[],
};

function renderDialog(
  request: HistoryActionDialogRequest,
  onAction = vi.fn<(action: WorkspaceAction) => Promise<void>>(async () => undefined),
  branchNamePrefix = 'feature/',
) {
  const onDismiss = vi.fn<() => void>();
  render(
    <HistoryActionDialog
      request={request}
      branchNamePrefix={branchNamePrefix}
      disabled={false}
      onDismiss={onDismiss}
      onAction={onAction}
    />,
  );
  return { onAction, onDismiss };
}

describe('HistoryActionDialog', () => {
  it('creates a Branch from the bound commit after reviewing the focused form', async () => {
    const user = userEvent.setup();
    const { onAction, onDismiss } = renderDialog(
      { kind: 'createBranch', target },
      undefined,
      'work/',
    );
    const dialog = screen.getByRole('dialog', { name: 'Create branch' });

    expect(within(dialog).getByText(target.subject)).toBeVisible();
    expect(within(dialog).getByText(target.shortOid)).toBeVisible();
    const input = within(dialog).getByRole('textbox', { name: 'Branch name' });
    if (!(input instanceof HTMLInputElement))
      throw new Error('Branch name input was not rendered.');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('work/');
    expect(input.selectionStart).toBe('work/'.length);
    expect(input).not.toHaveAttribute('placeholder');
    await user.type(input, 'history-menu');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));

    expect(onAction).toHaveBeenCalledWith({
      kind: 'createBranch',
      name: 'work/history-menu',
      startOid: target.oid,
    });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('does not prefill the Tag form with the branch prefix', () => {
    renderDialog({ kind: 'createTag', target }, undefined, 'work/');
    expect(screen.getByRole('textbox', { name: 'Tag name' })).toHaveValue('');
  });

  it('keeps the local lightweight Tag explanation in the Tag form', async () => {
    const user = userEvent.setup();
    const { onAction } = renderDialog({ kind: 'createTag', target });
    const dialog = screen.getByRole('dialog', { name: 'Create Tag' });
    expect(
      within(dialog).getByText('Creates a lightweight tag locally. It is not pushed to a remote.'),
    ).toBeVisible();

    const input = within(dialog).getByRole('textbox', { name: 'Tag name' });
    expect(input).not.toHaveAttribute('placeholder');
    await user.type(input, 'v2.0.0');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(onAction).toHaveBeenCalledWith({
      kind: 'createTag',
      name: 'v2.0.0',
      targetOid: target.oid,
    });
  });

  it.each([
    ['merge', 'Merge', { kind: 'merge', sourceRef: 'origin/topic', commitImmediately: false }],
    ['rebase', 'Rebase', { kind: 'rebase', ontoRef: 'origin/topic' }],
  ] as const)(
    'prefills the selected Commit OID for %s but allows another source ref',
    async (kind, dialogName, expected) => {
      const user = userEvent.setup();
      const { onAction } = renderDialog({ kind, target });
      const dialog = screen.getByRole('dialog', { name: dialogName });
      const input = within(dialog).getByRole('textbox', { name: 'Source ref' });
      expect(input).toHaveValue(target.oid);
      await user.clear(input);
      await user.type(input, 'origin/topic');
      await user.click(within(dialog).getByRole('button', { name: 'Next' }));
      expect(onAction).toHaveBeenCalledWith(expected);
    },
  );

  it.each([
    ['cherryPick', 'Cherry-pick'],
    ['revert', 'Revert'],
  ] as const)('always shows a focused %s dialog for a normal Commit', async (kind, dialogName) => {
    const user = userEvent.setup();
    const { onAction } = renderDialog({ kind, target });
    const dialog = screen.getByRole('dialog', { name: dialogName });
    expect(within(dialog).queryByRole('combobox')).not.toBeInTheDocument();
    const next = within(dialog).getByRole('button', { name: 'Next' });
    expect(next).toHaveFocus();
    await user.click(next);
    expect(onAction).toHaveBeenCalledWith({ kind, oid: target.oid });
  });

  it('passes the selected Mainline Parent for a merge Commit', async () => {
    const user = userEvent.setup();
    const mergeTarget = { ...target, parents: ['parent-a', 'parent-b'] };
    const { onAction } = renderDialog({ kind: 'revert', target: mergeTarget });
    const dialog = screen.getByRole('dialog', { name: 'Revert' });
    await user.selectOptions(
      within(dialog).getByRole('combobox', { name: 'Mainline parent' }),
      '2',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'revert', oid: target.oid, mainline: 2 });
  });

  it('defaults Reset to Mixed and forwards a changed mode', async () => {
    const user = userEvent.setup();
    const { onAction } = renderDialog({ kind: 'reset', target });
    const dialog = screen.getByRole('dialog', { name: 'Reset' });
    const mode = within(dialog).getByRole('combobox', { name: 'Reset mode' });
    expect(mode).toHaveValue('mixed');
    await user.selectOptions(mode, 'hard');
    const next = within(dialog).getByRole('button', { name: 'Next' });
    expect(next).toHaveClass('primary');
    expect(next).not.toHaveClass('danger');
    await user.click(next);
    expect(onAction).toHaveBeenCalledWith({ kind: 'reset', oid: target.oid, mode: 'hard' });
  });

  it('preserves input and re-enables the form when preview preparation fails', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn<(action: WorkspaceAction) => Promise<void>>(async () => {
      throw new Error('preview failed');
    });
    const { onDismiss } = renderDialog({ kind: 'createTag', target }, onAction);
    const dialog = screen.getByRole('dialog', { name: 'Create Tag' });
    const input = within(dialog).getByRole('textbox', { name: 'Tag name' });
    await user.type(input, 'v2.0.0');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    expect(input).toHaveValue('v2.0.0');
    expect(within(dialog).getByRole('button', { name: 'Next' })).toBeEnabled();
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
