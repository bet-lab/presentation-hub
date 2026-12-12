import {
	InlineMode,
	MediaPlan,
	PlannedMedia,
	ReadsPixels,
	SideFile,
	type BakeMode,
	type EmbedForm,
	type MediaUse
} from './bake.model.ts';
import type { MediaHash } from './bake.values.ts';

/**
 * 매체마다 넣는 법을 정한다. 같은 해시는 처음 나온 차례로 한 번만 두고, 한 곳에서라도 픽셀을 읽으면 픽셀을 읽는 매체다.
 * inline 은 모두 HTML 안에 넣는다. folder 는 픽셀을 읽는 매체만 넣고 나머지는 옆 파일로 둔다.
 * file:// 로 연 문서에서 옆 파일은 주소로만 쓸 수 있고 픽셀은 읽지 못하기 때문이다.
 */
export function planMedia(refs: readonly MediaUse[], mode: BakeMode, video: EmbedForm): MediaPlan {
	const hashes = new Map<string, MediaHash>();
	const pixels = new Set<string>();
	for (const use of refs) {
		if (!hashes.has(use.hash.hex)) hashes.set(use.hash.hex, use.hash);
		if (use.access instanceof ReadsPixels) pixels.add(use.hash.hex);
	}
	const embed = (hash: MediaHash): boolean => mode instanceof InlineMode || pixels.has(hash.hex);
	return new MediaPlan([...hashes.values()].map((hash) => new PlannedMedia(hash, embed(hash) ? video : new SideFile())));
}
