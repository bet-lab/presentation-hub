import { InvalidValue, Screen } from './check.values.ts';

// PNG 와 화소 사이. 찍은 화면(PNG)을 화소로 풀어 견주고, 실패한 화면의 화소를 PNG 로 다시 쓴다.
// pngjs 는 검사를 돌릴 때만 불러온다. 서버가 불러오는 면에 들어가지 않는다.

export type PngCodec = {
	/** PNG 를 화소로 푼다. PNG 가 아니면 던진다 */
	decode(png: Uint8Array): Screen;
	encode(screen: Screen): Uint8Array;
};

export async function loadPngCodec(): Promise<PngCodec> {
	const { PNG } = await import('pngjs');
	return {
		decode(png) {
			const read = PNG.sync.read(Buffer.from(png.buffer, png.byteOffset, png.byteLength));
			const screen = Screen.parse(read.width, read.height, new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength));
			if (screen instanceof InvalidValue) throw new Error(`찍은 화면을 읽지 못했다: ${screen.what}`);
			return screen;
		},
		encode(screen) {
			const png = new PNG({ width: screen.width, height: screen.height });
			png.data = Buffer.from(screen.rgba);
			return PNG.sync.write(png);
		}
	};
}
