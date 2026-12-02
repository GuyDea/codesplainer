import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Outline } from '../../src/panels';
import { AttachmentStrip } from '../../src/panels/AttachmentStrip';
import { dragHasOnlyImages } from '../../src/panels/attachments';
import { conversation } from './fixtures';

afterEach(cleanup);

const items = [
  { key: 'a1', src: '/api/conversations/c1/attachments/a1', name: 'screen.png' },
  { key: 'a2', src: '/api/conversations/c1/attachments/a2', name: '' },
];

describe('AttachmentStrip', () => {
  it('shows thumbnails and opens the full image in a dialog', () => {
    render(<AttachmentStrip items={items} openable />);
    expect(screen.getByRole('list', { name: 'Attached images' })).toBeTruthy();
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('alt'))).toEqual([
      'screen.png',
      'Image 2',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Show screen.png' }));
    const dialog = screen.getByRole('dialog', { name: 'screen.png' });
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(items[0]?.src);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows a placeholder for an image that cannot be loaded', () => {
    render(<AttachmentStrip items={items} openable />);
    fireEvent.error(screen.getByRole('img', { name: 'screen.png' }));
    expect(screen.getByRole('img', { name: 'screen.png (image not available)' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show screen.png' })).toBeNull();
  });

  it('tells image-only drags apart from other files', () => {
    const drag = (...types: string[]) =>
      ({ items: types.map((type) => ({ kind: 'file', type })) }) as unknown as DataTransfer;
    expect(dragHasOnlyImages(drag('image/png', 'image/jpeg'))).toBe(true);
    expect(dragHasOnlyImages(drag('image/png', 'application/json'))).toBe(false);
    expect(dragHasOnlyImages(drag())).toBe(false);
    expect(dragHasOnlyImages(null)).toBe(false);
  });
});

describe('Outline attachments', () => {
  it('marks questions that were asked with images', () => {
    const conv = conversation();
    conv.graphs[0]!.attachments = [
      { id: 'a1', mimeType: 'image/png', size: 10 },
      { id: 'a2', mimeType: 'image/jpeg', size: 10 },
    ];
    conv.graphs[4]!.attachments = [{ id: 'a3', mimeType: 'image/png', size: 10 }];
    render(<Outline conversation={conv} currentGraphId={null} onOpen={() => {}} />);
    expect(screen.getByRole('img', { name: '2 attached images' })).toBeTruthy();
    expect(screen.getByRole('img', { name: '1 attached image' })).toBeTruthy();
  });
});
