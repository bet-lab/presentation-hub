/** 발표·카드가 함께 쓰는 매체 창구 하나의 그림 비교 결과. 관계 파일과 후보 크기는 매번 새로 본다. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { displayPixels } from './image.server.ts';
import type { MediaType } from './media-hash.values.ts';

// 메모리에 남기는 것은 해상도와 픽셀 해시뿐이다. 큰 그림의 바이트와 RGBA 를 한꺼번에 너무 많이 풀지 않는다.
const MAX_RESULTS = 256;
const MAX_DECODES = 2;

/** 경로는 매체 폴더 안에서 링크를 푼 것. 같은 경로를 덮어쓰거나 이름을 바꿔 끼워도 구별한다 */
async function identity(file: string): Promise<string | null> {
	const info = await stat(file, { bigint: true }).catch(() => null);
	if (!info?.isFile()) return null;
	return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
}

/** 이미지 라이브러리의 경로 캐시를 피한다. 이름과 같은 해시의 바이트만 풀고 읽는 사이 바뀐 파일은 버린다 */
async function verified(file: string, type: MediaType, sha: string, before: string): Promise<string | null> {
	const bytes = await readFile(file);
	if (createHash('sha256').update(bytes).digest('hex') !== sha) return null;
	const pixels = await displayPixels(file, type, bytes);
	return await identity(file) === before ? pixels : null;
}

/**
 * 한 창구에서 같은 파일을 함께 기다리고 최근 성공한 결과만 보관한다. 순서를 기다렸으면 파일 상태부터 다시 확인한다.
 * 읽기·해독 실패는 지금만 해당 후보를 빼고 다음 요청에서 다시 시도한다.
 */
function cachedRead(read: typeof verified): (file: string, type: MediaType, sha: string) => Promise<string | null> {
	const recent = new Map<string, string>();
	const pending = new Map<string, Promise<string | null>>();
	return async (file, type, sha) => {
		for (;;) {
			const before = await identity(file);
			if (before === null) return null;
			const key = JSON.stringify([file, type.text, sha, before]);
			const known = recent.get(key);
			if (known !== undefined) {
				recent.delete(key);
				recent.set(key, known);
				return known;
			}
			const running = pending.get(key);
			if (running !== undefined) return running;
			if (pending.size >= MAX_DECODES) {
				await Promise.race(pending.values());
				continue;
			}
			const reading = read(file, type, sha, before).catch(() => null);
			pending.set(key, reading);
			try {
				const result = await reading;
				if (result !== null) {
					recent.set(key, result);
					if (recent.size > MAX_RESULTS) {
						const oldest = recent.keys().next().value;
						if (oldest !== undefined) recent.delete(oldest);
					}
				}
				return result;
			} finally {
				pending.delete(key);
			}
		}
	};
}

export const createPixelReader = () => cachedRead(verified);

/** 같은 이름의 바이트 교체도 캐시 적중 전에 검증한다. 큰 영상은 메모리에 올리지 않고 한 번만 읽는다. */
export const createHashReader = () => cachedRead(async (file, _type, sha, before) => {
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	return hash.digest('hex') === sha && await identity(file) === before ? sha : null;
});
