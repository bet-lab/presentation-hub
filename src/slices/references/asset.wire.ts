/** HTTP에서는 원본의 칸을 고르는 번호만 받는다. 실제 값과 출처는 저장할 판에서 읽는다. */
import * as v from 'valibot';
import { ItemId } from './item.values.ts';

const line = v.pipe(v.string(), v.check((value) => value.isWellFormed() && !!value.trim()));
const request = v.strictObject({
	source: v.pipe(v.string(), v.check((id) => ItemId.parse(id)?.isOriginal() === true)),
	etag: v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/)),
	title: line,
	selection: v.pipe(v.unknown(), v.check((raw) => !!raw && typeof raw === 'object' && !Array.isArray(raw)))
});

const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const count = v.pipe(index, v.minValue(1));
const seconds = v.pipe(v.number(), v.finite(), v.minValue(0));
const selection = v.variant('kind', [
	v.strictObject({ kind: v.literal('crop'), capture: index, x: index, y: index, width: count, height: count }),
	v.strictObject({ kind: v.literal('clip'), from: seconds, to: seconds }),
	v.strictObject({ kind: v.literal('page'), page: count }),
	v.strictObject({
		kind: v.literal('palette'),
		indices: v.pipe(v.array(index), v.nonEmpty(), v.check((list) => new Set(list).size === list.length))
	}),
	v.strictObject({ kind: v.literal('font'), index })
]);

/** HTTP의 조건과 원본 이름을 먼저 확인한다. 범위는 해당 항목과 함께 검사한다. */
export function readAssetRequest(raw: unknown) {
	const parsed = v.safeParse(request, raw);
	return parsed.success ? parsed.output : null;
}

/** 직접 올리는 파일의 제목, 출처와 이용 조건. 어느 하나도 비울 수 없다. 파일은 따로 전송한다. 주소에 든 로그인 정보는 저장하지 않는다. */
const source = v.pipe(line, v.check((value) => {
	const url = URL.parse(value.trim());
	return !url?.username && !url?.password;
}));
const upload = v.strictObject({ title: line, source, rights: line });

export function readUploadRequest(raw: unknown) {
	const parsed = v.safeParse(upload, raw);
	return parsed.success ? parsed.output : null;
}

export function readAssetSelection(raw: unknown) {
	const parsed = v.safeParse(selection, raw);
	return parsed.success ? parsed.output : null;
}

/** 테마 출처와 별개로, 같은 매체를 담은 덱을 센다. 같은 해시를 가진 여러 애셋을 임의로 하나로 고르지 않는다. */
export function assetUsage(
	items: readonly { id: string; detail?: unknown }[], decks: readonly { id: string; hashes: string[] }[]
) {
	const byHash = new Map<string, string[]>();
	for (const deck of decks) {
		for (const hash of deck.hashes) {
			const ids = byHash.get(hash) ?? [];
			ids.push(deck.id);
			byHash.set(hash, ids);
		}
	}
	return items.flatMap(({ id, detail }) => {
		if (!id.startsWith('asset-') || !detail || typeof detail !== 'object' || !('kind' in detail) ||
			(detail.kind !== 'image' && detail.kind !== 'video' && detail.kind !== 'svg') ||
			!('value' in detail) || typeof detail.value !== 'string') return [];
		return [{ item: id, decks: byHash.get(detail.value.slice('media:'.length)) ?? [] }];
	});
}

/** 덱마다 애셋이 가진 매체 가운데 그 덱이 쓰는 것이다. 화면이 삭제할 수 있는 애셋을 서버와 같은 재료로 가린다. */
export function assetMedia(items: readonly { id: string; media?: unknown }[], decks: readonly { id: string; hashes: string[] }[]) {
	const held = new Set(items.flatMap(({ id, media }) => id.startsWith('asset-') && Array.isArray(media) ? media.map((ref) => String(ref).slice('media:'.length)) : []));
	return decks.flatMap(({ id, hashes }) => {
		const used = [...new Set(hashes)].filter((hash) => held.has(hash));
		return used.length ? [{ deck: id, hashes: used }] : [];
	});
}

/** 색·서체의 사용을 같은 문자열만으로 추측하지 않는다. */
const slug = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));
const usage = v.object({ assetUsage: v.array(v.object({ item: slug, decks: v.array(slug) })) });

export function readAssetUsage(raw: unknown) {
	const parsed = v.safeParse(usage, raw);
	return parsed.success ? parsed.output.assetUsage : null;
}

const media = v.object({ deckMedia: v.array(v.object({ deck: slug, hashes: v.array(v.string()) })) });

export function readDeckMedia(raw: unknown) {
	const parsed = v.safeParse(media, raw);
	return parsed.success ? parsed.output.deckMedia : null;
}
