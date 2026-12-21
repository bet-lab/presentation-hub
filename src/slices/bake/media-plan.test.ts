import { describe, expect, it } from 'vitest';
import {
	EmbedBlobUrl,
	EmbedDataUrl,
	EmbedInHtml,
	FolderMode,
	InlineMode,
	MediaUse,
	ReadsPixels,
	SideFile,
	UrlOnly,
	type EmbedForm,
	type MediaPlan,
	type Placement,
	type PlannedPlacement
} from './bake.model.ts';
import { InvalidValue, MediaHash, MediaHashTable, MediaType, OtherFamily, VideoFamily } from './bake.values.ts';
import { placeMedia, planMedia } from './media-plan.decide.ts';
import { exceedsStringLimit, sizeWarning } from './bake.server.ts';

const hashOf = (hex: string): MediaHash => {
	const hash = MediaHash.parseRef(`media:${hex}`);
	if (hash instanceof InvalidValue) throw new Error(`시험의 해시가 틀렸다: ${hex}`);
	return hash;
};

const mimeOf = (raw: string): MediaType => {
	const mime = MediaType.parse(raw);
	if (mime instanceof InvalidValue) throw new Error(`시험의 형식이 틀렸다: ${raw}`);
	return mime;
};

const VIDEO = hashOf('a'.repeat(64));
const IMAGE = hashOf('b'.repeat(64));
const OTHER = hashOf('c'.repeat(64));

const MP4 = mimeOf('video/mp4');
const PNG = mimeOf('image/png');

const use = (hash: MediaHash, pixels: boolean): MediaUse =>
	new MediaUse(hash, pixels ? new ReadsPixels() : new UrlOnly());

const formName = (form: EmbedForm): string => {
	if (form instanceof EmbedDataUrl) return 'data';
	if (form instanceof EmbedBlobUrl) return 'blob';
	const never: never = form;
	return never;
};

const plannedName = (planned: PlannedPlacement): string => {
	if (planned instanceof EmbedInHtml) return `embed:${formName(planned.video)}`;
	if (planned instanceof SideFile) return 'side';
	const never: never = planned;
	return never;
};

const placementName = (placement: Placement): string =>
	placement instanceof SideFile ? 'side' : formName(placement);

// 계획을 견주기 쉬운 꼴로 푼다
const rows = (plan: MediaPlan): [string, string][] =>
	plan.items.map((item) => [item.hash.hex, plannedName(item.placement)]);

describe('MediaHash', () => {
	it('64자 소문자 16진수만 받고, parseHex 와 parseRef 가 같은 sha256 을 준다', () => {
		const hex = 'd'.repeat(64);
		expect(MediaHash.parseHex(hex)).toEqual(MediaHash.parseRef(`media:${hex}`));
		for (const bad of ['D'.repeat(64), 'd'.repeat(63), 'd'.repeat(65), `${'d'.repeat(63)}g`]) {
			expect(MediaHash.parseHex(bad)).toBeInstanceOf(InvalidValue);
		}
		expect(MediaHash.parseRef(hex)).toBeInstanceOf(InvalidValue);
	});

	it('MediaHashTable 은 따로 읽은 같은 해시를 한 칸에 두고, 칸은 처음 넣은 차례를 지킨다', () => {
		const table = new MediaHashTable<string>();
		const first = hashOf(IMAGE.hex);
		table.set(first, 'one');
		table.set(VIDEO, 'two');
		table.set(hashOf(IMAGE.hex), 'three');
		expect(table.get(hashOf(IMAGE.hex))).toBe('three');
		expect(table.get(OTHER)).toBeUndefined();
		const entries = table.entries();
		expect(entries.map(([hash, value]) => [hash.hex, value])).toEqual([
			[IMAGE.hex, 'three'],
			[VIDEO.hex, 'two']
		]);
		expect(entries[0]?.[0]).toBe(first);
	});
});

describe('planMedia', () => {
	it('HTML 과 각 매체의 base64 길이를 더해 문자열 한도를 넘기 전에 가른다', () => {
		expect(exceedsStringLimit([1, 2], 10, 18)).toBe(false);
		expect(exceedsStringLimit([1, 2], 11, 18)).toBe(true);
		expect(exceedsStringLimit([300 * 1024 ** 2, 100 * 1024 ** 2], 1000)).toBe(true);
	});

	it('겹치는 매체를 한 번씩 센 바이트 합계가 50 MiB를 넘을 때만 folder 를 권한다', () => {
		const plan = planMedia([use(VIDEO, false), use(IMAGE, false), use(VIDEO, false)], new InlineMode(), new EmbedBlobUrl());
		const sizes = (extra: number) => plan.items.map(({ hash }) => hash.hex === VIDEO.hex ? 49 * 1024 * 1024 : 1024 * 1024 + extra);
		expect(sizeWarning(sizes(0))).toBeNull();
		expect(sizeWarning(sizes(1))).toContain('52428801');
		expect(sizeWarning(sizes(1))).toContain('--mode folder');
	});

	it('inline 은 모든 매체를 HTML 안에 넣는다', () => {
		const refs = [use(VIDEO, false), use(IMAGE, true)];
		expect(rows(planMedia(refs, new InlineMode(), new EmbedBlobUrl()))).toEqual([
			[VIDEO.hex, 'embed:blob'],
			[IMAGE.hex, 'embed:blob']
		]);
		expect(rows(planMedia(refs, new InlineMode(), new EmbedDataUrl()))).toEqual([
			[VIDEO.hex, 'embed:data'],
			[IMAGE.hex, 'embed:data']
		]);
	});

	it('folder 는 pixels:true 인 매체만 넣고 나머지는 옆 파일로 둔다', () => {
		const refs = [use(VIDEO, false), use(IMAGE, true), use(OTHER, false)];
		const plan = planMedia(refs, new FolderMode(), new EmbedDataUrl());
		expect(rows(plan)).toEqual([
			[VIDEO.hex, 'side'],
			[IMAGE.hex, 'embed:data'],
			[OTHER.hex, 'side']
		]);
	});

	it('같은 해시가 한 곳에서라도 pixels:true 면 넣는다', () => {
		const refs = [use(IMAGE, false), use(IMAGE, true), use(IMAGE, false)];
		expect(rows(planMedia(refs, new FolderMode(), new EmbedBlobUrl()))).toEqual([[IMAGE.hex, 'embed:blob']]);
	});

	it('같은 해시는 따로 읽었어도 처음 나온 차례로 한 번만 둔다', () => {
		const again = hashOf(IMAGE.hex);
		const refs = [use(IMAGE, false), use(VIDEO, false), use(again, false), use(OTHER, true), use(VIDEO, true)];
		expect(rows(planMedia(refs, new FolderMode(), new EmbedDataUrl()))).toEqual([
			[IMAGE.hex, 'side'],
			[VIDEO.hex, 'embed:data'],
			[OTHER.hex, 'embed:data']
		]);
		expect(planMedia([], new InlineMode(), new EmbedDataUrl()).items).toEqual([]);
	});
});

describe('placeMedia', () => {
	it('형식이 video/ 로 시작하면 영상이고, 나머지는 영상이 아니다', () => {
		for (const raw of ['video/mp4', 'video/webm']) expect(mimeOf(raw).family).toBeInstanceOf(VideoFamily);
		for (const raw of ['image/png', 'image/svg+xml', 'audio/mpeg', 'application/octet-stream']) {
			expect(mimeOf(raw).family).toBeInstanceOf(OtherFamily);
		}
	});

	it('inlineVideo 는 영상에만 쓰고 그림은 data URL 로 넣는다', () => {
		for (const form of [new EmbedBlobUrl(), new EmbedDataUrl()]) {
			const [video, image] = planMedia([use(VIDEO, false), use(IMAGE, true)], new InlineMode(), form).items;
			if (video === undefined || image === undefined) throw new Error('계획에 매체가 둘이 아니다');
			const placedVideo = placeMedia(video, MP4.family);
			expect(placedVideo.hash).toBe(VIDEO);
			expect(placementName(placedVideo.placement)).toBe(formName(form));
			expect(placementName(placeMedia(image, PNG.family).placement)).toBe('data');
		}

		// folder 에서 주소로만 쓰는 매체는 옆 파일이고, 픽셀을 읽는 영상은 inlineVideo 를 따른다
		const plan = planMedia([use(VIDEO, false), use(IMAGE, true), use(OTHER, true)], new FolderMode(), new EmbedBlobUrl());
		const families = [MP4.family, PNG.family, MP4.family];
		expect(plan.items.map((item, n) => placementName(placeMedia(item, families[n] ?? PNG.family).placement))).toEqual([
			'side',
			'data',
			'blob'
		]);
	});
});
