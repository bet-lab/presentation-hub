import { pixelGaps } from './body-pixels.wire.ts';
import { loadPngCodec } from './png.server.ts';

export async function bodyGaps(png: Uint8Array, clip: { scale: number }) {
	return pixelGaps((await loadPngCodec()).decode(png), clip);
}
