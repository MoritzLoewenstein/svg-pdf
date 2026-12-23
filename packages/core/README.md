> [!IMPORTANT]
> The `@moritzloewenstein/svg-pdf` fork has moved to [pdf-engines](https://github.com/MoritzLoewenstein/pdf-engines/tree/main/packages/svg-pdf).

# @moritzloewenstein/svg-pdf

This is a patched fork of [`@svg-pdf/core`](https://github.com/delylabs/svg-pdf/tree/main/packages/core).

Parses an SVG document into a flat instruction list that isn't tied to any specific PDF library — no DOM/canvas rendering involved, so it runs the same in Node, the browser, and a Web Worker.

`renderSvg(renderer, markup, { x, y, width, height })` parses and draws synchronously, returning warning strings. Core resolves viewports, normalized paths, paint, clips, markers, nested SVG and text placement. It never writes PDF operators. `parseSvgDocument` remains available for consumers that need the instruction list.

Implement `SvgRenderer` in the target engine. Measure and draw with the same font, implement graphics state and drawing operations, and call the tile callback inside the tile's own resource scope. A gradient can set the active paint or return a callback that core invokes after clipping to the fill path. The jsPDF and PDFKit forks supply their renderers through their own `/svg` entry points. No browser document or external resource loading is required.

## Install

```
npm install @moritzloewenstein/svg-pdf
```

Also available as a standalone browser bundle (no build tool or npm install needed) via CDN:

```html
<script src="https://unpkg.com/@moritzloewenstein/svg-pdf"></script>
<script>
    const doc = SvgPdfCore.parseSvgDocument(svgText);
</script>
```

## Usage

```ts
import { parseSvgDocument } from '@moritzloewenstein/svg-pdf';

const doc = parseSvgDocument('<svg viewBox="0 0 100 100"><rect width="10" height="10"/></svg>');

console.log(doc.instructions); // flat instruction list, ready for an adapter to draw
console.log(doc.warnings); // anything the parser had to skip, with a plain-English reason
```

`parseSvgDocument` never throws just because your SVG uses a feature it doesn't support yet — it skips that one piece and records a warning, so the rest of the document still comes through. The only time it throws is if the SVG text itself isn't valid XML.

## What's supported

Shapes and grouping (`<path>`, `<rect>`, `<circle>`, `<g>`, `<use>`, `<symbol>`, `<switch>`, nested `<svg>`, transforms), linear/radial gradients and `<pattern>`, `<marker>` (arrowheads and dots on line vertices), `<clipPath>`, fills/strokes/blending (`fill-rule`, dash patterns, `mix-blend-mode`, etc.), real CSS selector matching inside `<style>` (not just simple tag/class/id), best-effort `<text>` including `<textPath>`, `<image>` (including an SVG payload embedded inside another SVG), and `<a href>` link regions.

See [supported features and limitations](https://github.com/MoritzLoewenstein/svg-pdf/blob/main-patched/docs/supported-features.md).

## License

MIT.
