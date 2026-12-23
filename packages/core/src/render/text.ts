import { pointAtLength } from '../geometry/pathLength';
import { scaleMatrix, translateMatrix } from '../geometry/matrix';
import type { TextInstruction } from '../types';
import { type Box, rotation, type SvgRenderer, scoped, type Text } from './drawing';

const anchor = { start: 0, middle: 0.5, end: 1 };
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function layout(s: SvgRenderer, run: Text) {
    const individual =
        run.type === 'textPath' ||
        run.letterSpacing ||
        run.wordSpacing ||
        run.charDx ||
        run.charDy ||
        run.charRotate;
    if (!individual) return { width: s.measure(run, run.text), glyphs: [] };
    const glyphs = Array.from(segmenter.segment(run.text), ({ segment }) => ({
        value: segment,
        width: s.measure(run, segment),
    }));
    const width = glyphs.reduce(
        (width, g, i) =>
            width +
            g.width +
            (i ? run.letterSpacing : 0) +
            (g.value === ' ' ? run.wordSpacing : 0) +
            (run.type === 'text' && i ? (run.charDx?.[i] ?? 0) : 0),
        0,
    );
    return { width, glyphs };
}

// Anchor the complete chunk, not each differently styled tspan independently.
export function drawChunk(
    s: SvgRenderer,
    runs: TextInstruction[],
    previousX: number,
    link: (b: Box) => void,
    opacity: number,
) {
    const first = runs[0];
    let cursor = first.continuesFlow ? previousX : first.x;
    const start = cursor;
    const spans = runs.map((run, i) => {
        const measure = layout(s, run);
        if (i) cursor += run.x - runs[i - 1].x;
        const x = cursor;
        cursor += measure.width;
        return { run, x, ...measure };
    });
    const offset = (cursor - start) * anchor[first.textAnchor];
    for (const { run, x, width, glyphs } of spans)
        scoped(s, () => {
            let px = x - offset,
                y = run.y;
            s.opacity(run.fillOpacity * opacity, 'Normal');
            link({ x: px, y: y - run.fontSize * 0.8, width, height: run.fontSize });
            if (!glyphs.length) return s.text(run, run.text, px, y);
            glyphs.forEach((glyph, i) => {
                // core includes the first dx/dy in x and y already.
                if (i) {
                    px += run.charDx?.[i] ?? 0;
                    y += run.charDy?.[i] ?? 0;
                }
                const degrees = run.charRotate?.[i] ?? run.charRotate?.at(-1) ?? 0;
                scoped(s, () => {
                    s.transform(translateMatrix(px, y));
                    if (degrees) s.transform(rotation((degrees * Math.PI) / 180));
                    s.text(run, glyph.value, 0, 0);
                });
                px += glyph.width + run.letterSpacing + (glyph.value === ' ' ? run.wordSpacing : 0);
            });
        });
    return cursor - offset;
}

export function drawTextPath(
    s: SvgRenderer,
    run: Extract<Text, { type: 'textPath' }>,
    advance: number,
    link: (b: Box) => void,
    opacity: number,
) {
    const { width, glyphs } = layout(s, run);
    const length = run.textLength ?? width;
    const scale = run.lengthAdjust === 'spacingAndGlyphs' && width > 0 ? length / width : 1;
    const spacing = (length - width * scale) / Math.max(1, glyphs.length - 1);
    let cursor = run.startDistance + advance - length * anchor[run.textAnchor];
    s.opacity(run.fillOpacity * opacity, 'Normal');
    for (const glyph of glyphs) {
        const half = (glyph.width * scale) / 2;
        const p = pointAtLength(run.points, run.cumLengths, cursor + half);
        if (p)
            scoped(s, () => {
                link({
                    x: p.x - half,
                    y: p.y - run.fontSize,
                    width: 2 * half,
                    height: run.fontSize,
                });
                s.transform(translateMatrix(p.x, p.y));
                s.transform(rotation(p.angle));
                s.transform(scaleMatrix(scale, 1));
                s.text(run, glyph.value, -glyph.width / 2, 0);
            });
        cursor +=
            2 * half +
            spacing +
            scale * (run.letterSpacing + (glyph.value === ' ' ? run.wordSpacing : 0));
    }
    return advance + length;
}
