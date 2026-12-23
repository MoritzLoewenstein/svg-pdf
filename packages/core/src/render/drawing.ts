import type { BBoxRect, NormalizedPathSegment } from '../geometry/bbox';
import type { Matrix2D } from '../geometry/matrix';
import type { GradientDef } from '../style/gradient';
import type { RgbColor } from '../style/color';
import type {
    BlendMode,
    TextInstruction,
    TextPathInstruction,
    FillRule,
    LineCap,
    LineJoin,
} from '../types';

export type Text = TextInstruction | TextPathInstruction;
export type Box = BBoxRect;
export type Matrix = Matrix2D;

export interface SvgRenderer {
    save(): void;
    restore(): void;
    transform(matrix: Matrix): void;
    clip(path: readonly NormalizedPathSegment[], rule: FillRule): void;
    drawPath(path: readonly NormalizedPathSegment[], stroke: boolean, rule: FillRule): void;
    color(color: RgbColor, stroke: boolean): void;
    lineStyle(
        width: number,
        cap: LineCap,
        join: LineJoin,
        miter: number,
        dash: number[],
        offset: number,
    ): void;
    opacity(alpha: number, blend: BlendMode): void;
    /** Return a paint callback only when the gradient requires clipping to the fill path. */
    gradient(
        def: Pick<GradientDef, 'type' | 'stops'> & { coords: number[] },
        local: Matrix,
        current: Matrix,
        stroke: boolean,
        bounds: Box,
    ): (() => void) | undefined;
    tile(
        width: number,
        height: number,
        placement: Matrix,
        current: Matrix,
        stroke: boolean,
        draw: () => void,
    ): void;
    measure(run: Text, value: string): number;
    text(run: Text, value: string, x: number, y: number): void;
    image(bytes: Uint8Array, box: Box, meet: boolean): void;
    link(url: string, bounds: Box): void;
}

export function components(m: Matrix): [number, number, number, number, number, number] {
    return [m.a, m.b, m.c, m.d, m.e, m.f];
}
export function point(m: Matrix, x: number, y: number) {
    return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}
export function rotation(angle: number): Matrix {
    const a = Math.cos(angle),
        b = Math.sin(angle);
    return { a, b, c: -b, d: a, e: 0, f: 0 };
}
export function scoped(surface: SvgRenderer, draw: () => void) {
    surface.save();
    try {
        draw();
    } finally {
        surface.restore();
    }
}
