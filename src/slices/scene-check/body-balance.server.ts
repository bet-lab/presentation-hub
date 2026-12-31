// 덱 검사가 이미 그린 화면에서 부제 아래의 빈자리를 잰다. 구간의 마지막 화면에서는 본문의 세로 균형도 함께 본다.
import { readBody, type BodyClipJson } from './body-pixels.wire.ts';
import { loadPngCodec } from './png.server.ts';

/** 배선(src/apps/cli/print-deck.ts)이 자리를 찾는 bodyInPage 와 함께 capture 의 포트에 넣는다 */
export const measureBody = async (png: Uint8Array, clip: BodyClipJson) => readBody((await loadPngCodec()).decode(png), clip);
