// 서버 면. 시험용 셸이나 발표 앱 셸을 실행 코드를 모두 품은 HTML 로 굽는다.
export { bake, bakePair } from './bake.server.ts';
export type { BakePairJson, BakePairRequestJson } from './html.wire.ts';
export { DEFAULT_INLINE_VIDEO } from './html.wire.ts';
export type { BakedMediaJson, BakeErrorJson, BakeJson, BakeRequestJson, PhDataJson } from './html.wire.ts';
export type { BuildSingleFile, ReadMedia } from './ports.ts';
export { rewriteBakedData } from './rewrite-data.server.ts';
export { subsetFonts } from './fonts.server.ts';
