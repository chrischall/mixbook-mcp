import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/** The program that turns an SVG into a picture. scripts/bundle.mjs swaps this module for one that carries it inline. */
export const resvgWasm = (): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')));
