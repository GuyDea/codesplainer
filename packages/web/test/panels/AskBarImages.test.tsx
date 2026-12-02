import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ProviderInfo } from '@codesplainer/shared';
import { AskBar, type AskBarProps } from '../../src/panels';
import { provider, providers } from './fixtures';

afterEach(cleanup);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const png = (name = 'screen.png') => new File([PNG], name, { type: 'image/png' });
const PNG_BASE64 = btoa(String.fromCharCode(...PNG));

const noImages: ProviderInfo = provider('kiro', 'Kiro CLI', {
  capabilities: {
    fork: false,
    structuredOutput: false,
    cost: false,
    streaming: true,
    images: false,
  },
});

function setup(overrides: Partial<AskBarProps> = {}) {
  const props: AskBarProps = {
    scope: { type: 'new' },
    scopes: [{ type: 'new' }],
    onScopeChange: vi.fn(),
    providers: [...providers.filter((p) => p.id !== 'kiro'), noImages],
    provider: 'claude',
    model: '',
    detail: 'balanced',
    onProviderChange: vi.fn(),
    onModelChange: vi.fn(),
    onDetailChange: vi.fn(),
    onSubmit: vi.fn(),
    attachImages: true,
    ...overrides,
  };
  const utils = render(<AskBar {...props} />);
  const input = screen.getByRole('textbox', { name: 'Question' }) as HTMLTextAreaElement;
  const fileInput = utils.container.querySelector('input[type="file"]') as HTMLInputElement | null;
  return { ...utils, props, input, fileInput };
}

async function pick(fileInput: HTMLInputElement | null, ...files: File[]) {
  expect(fileInput).not.toBeNull();
  await act(async () => {
    fireEvent.change(fileInput as HTMLInputElement, { target: { files } });
  });
}

const thumbnails = () => screen.queryAllByRole('img');

describe('AskBar image attachments', () => {
  it('offers no attach button without attachImages', () => {
    const { fileInput } = setup({ attachImages: false });
    expect(screen.queryByRole('button', { name: 'Attach images' })).toBeNull();
    expect(fileInput).toBeNull();
  });

  it('attaches a picked image, shows a thumbnail and sends it as base64', async () => {
    const { props, input, fileInput } = setup();
    expect(fileInput?.accept).toBe('image/png,image/jpeg,image/gif,image/webp');
    fireEvent.click(screen.getByRole('button', { name: 'Attach images' }));
    await pick(fileInput, png());
    await waitFor(() => expect(screen.getByRole('img', { name: 'screen.png' })).toBeTruthy());
    fireEvent.change(input, { target: { value: 'What does this screen do?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSubmit).toHaveBeenCalledWith('What does this screen do?', {
      images: [{ mimeType: 'image/png', data: PNG_BASE64, name: 'screen.png' }],
    });
    expect(thumbnails()).toHaveLength(0);
  });

  it('removes a pending image', async () => {
    const { props, input, fileInput } = setup();
    await pick(fileInput, png('a.png'), png('b.png'));
    await waitFor(() => expect(thumbnails()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.png' }));
    expect(thumbnails().map((i) => i.getAttribute('alt'))).toEqual(['b.png']);
    fireEvent.change(input, { target: { value: 'Q' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const opts = (props.onSubmit as ReturnType<typeof vi.fn>).mock.calls[0]?.[1];
    expect(opts.images.map((i: { name: string }) => i.name)).toEqual(['b.png']);
  });

  it('rejects SVG, files over 5 MB and a fifth image with a message', async () => {
    const { fileInput } = setup();
    await pick(fileInput, new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Only PNG, JPEG, GIF and WebP images can be attached.',
    );
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
    await pick(fileInput, big);
    expect(screen.getByRole('alert').textContent).toBe('“big.png” is larger than 5 MB.');
    await pick(fileInput, png('1.png'), png('2.png'), png('3.png'), png('4.png'), png('5.png'));
    await waitFor(() => expect(thumbnails()).toHaveLength(4));
    expect(screen.getByRole('alert').textContent).toBe('You can attach up to 4 images.');
  });

  it('attaches pasted and dropped images', async () => {
    const { input, container } = setup();
    await act(async () => {
      fireEvent.paste(input, { clipboardData: { files: [png('pasted.png')], types: ['Files'] } });
    });
    await waitFor(() => expect(screen.getByRole('img', { name: 'pasted.png' })).toBeTruthy());
    const form = container.querySelector('form') as HTMLFormElement;
    const drop = fireEvent.drop(form, {
      dataTransfer: { files: [png('dropped.png')], types: ['Files'], items: [] },
    });
    // Handled here, so the global "drop to import" overlay ignores it.
    expect(drop).toBe(false);
    await waitFor(() => expect(screen.getByRole('img', { name: 'dropped.png' })).toBeTruthy());
  });

  it('disables attaching for agents that cannot read images and blocks sending pending ones', async () => {
    const { props, input, fileInput, rerender } = setup();
    await pick(fileInput, png());
    await waitFor(() => expect(thumbnails()).toHaveLength(1));
    rerender(<AskBar {...props} provider="kiro" />);
    const attach = screen.getByRole('button', { name: "Kiro CLI can't read images" });
    expect((attach as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain("Kiro CLI can't read images");
    fireEvent.change(input, { target: { value: 'Q' } });
    expect((screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSubmit).not.toHaveBeenCalled();
    // Removing the image unblocks the question.
    fireEvent.click(screen.getByRole('button', { name: 'Remove screen.png' }));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.onSubmit).toHaveBeenCalledWith('Q');
  });

  it('keeps the images when the question was not sent', async () => {
    const onSubmit = vi.fn(() => Promise.resolve(false));
    const { input, fileInput } = setup({ onSubmit });
    await pick(fileInput, png());
    await waitFor(() => expect(thumbnails()).toHaveLength(1));
    fireEvent.change(input, { target: { value: 'Q' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(screen.getByRole('img', { name: 'screen.png' })).toBeTruthy();
  });
});
