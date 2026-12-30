import { SceneChunks } from './load.model.ts';
import { migrateSegment } from './migrate.client.ts';
import type { Showing } from './move-drawing.client.ts';
import { importScene, type PlaceOptions } from './place.client.ts';

/** 주소나 내용을 새로 받지 않는다. 지금 연결된 편집기가 보낸 덱에서 고른 구간만 같은 청크로 옮긴다. */
export async function migratePreview(showing: Showing, ids: string[], place: PlaceOptions, signal: AbortSignal) {
	const wanted = new Set(ids);
	const { timeline, plan, message } = showing;
	return Promise.all(timeline.segments.flatMap((segment, index) => {
		if (!wanted.has(segment.id)) return [];
		const move = async () => {
			const scene = message.scenes.find(plan.segments[index].scene);
			const module = scene instanceof SceneChunks && await importScene(place, scene, signal);
			if (!module) throw new Error();
			const result = migrateSegment(module, segment);
			return 'error' in result ? { id: segment.id, error: '이전 판의 내용을 새 판으로 옮길 수 없습니다.' } : { id: segment.id, ...result };
		};
		return [move().catch(() => ({ id: segment.id, error: '슬라이드를 그리는 코드를 불러오지 못했습니다.' }))];
	}));
}

export function migrationRequest(raw: unknown, document: string, load: number | null) {
	if (typeof raw !== 'object' || raw === null || !('type' in raw) || raw.type !== 'preview-migrate' ||
		!('document' in raw) || raw.document !== document || !('load' in raw) || raw.load !== load ||
		!('seq' in raw) || typeof raw.seq !== 'number' || !Number.isSafeInteger(raw.seq) ||
		!('ids' in raw) || !Array.isArray(raw.ids) || !raw.ids.every((id): id is string => typeof id === 'string')) return null;
	return { stamp: { document, load, seq: raw.seq }, ids: raw.ids };
}
