import { expect, it, vi } from 'vitest';
import { renderSvg, type SvgRenderer } from '..';

const box = { x: 3, y: 7, width: 100, height: 50 };
function recorder() {
    return {
        save: vi.fn(),
        restore: vi.fn(),
        transform: vi.fn(),
        clip: vi.fn(),
        drawPath: vi.fn(),
        color: vi.fn(),
        lineStyle: vi.fn(),
        opacity: vi.fn(),
        gradient: vi.fn(() => undefined),
        tile: vi.fn(),
        measure: vi.fn((_, value: string) => value.length * 4),
        text: vi.fn(),
        image: vi.fn(),
        link: vi.fn(),
    } satisfies SvgRenderer;
}

it('anchors a mixed-style chunk using engine measurements and skips network images', () => {
    const target = recorder();
    const warnings = renderSvg(
        target,
        `<svg viewBox="0 0 100 50">
        <text x="50" y="16" text-anchor="middle">AB<tspan fill="red">C</tspan></text>
        <image href="https://example.org/a.png" width="10" height="10"/>
    </svg>`,
        box,
    );
    expect(target.text.mock.calls.map((call) => call.slice(1))).toEqual([
        ['AB', 44, 16],
        ['C', 52, 16],
    ]);
    expect(target.image).not.toHaveBeenCalled();
    expect(warnings).toEqual(['External image skipped']);
});

it('maps relative clips into the shape and balances state after a drawing failure', () => {
    const target = recorder();
    target.drawPath.mockImplementation(() => {
        throw new Error('drawing failed');
    });
    expect(() =>
        renderSvg(
            target,
            `<svg viewBox="0 0 100 50">
        <defs><clipPath id="c" clipPathUnits="objectBoundingBox"><rect width="50%" height="1"/></clipPath></defs>
        <g transform="translate(10 2)"><rect x="2" y="5" width="40" height="12" clip-path="url(#c)"/></g>
    </svg>`,
            box,
        ),
    ).toThrow('drawing failed');
    expect(target.clip.mock.calls[1][0]).toContainEqual({ cmd: 'L', x: 22, y: 17 });
    expect(target.restore.mock.calls.length).toBe(target.save.mock.calls.length);
});

it('passes decoded image bytes and transformed link bounds to the renderer', () => {
    const target = recorder();
    renderSvg(
        target,
        `<svg viewBox="0 0 100 50"><a href="https://example.org/">
        <image x="2" y="4" width="10" height="12" href="data:image/png;base64,AP+A"/>
    </a></svg>`,
        box,
    );
    expect(target.image.mock.calls[0][0]).toEqual(new Uint8Array([0, 255, 128]));
    expect(target.link).toHaveBeenCalledWith('https://example.org/', {
        x: 5,
        y: 11,
        width: 10,
        height: 12,
    });
});
