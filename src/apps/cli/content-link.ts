// pnpm content:link <내용 폴더> 의 진입점. 빌드하면 build/content-link.js 가 된다.
// 내용 폴더에 허브의 스킬, scene-kit, svelte, 검사 명령(.hub/check), 들이기 명령(.hub/media-add)으로 가는 링크를 건다.
import { contentLinkMain } from '../../slices/stage-build/index.server.ts';

process.exitCode = await contentLinkMain(process.argv.slice(2), process.env, process.cwd(), import.meta.url);
