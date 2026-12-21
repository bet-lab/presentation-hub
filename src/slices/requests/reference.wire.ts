import * as v from 'valibot';
import { ItemTarget, SetTarget, ThemeTarget, type ReferenceTarget } from './reference.values.ts';

const targetSchema = v.union([
	v.pipe(v.strictObject({ item: v.string(), piece: v.exactOptional(v.string()) }), v.transform(ItemTarget.parse)),
	v.pipe(v.strictObject({ set: v.string() }), v.transform(SetTarget.parse)),
	v.pipe(v.strictObject({ theme: v.string() }), v.transform(ThemeTarget.parse))
]);

export type ReferenceTargetJson = v.InferInput<typeof targetSchema>;
export type ReferenceCatalogJson = {
	items: readonly { id: string; pieces: readonly string[] }[];
	sets: readonly string[];
	themes: readonly string[];
};

function readTarget(raw: unknown): ReferenceTarget | null {
	const result = v.safeParse(targetSchema, raw);
	return result.success ? result.output : null;
}

/** 글은 주소가 아니다. 공백을 잘라 내거나 이스케이프를 풀어 다른 이름으로 해석하지 않는다. */
export function parseReference(raw: unknown): ReferenceTargetJson | null {
	if (typeof raw !== 'string') return null;
	const parts = /^(item|set|theme):([^/]+)(?:\/([^/]+))?$/.exec(raw);
	if (!parts) return null;
	const [, prefix, id, piece] = parts;
	const target = readTarget({ [prefix]: id, ...(piece !== undefined && { piece }) });
	if (!target) return null;
	if (target instanceof ItemTarget) return { item: target.item, ...(target.piece && { piece: target.piece }) };
	if (target instanceof SetTarget) return { set: target.set };
	if (target instanceof ThemeTarget) return { theme: target.theme };
	const unreachable: never = target;
	return unreachable;
}

export function formatReference(raw: unknown): string | null {
	const target = readTarget(raw);
	if (!target) return null;
	if (target instanceof ItemTarget) return `item:${target.item}${target.piece ? '/' + target.piece : ''}`;
	if (target instanceof SetTarget) return `set:${target.set}`;
	if (target instanceof ThemeTarget) return `theme:${target.theme}`;
	const unreachable: never = target;
	return unreachable;
}

/** 저장·반영 직전의 같은 작업 공간에서 읽은 목록을 넘긴다. */
export function checkReference(raw: unknown, catalog: ReferenceCatalogJson): { path: string; message: string } | null {
	const target = readTarget(raw);
	if (!target) return { path: '', message: '참조 대상의 형식을 확인한다' };
	if (target instanceof ItemTarget) {
		const item = catalog.items.find(({ id }) => id === target.item);
		if (!item) return { path: '/item', message: `목록에서 항목을 찾을 수 없다 (${target.item})` };
		if (target.piece && !item.pieces.includes(target.piece)) {
			return { path: '/piece', message: `항목에서 조각을 찾을 수 없다 (${target.item}/${target.piece})` };
		}
		return null;
	}
	if (target instanceof SetTarget) {
		return catalog.sets.includes(target.set) ? null : { path: '/set', message: `묶음을 찾을 수 없다 (${target.set})` };
	}
	if (target instanceof ThemeTarget) {
		return catalog.themes.includes(target.theme) ? null : { path: '/theme', message: `테마를 찾을 수 없다 (${target.theme})` };
	}
	const unreachable: never = target;
	return unreachable;
}
