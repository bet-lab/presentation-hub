import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReadMedia } from '../../src/slices/bake/index.server.ts';

// 시험용 내용의 매체(scripts/fixtures/make-probe-media.sh 가 만든다). 메타는 media/meta/<앞 두 자>/<sha256>.json,
// 바이트는 media/objects/<앞 두 자>/<sha256> 에 있다. 굽기 시험이 쓰는 읽기라 시험용 내용의 폴더만 본다(media 슬라이스의
// 창구처럼 기기의 매체 폴더를 찾지 않는다).

/** 4초 H.264 무음 영상. 1초마다 화면 전체가 다른 단색이다 */
export const PROBE_VIDEO = 'media:b08ddba1ec1df0f77bab55afb5ef9f47d2bfd1153febe84e4687779faaa8cd00';
/** 64×64 PNG. 색 칸 넷이다 */
export const PROBE_IMAGE = 'media:e4f44de994d2777136e36c3853ded7a2b9e3b32a2e733124ce06e9daff60401a';

const HEX = /^[0-9a-f]{64}$/;

const isMissing = (error: unknown): boolean =>
	typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

/** 내용 뿌리의 media/ 에서 매체를 읽는 ReadMedia. 없는 매체는 null 이다 */
export function readFixtureMedia(contentRoot: string): ReadMedia {
	return async (sha256) => {
		if (!HEX.test(sha256)) return null;
		const head = sha256.slice(0, 2);
		try {
			const meta: unknown = JSON.parse(await readFile(join(contentRoot, 'media/meta', head, `${sha256}.json`), 'utf8'));
			const type = typeof meta === 'object' && meta !== null && 'type' in meta ? meta.type : undefined;
			if (typeof type !== 'string') throw new Error(`매체 메타에 type 이 없다: ${sha256}`);
			const bytes = await readFile(join(contentRoot, 'media/objects', head, sha256));
			return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), type };
		} catch (error) {
			if (isMissing(error)) return null;
			throw error;
		}
	};
}
