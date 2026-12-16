import { Resvg, initWasm } from '@resvg/resvg-wasm';
import { resvgWasm } from './wasm.js';

let ready: Promise<void> | undefined;

/** An SVG as a PNG whose longer side is `longSide` pixels. */
export async function toPng(svg: string, longSide: number): Promise<Uint8Array> {
  ready ??= initWasm(resvgWasm());
  await ready;
  const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!.map(Number) as [number, number, number];
  const drawing = new Resvg(svg, { fitTo: { mode: w > h ? 'width' : 'height', value: longSide }, font: { loadSystemFonts: false } });
  try {
    const picture = drawing.render();
    try {
      return picture.asPng();
    } finally {
      picture.free();
    }
  } finally {
    drawing.free();
  }
}
