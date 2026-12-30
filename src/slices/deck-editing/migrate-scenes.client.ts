import { validateDeck } from './deck.wire.ts';
import { withSegmentProps, type DeckJson, type JsonObject } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { isJsonObject } from './props.values.ts';
import { segmentTitle } from './segment-title.wire.ts';

export function olderScenes(deck: DeckJson, scenes: SceneMetaListJson) {
	const byName = new Map(scenes.scenes.map((scene) => [scene.id, scene]));
	return deck.segments.flatMap((row, index) => {
		const scene = byName.get(row.scene);
		if (!scene || scene.version <= row.sceneVersion) return [];
		return [{ segment: row.id, index, version: scene.version, label: (index + 1) + '번 · ' + segmentTitle(row, scene) }];
	});
}

export type MigrationTarget = ReturnType<typeof olderScenes>[number];
export type Migration = { kind: 'migrateScenes'; items: { id: string; props: JsonObject; sceneVersion: number }[] };

export function migratedDeck(deck: DeckJson, op: Migration, scenes: SceneMetaListJson) {
	const targets = new Map(olderScenes(deck, scenes).map((row) => [row.segment, row]));
	const segments = deck.segments.slice();
	for (const item of op.items) {
		const target = targets.get(item.id);
		if (!target || target.version !== item.sceneVersion) return null;
		targets.delete(item.id);
		try {
			segments[target.index] = withSegmentProps(deck.segments[target.index], item);
		} catch {
			return null;
		}
	}
	return { ...deck, segments };
}

export type MigrationReport = { moved: string[]; failed: string[] };

/** 무대가 준 값도 저장할 때와 같은 판독기로 본다. 실패한 슬라이드는 편집 연산에 넣지 않는다. */
export function planMigration(deck: DeckJson, scenes: SceneMetaListJson, targets: MigrationTarget[], reply: unknown) {
	const moved: string[] = [], failed: string[] = [];
	const op: Migration = { kind: 'migrateScenes', items: [] };
	const rows = new Map<string, JsonObject>();
	if (Array.isArray(reply)) {
		for (const row of reply) if (isJsonObject(row) && typeof row.id === 'string') rows.set(row.id, row);
	}
	const candidates = deck.segments.slice();
	const problems = new Map<number, string>();
	for (const { segment, index, version } of targets) {
		const row = rows.get(segment);
		if (!row || row.sceneVersion !== version || !isJsonObject(row.props)) {
			problems.set(index, typeof row?.error === 'string' ? row.error : '무대에서 옮긴 내용을 받지 못했습니다. 다시 시도하세요.');
			continue;
		}
		try {
			candidates[index] = withSegmentProps(deck.segments[index], { props: row.props, sceneVersion: version });
		} catch {
			problems.set(index, '옮긴 값이 덱에 저장할 수 있는 범위를 벗어났습니다.');
		}
	}
	const checked = validateDeck({ ...deck, segments: candidates }, { id: deck.id, scenes });
	if (!checked.ok) {
		const fields = new Map(scenes.scenes.map((scene) => [scene.id, scene.fields]));
		for (const issue of checked.errors) {
			const match = /^\/segments\/(\d+)\/props(?:\/(.*))?$/.exec(issue.path);
			if (!match) return null;
			const index = Number(match[1]);
			if (problems.has(index)) continue;
			const field = match[2];
			const declared = fields.get(candidates[index].scene);
			if (field && declared && !field.includes('/') && !Object.hasOwn(declared, field)) {
				problems.set(index, '새 판에는 ‘' + field + '’ 칸이 없습니다.');
			} else {
				problems.set(index, field ? '‘' + field + '’ 칸의 값이 새 판의 입력 형식과 맞지 않습니다.' : '새 판의 입력 형식과 맞지 않습니다.');
			}
		}
	}
	for (const { label, index } of targets) {
		const problem = problems.get(index);
		if (problem) failed.push(label + ' — ' + problem);
		else {
			const { id, props, sceneVersion } = candidates[index];
			op.items.push({ id, props, sceneVersion });
			moved.push(label);
		}
	}
	return { op, moved, failed };
}
