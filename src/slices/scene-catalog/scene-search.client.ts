/** 장면 찾기. 빈칸으로 나눈 낱말이 이름과 id 에 모두 있으면 맞는다. 낱말의 차례와 대소문자, 자모로 풀린 한글은 가리지 않는다. */
import type { ScreenSceneJson } from './catalog.wire.ts';

const plain = (text: string) => text.normalize('NFC').toLowerCase();

export function sceneMatches(query: string): (scene: Pick<ScreenSceneJson, 'id' | 'name'>) => boolean {
	const words = plain(query).split(/\s+/).filter(Boolean);
	return ({ id, name }) => {
		const text = plain(`${name} ${id}`);
		return words.every((word) => text.includes(word));
	};
}
