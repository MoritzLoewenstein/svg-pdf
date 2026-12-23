import { computePathBBox, normalizePathData } from '../geometry/bbox';
import { transformPathData } from '../geometry/path';
import { computeViewBoxTransform } from '../geometry/viewBox';
import {
    getMatrixScale,
    IDENTITY_MATRIX,
    scaleMatrix,
    multiplyMatrix as then,
    translateMatrix,
} from '../geometry/matrix';
import { parseRoot, parseSvgRoot } from '../parse/document';
import type { ShapeInstruction, SvgInstruction } from '../types';
import {
    type Box,
    components,
    type Matrix,
    point,
    rotation,
    type SvgRenderer,
    scoped,
} from './drawing';
import { drawChunk, drawTextPath } from './text';

const decoder = new TextDecoder();
// Node 24 does not yet implement the typed-array Base64 methods.
const decodeBase64 =
    'fromBase64' in Uint8Array && typeof Uint8Array.fromBase64 === 'function'
        ? (Uint8Array.fromBase64 as (value: string) => Uint8Array)
        : (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const identity = IDENTITY_MATRIX;
const rectangle = ({ x, y, width, height }: Box) =>
    normalizePathData(`M${x} ${y}h${width}v${height}h${-width}Z`);
const valid = (m: Matrix) => components(m).every(Number.isFinite) && m.a * m.d !== m.b * m.c;

function paintAttributes(nodes: ReadonlyMap<string, Element>) {
    return (id: string, attr: string) => {
        let el = nodes.get(id);
        for (let i = 0; el && i < 12; i++) {
            if (el.hasAttribute(attr)) return el.getAttribute(attr);
            const href = el.getAttribute('href') ?? el.getAttribute('xlink:href');
            el = href?.startsWith('#') ? nodes.get(href.slice(1)) : undefined;
        }
        return null;
    };
}

export function renderSvg(surface: SvgRenderer, xml: string, box: Box): string[] {
    const warnings = new Set<string>();
    function document(
        source: string,
        viewport: Box,
        parent: Matrix,
        depth: number,
        stretch = false,
        opacity = 1,
    ) {
        const { x, y, width, height } = viewport;
        if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
            throw new RangeError('Expected finite SVG coordinates and positive dimensions.');
        if (depth > 12) throw new RangeError('Nested SVG resource limit exceeded');
        const { svg, idMap } = parseRoot(parseSvgRoot(source));
        const { viewBoxWidth: vw, viewBoxHeight: vh } = svg;
        if (!(vw > 0 && vh > 0)) return;
        for (const warning of svg.warnings) {
            if (!warning.startsWith('Renderers without stop-opacity support'))
                warnings.add(warning);
        }
        if (/\b(?:dominant|alignment)-baseline\s*[:=]/i.test(source))
            warnings.add('SVG text uses the alphabetic baseline');
        if (/<text\b[^>]*\btextLength\s*=/i.test(source))
            warnings.add('textLength is only supported on textPath');
        const attr = paintAttributes(idMap);
        const view = computeViewBoxTransform(
            svg.viewBoxMinX,
            svg.viewBoxMinY,
            vw,
            vh,
            width,
            height,
            stretch ? 'none' : svg.preserveAspectRatio,
        );
        const placement = then(view, translateMatrix(x, y));
        const defs = new Set<string>();

        function shape(item: ShapeInstruction, current: Matrix) {
            const segments = normalizePathData(item.d);
            if (!segments.length) return;
            const bounds =
                item.bbox ??
                ((item.fill && 'kind' in item.fill) || (item.stroke && 'kind' in item.stroke)
                    ? computePathBBox(item.d)
                    : null);
            for (const order of item.paintOrder) {
                if (order === 'markers') continue;
                const stroke = order === 'stroke';
                const paint = stroke ? item.stroke : item.fill;
                const alpha = stroke ? item.strokeOpacity : item.fillOpacity;
                if (!paint || alpha <= 0 || (stroke && !(item.strokeWidth > 0))) continue;
                scoped(surface, () => {
                    surface.opacity(alpha * opacity, item.blendMode);
                    if (stroke) {
                        const scale =
                            item.vectorEffect === 'non-scaling-stroke'
                                ? getMatrixScale(current)
                                : 1;
                        const dash = (item.dashArray ?? []).map((v) => Math.max(0, v) / scale);
                        surface.lineStyle(
                            item.strokeWidth / scale,
                            item.lineCap,
                            item.lineJoin,
                            Math.max(1, item.miterLimit),
                            dash.some(Boolean) ? dash : [],
                            item.dashOffset / scale,
                        );
                    }
                    if (!('kind' in paint)) surface.color(paint, stroke);
                    else if (paint.kind === 'gradient') {
                        const id = paint.gradientId,
                            g = svg.gradients.get(id);
                        if (!g?.stops.length || !bounds) return;
                        let m = g.gradientTransform;
                        const coords = [...g.coords];
                        if (g.gradientUnits === 'objectBoundingBox') {
                            m = then(m, {
                                a: bounds.width,
                                b: 0,
                                c: 0,
                                d: bounds.height,
                                e: bounds.x,
                                f: bounds.y,
                            });
                        } else {
                            const keys =
                                g.type === 'linear'
                                    ? ['x1', 'y1', 'x2', 'y2']
                                    : ['fx', 'fy', 'fr', 'cx', 'cy', 'r'];
                            keys.forEach((k, i) => {
                                const value =
                                    attr(id, k) ??
                                    (k === 'fx'
                                        ? attr(id, 'cx')
                                        : k === 'fy'
                                          ? attr(id, 'cy')
                                          : null);
                                if (value === null || value.endsWith('%'))
                                    coords[i] *=
                                        k.endsWith('x') || k.startsWith('x')
                                            ? vw
                                            : k.endsWith('y') || k.startsWith('y')
                                              ? vh
                                              : Math.hypot(vw, vh) / Math.SQRT2;
                            });
                        }
                        if (!valid(m)) return;
                        // At the endpoints only the inner stop contributes to the ramp.
                        const stops = g.stops.filter(
                            (s, i, a) =>
                                !(
                                    (s.offset === 0 && a[i + 1]?.offset === 0) ||
                                    (s.offset === 1 && a[i - 1]?.offset === 1)
                                ),
                        );
                        const pad = stroke ? item.strokeWidth / 2 : 0;
                        const shade = surface.gradient(
                            { type: g.type, coords, stops },
                            m,
                            current,
                            stroke,
                            {
                                x: bounds.x - pad,
                                y: bounds.y - pad,
                                width: bounds.width + pad * 2,
                                height: bounds.height + pad * 2,
                            },
                        );
                        if (shade) {
                            surface.clip(segments, item.fillRule);
                            shade();
                            return;
                        }
                    } else {
                        const id = paint.patternId,
                            p = svg.patterns.get(id);
                        if (!p || !bounds || defs.has(id)) return;
                        const relative = p.patternUnits === 'objectBoundingBox';
                        const length = (
                            key: 'width' | 'height' | 'x' | 'y',
                            dim: number,
                            view: number,
                        ) => {
                            const percent = attr(id, key)?.endsWith('%');
                            return p[key] * (relative ? dim : percent ? view / 100 : 1);
                        };
                        const w = length('width', bounds.width, vw),
                            h = length('height', bounds.height, vh);
                        if (!(w > 0 && h > 0)) return;
                        const tx = length('x', bounds.width, vw) + (relative ? bounds.x : 0),
                            ty = length('y', bounds.height, vh) + (relative ? bounds.y : 0);
                        const tile = then(translateMatrix(tx, ty), p.patternTransform);
                        if (!valid(tile)) return;
                        const vb = attr(id, 'viewBox')
                            ?.trim()
                            .split(/[\s,]+/)
                            .map(Number);
                        const content =
                            vb?.length === 4
                                ? computeViewBoxTransform(
                                      vb[0],
                                      vb[1],
                                      vb[2],
                                      vb[3],
                                      w,
                                      h,
                                      attr(id, 'preserveAspectRatio'),
                                  )
                                : p.patternContentUnits === 'objectBoundingBox'
                                  ? scaleMatrix(bounds.width, bounds.height)
                                  : identity;
                        defs.add(id);
                        try {
                            surface.tile(w, h, tile, current, stroke, () => {
                                surface.transform(content);
                                draw(p.instructions, content);
                            });
                        } finally {
                            defs.delete(id);
                        }
                    }
                    surface.drawPath(segments, stroke, item.fillRule);
                });
            }
        }

        function draw(items: readonly SvgInstruction[], initial: Matrix) {
            let current = initial,
                previousX = 0,
                advance = 0,
                hidden = 0;
            const stack: Matrix[] = [],
                links: string[] = [];
            const link = (box: Box) => {
                const url = links.at(-1);
                if (!url || defs.size || !/^(https?:|mailto:|tel:)/i.test(url)) return;
                const { x, y, width: w, height: h } = box;
                const corners = [
                    point(current, x, y),
                    point(current, x + w, y),
                    point(current, x, y + h),
                    point(current, x + w, y + h),
                ];
                const xs = corners.map((p) => p.x),
                    ys = corners.map((p) => p.y);
                const left = Math.min(...xs),
                    top = Math.min(...ys);
                surface.link(url, {
                    x: left,
                    y: top,
                    width: Math.max(...xs) - left,
                    height: Math.max(...ys) - top,
                });
            };
            try {
                for (let i = 0; i < items.length; i++) {
                    const op = items[i];
                    if (hidden) {
                        if (op.type === 'pushClip' || op.type === 'pushMatrix') hidden++;
                        if (op.type === 'popClip' || op.type === 'popMatrix') hidden--;
                        continue;
                    }
                    switch (op.type) {
                        case 'pushMatrix':
                        case 'pushClip':
                            if (op.type === 'pushMatrix' && !valid(op.matrix)) {
                                hidden = 1;
                                break;
                            }
                            surface.save();
                            stack.push(current);
                            if (op.type === 'pushMatrix') {
                                current = then(op.matrix, current);
                                surface.transform(op.matrix);
                            } else {
                                surface.clip(
                                    op.paths.flatMap((d) =>
                                        normalizePathData(
                                            op.bboxMatrix ? transformPathData(d, op.bboxMatrix) : d,
                                        ),
                                    ),
                                    op.clipRule,
                                );
                            }
                            break;
                        case 'popMatrix':
                        case 'popClip': {
                            const previous = stack.pop();
                            if (!previous) throw new Error('Unbalanced SVG graphics state');
                            current = previous;
                            surface.restore();
                            break;
                        }
                        case 'linkStart':
                            links.push(op.href);
                            break;
                        case 'linkEnd':
                            links.pop();
                            break;
                        case 'shape': {
                            shape(op, current);
                            if (links.length) {
                                const b = op.bbox ?? computePathBBox(op.d);
                                if (b) link(b);
                            }
                            break;
                        }
                        case 'text': {
                            const runs = [op];
                            let next = items[i + 1];
                            while (next?.type === 'text' && !next.startsNewChunk) {
                                runs.push(next);
                                i++;
                                next = items[i + 1];
                            }
                            previousX = drawChunk(surface, runs, previousX, link, opacity);
                            break;
                        }
                        case 'textPath':
                            scoped(surface, () => {
                                advance = drawTextPath(
                                    surface,
                                    op,
                                    op.continuesFlow ? advance : 0,
                                    link,
                                    opacity,
                                );
                            });
                            break;
                        case 'marker': {
                            const marker = svg.markers.get(op.markerId);
                            if (!marker || defs.has(op.markerId) || !op.scale) break;
                            const { viewBox: v, markerWidth: w, markerHeight: h } = marker;
                            const fit = v
                                ? computeViewBoxTransform(
                                      v.minX,
                                      v.minY,
                                      v.width,
                                      v.height,
                                      w,
                                      h,
                                      null,
                                  )
                                : identity;
                            const ref = point(fit, marker.refX, marker.refY);
                            const location = then(
                                then(
                                    translateMatrix(-ref.x, -ref.y),
                                    scaleMatrix(op.scale, op.scale),
                                ),
                                then(rotation(op.angle), translateMatrix(op.x, op.y)),
                            );
                            defs.add(op.markerId);
                            try {
                                scoped(surface, () => {
                                    surface.transform(location);
                                    if (!marker.overflowVisible)
                                        surface.clip(
                                            rectangle({ x: 0, y: 0, width: w, height: h }),
                                            'nonzero',
                                        );
                                    surface.transform(fit);
                                    draw(marker.instructions, then(fit, then(location, current)));
                                });
                            } finally {
                                defs.delete(op.markerId);
                            }
                            break;
                        }
                        case 'image': {
                            if (!(op.width > 0 && op.height > 0)) break;
                            const match =
                                /^data:image\/([^;,]+)(?:;charset=[^;,]+)?(;base64)?,(.*)$/is.exec(
                                    op.href,
                                );
                            if (!match) {
                                warnings.add('External image skipped');
                                break;
                            }
                            const bytes = match[2] ? decodeBase64(match[3]) : null;
                            scoped(surface, () => {
                                if (match[1].toLowerCase() === 'svg+xml')
                                    document(
                                        bytes
                                            ? decoder.decode(bytes)
                                            : decodeURIComponent(match[3]),
                                        op,
                                        current,
                                        depth + 1,
                                        op.preserveAspectRatio === 'none',
                                        opacity * op.opacity,
                                    );
                                else if (bytes) {
                                    surface.opacity(op.opacity * opacity, 'Normal');
                                    surface.image(bytes, op, op.preserveAspectRatio === 'meet');
                                } else warnings.add('Bitmap data must be base64 encoded');
                            });
                            link(op);
                            break;
                        }
                    }
                }
            } finally {
                while (stack.length) {
                    stack.pop();
                    surface.restore();
                }
            }
        }
        scoped(surface, () => {
            surface.clip(rectangle(viewport), 'nonzero');
            surface.transform(placement);
            draw(svg.instructions, then(placement, parent));
        });
    }
    document(xml, box, identity, 0);
    return [...warnings];
}
