import { describe, expect, it } from 'vitest';
import {
	EmbedBlobUrl,
	EmbedDataUrl,
	FolderMode,
	InlineMode,
	MediaUse,
	ReadsPixels,
	SideFile,
	UrlOnly,
	type MediaPlan
} from './bake.model.ts';
import { InvalidValue, MediaHash } from './bake.values.ts';
import { planMedia } from './media-plan.decide.ts';

const hashOf = (hex: string): MediaHash => {
	const hash = MediaHash.parseRef(`media:${hex}`);
	if (hash instanceof InvalidValue) throw new Error(`시험의 해시가 틀렸다: ${hex}`);
	return hash;
};

const VIDEO = hashOf('a'.repeat(64));
const IMAGE = hashOf('b'.repeat(64));
const OTHER = hashOf('c'.repeat(64));

const use = (hash: MediaHash, pixels: boolean): MediaUse =>
	new MediaUse(hash, pixels ? new ReadsPixels() : new UrlOnly());

const placementName = (placement: MediaPlan['items'][number]['placement']): string => {
	if (placement instanceof EmbedDataUrl) return 'EmbedDataUrl';
	if (placement instanceof EmbedBlobUrl) return 'EmbedBlobUrl';
	if (placement instanceof SideFile) return 'SideFile';
	const never: never = placement;
	return never;
};

// 계획을 견주기 쉬운 꼴로 푼다
const rows = (plan: MediaPlan): [string, string][] =>
	plan.items.map((item) => [item.hash.hex, placementName(item.placement)]);

describe('planMedia', () => {
	it('inline 은 모든 매체를 넣는다', () => {
		const refs = [use(VIDEO, false), use(IMAGE, true)];
		expect(rows(planMedia(refs, new InlineMode(), new EmbedBlobUrl()))).toEqual([
			[VIDEO.hex, 'EmbedBlobUrl'],
			[IMAGE.hex, 'EmbedBlobUrl']
		]);
		expect(rows(planMedia(refs, new InlineMode(), new EmbedDataUrl()))).toEqual([
			[VIDEO.hex, 'EmbedDataUrl'],
			[IMAGE.hex, 'EmbedDataUrl']
		]);
	});

	it('folder 는 pixels:true 인 매체만 넣고 나머지는 옆 파일로 둔다', () => {
		const refs = [use(VIDEO, false), use(IMAGE, true), use(OTHER, false)];
		const plan = planMedia(refs, new FolderMode(), new EmbedDataUrl());
		expect(rows(plan)).toEqual([
			[VIDEO.hex, 'SideFile'],
			[IMAGE.hex, 'EmbedDataUrl'],
			[OTHER.hex, 'SideFile']
		]);
	});

	it('같은 해시가 한 곳에서라도 pixels:true 면 넣는다', () => {
		const refs = [use(IMAGE, false), use(IMAGE, true), use(IMAGE, false)];
		expect(rows(planMedia(refs, new FolderMode(), new EmbedBlobUrl()))).toEqual([[IMAGE.hex, 'EmbedBlobUrl']]);
	});

	it('같은 해시는 처음 나온 차례로 한 번만 둔다', () => {
		const refs = [use(IMAGE, false), use(VIDEO, false), use(IMAGE, false), use(OTHER, true), use(VIDEO, true)];
		expect(rows(planMedia(refs, new FolderMode(), new EmbedDataUrl()))).toEqual([
			[IMAGE.hex, 'SideFile'],
			[VIDEO.hex, 'EmbedDataUrl'],
			[OTHER.hex, 'EmbedDataUrl']
		]);
		expect(planMedia([], new InlineMode(), new EmbedDataUrl()).items).toEqual([]);
	});
});
