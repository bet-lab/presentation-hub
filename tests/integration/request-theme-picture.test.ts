/** 요청 화면의 테마 그림은 테마 화면과 같은 규칙으로 견본의 언어를 고른다. 실제 테마 파일을 읽는 조립부에서 확인한다. */
import { expect, it } from 'vitest';
import { requestApi } from '../../src/apps/requests.server.ts';
import { HUB } from '../helpers/build.ts';

const css = '.ph-theme { --color-accent: #123456; }';
const meta = (id: string, languages?: string[]) => JSON.stringify({
	v: 1, id, name: id + ' 이름', status: 'candidate', sources: [], reinterpret: [], ...(languages && { languages })
});

it('영어만 지원하는 테마와 언어를 적지 않은 --en 테마에만 영어 견본을 알린다', async () => {
	const file = (path: string, text: string) => ({ path, bytes: new TextEncoder().encode(text) });
	const themes: [string, string[]?][] = [['plain'], ['plain--en'], ['english', ['en']], ['both', ['ko', 'en']]];
	const ids = themes.map((_, at) => `467dbaed-428b-4d02-82e5-65276f8ddb5${at}`);
	const rows = await requestApi(HUB).read(null, {
		decks: [], library: [], scenePaths: [],
		themes: themes.flatMap(([id, languages]) => [
			file(`themes/${id}/theme.css`, css), file(`themes/${id}/theme.json`, meta(id, languages))
		]),
		requests: themes.map(([theme], at) => file(`library/requests/${ids[at]}.json`, JSON.stringify({
			id: ids[at], at: '2026-12-22T00:00:00Z', target: { theme }, text: '제목을 줄여 주세요.', status: 'open'
		})))
	});
	const places = Object.fromEntries(rows.map(({ id, place }) => [themes[ids.indexOf(id ?? '')][0], place]));
	expect(places).toEqual({
		plain: { name: 'plain 이름' }, 'plain--en': { name: 'plain--en 이름', lang: 'en' },
		english: { name: 'english 이름', lang: 'en' }, both: { name: 'both 이름' }
	});
});
