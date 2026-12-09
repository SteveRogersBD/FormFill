// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useLatexPreview } from '../useLatexPreview';
import { officeRequest } from '../officeApi';

vi.mock('../officeApi', () => ({ officeRequest: vi.fn() }));
vi.mock('../diagnostics', () => ({ diagnostic: vi.fn() }));

it('ignores superseded compiles and retains the last PDF when the current source fails', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const goodPdf = Uint8Array.from(new TextEncoder().encode('%PDF-good'));
  let finishOld!: (value: Uint8Array) => void;
  let preview!: ReturnType<typeof useLatexPreview>;
  const request = vi.mocked(officeRequest);
  request
    .mockResolvedValueOnce(goodPdf)
    .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
    .mockRejectedValueOnce(new Error('Line 3: Undefined control sequence'))
    .mockRejectedValueOnce(Object.assign(new Error('Document service request failed (404).'), { status: 404 }));
  function Fixture({ source }: { source: string }) {
    preview = useLatexPreview(source, true);
    return null;
  }
  try {
    await act(async () => root.render(<Fixture source="good" />));
    await act(async () => vi.advanceTimersByTimeAsync(850));
    expect(preview.current).toBe(goodPdf);

    await act(async () => root.render(<Fixture source="outdated" />));
    await act(async () => vi.advanceTimersByTimeAsync(850));
    await act(async () => root.render(<Fixture source="broken" />));
    await act(async () => vi.advanceTimersByTimeAsync(850));
    await act(async () => finishOld(Uint8Array.from(new TextEncoder().encode('%PDF-outdated'))));

    expect(request.mock.calls.map(([, input]) => input)).toEqual([{ source: 'good' }, { source: 'outdated' }, { source: 'broken' }]);
    expect(preview.bytes).toBe(goodPdf);
    expect(preview.current).toBeNull();
    expect(preview.error).toContain('Undefined control sequence');

    await act(async () => preview.recompile());
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(preview.compiling).toBe(false);
    expect(preview.error).toContain('does not have the LaTeX compiler');
    expect(preview.bytes).toBe(goodPdf);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
