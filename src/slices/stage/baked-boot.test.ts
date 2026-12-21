/** 구운 덱은 내장 모듈과 매체 표만 읽는다. 이름과 해시가 잘못돼도 외부 주소로 대체하지 않는다. */
import { describe, expect, it } from 'vitest';
import { BootRejected } from './boot.model.ts';
import { readBakedBoot } from './boot.wire.ts';
import { bakedMediaResolver, derivedMediaResolver } from './media.client.ts';
import type { BakedDeckDataJson } from './player.client.ts';

const data: BakedDeckDataJson = {
	deck: { theme: 'default' },
	sceneMetas: { scenes: [] },
	presenter: { title: '발표', canvas: { w: 1280, h: 720 }, stops: [] },
	aliases: {}
};

describe('구운 덱의 부트 값', () => {
	it('여러 원본이 같은 그림으로 선택돼도 다른 원본의 별칭을 다시 따라가지 않는다', () => {
		const chosen = 'f'.repeat(64);
		const other = 'e'.repeat(64);
		const originals = Array.from({ length: 64 }, (_, n) => n.toString(16).padStart(64, '0'));
		const aliases = { ...Object.fromEntries(originals.map((hash) => [hash, chosen])), [chosen]: other };
		const media = { [chosen]: { url: `media/${chosen}.avif` }, [other]: { url: 'data:image/png;base64,AA==' } };
		const boot = readBakedBoot(JSON.stringify({ data: { ...data, aliases }, media }), ['title']);
		if (boot instanceof BootRejected) throw new Error('매체 표를 읽지 못했다');
		const resolve = derivedMediaResolver(boot.aliases, bakedMediaResolver(boot.media));
		for (const original of originals) expect(resolve('media:' + original)).toBe(media[chosen]?.url);
		expect(resolve('media:' + chosen)).toBe(media[other]?.url);
	});

	it('세대 주소, 잘못된 장면 이름과 메타 목록, 빈 제목, 파일에 없는 별칭을 한번에 거절한다', () => {
		const from = 'a'.repeat(64);
		const broken = {
			...data,
			scenes: { title: { js: 'https://example.test/entry.js' } },
			sceneMetas: {},
			presenter: { ...data.presenter, title: ' ' },
			aliases: { [from]: 'b'.repeat(64) }
		};
		const boot = readBakedBoot(JSON.stringify({ data: broken, media: {} }), ['Title']);
		if (!(boot instanceof BootRejected)) throw new Error('틀린 부트 값이 통과했다');
		expect(boot.fields.map((field) => field.text).sort()).toEqual([
			'aliases.' + from, 'presenter.title', 'sceneMetas', 'scenes', 'scenes.Title'
		]);
	});

	it('선택한 해시의 옆 파일과 내장 주소 외에는 매체 주소로 읽지 않는다', () => {
		const hash = 'a'.repeat(64);
		for (const url of ['https://example.test/a', '../media/' + hash + '.png', 'media/' + 'b'.repeat(64) + '.png', 'file:///a', 'blob:null/a']) {
			expect(() => bakedMediaResolver({ [hash]: { url } }), url).toThrow('매체 표');
		}
	});
});
