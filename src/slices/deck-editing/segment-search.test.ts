import { expect, it } from 'vitest';
import type { SegmentJson } from './format.wire.ts';
import type { FieldJson } from './ports.ts';
import { searchRows } from './segment-search.client.ts';

const text: FieldJson = { kind: 'text', label: '글', description: null };
const fields: Record<string, FieldJson> = {
	title: text,
	points: { kind: 'list', description: null, item: text },
	picture: { kind: 'media', label: '그림', description: null, pixels: true },
	tone: { kind: 'color', label: '색', description: null, options: ['--color-accent'] },
	boxes: { kind: 'list', description: null, item: {
		kind: 'variant', label: '상자', description: null, tag: 'kind',
		cases: { text: { text, font: { kind: 'select', label: '글꼴', description: null, options: ['--font-mono'] } }, shape: { fill: text } }
	} }
};
const media = 'media:' + 'a'.repeat(64);
const segment = (id: string, rest: Partial<SegmentJson>): SegmentJson => ({ id, scene: 'board', sceneVersion: 1, seed: 0, props: {}, beats: [], ...rest });
const rows = [
	segment('cover', { props: { title: '한 줄 규칙' }, notes: '인사하고 오늘 볼 그림을 보인다.' }),
	segment('life', { props: { title: '생명 게임', points: ['살아 있는 칸은 이웃이 둘이나 셋이면 살아남는다', '죽은 칸은 이웃이 꼭 셋이면 살아난다'], picture: media, tone: '--color-accent' },
		beats: [{ at: 0.5, notes: '두 줄을  읽고\n영상을 튼다.' }] }),
	segment('proof', { props: { title: '2번 증명', boxes: [{ kind: 'text', text: '규칙 110 Cook 증명', font: '--font-mono' }] }, source: 'Complex Systems, 2004' }),
	segment('old', { scene: 'gone', props: { title: '사라진 장면', body: { words: ['남은 글'] }, ink: '#1a2b3c', image: media, color: '--color-text-muted' } })
].map((row, index) => ({ id: row.id, title: String(row.props.title), scene: row.scene === 'gone' ? 'gone' : '패닝 보드', index, segment: row }));

/** 찾은 구간과 그 아래에 보일 글. 맞은 낱말은 대괄호로 감싼다 */
const find = (query: string) => searchRows(rows, query, (scene) => scene === 'board' ? fields : undefined).map(({ row, excerpt }) =>
	row.id + (excerpt ? ` ${excerpt.place} · ${excerpt.parts.map(({ text: part, hit }) => hit ? '[' + part + ']' : part).join('')}` : ''));

it.each<[string, string, string[]]>([
	['빈 검색어는 모두 덱의 차례로 보이고 글을 붙이지 않는다', '  ', ['cover', 'life', 'proof', 'old']],
	['제목에서 찾으면 글을 붙이지 않는다', '생명', ['life']],
	['본문은 목록 속까지 찾고, 맞은 낱말 앞을 줄여 보인다', '살아난다', ['life 본문 · …꼭 셋이면 [살아난다]']],
	['갈래 속의 글도 찾고 대소문자를 가리지 않는다', 'cook', ['proof 본문 · 규칙 110 [Cook] 증명']],
	['구간 노트를 찾는다', '인사', ['cover 노트 · [인사]하고 오늘 볼 그림을 보인다.']],
	['멈춤점 노트를 찾고 겹친 빈칸과 줄바꿈은 한 칸으로 적는다', '읽고 영상을', ['life 노트 · 두 줄을 [읽고] [영상을] 튼다.']],
	['출처를 찾는다', 'complex', ['proof 출처 · [Complex] Systems, 2004']],
	['장면 이름을 찾는다', '패닝', ['cover 컴포넌트 · [패닝] 보드', 'life 컴포넌트 · [패닝] 보드', 'proof 컴포넌트 · [패닝] 보드']],
	['구간 id를 찾는다', 'proof', ['proof id · [proof]']],
	['장면 이름과 id는 제목이나 본문의 낱말과 섞어 찾지 않는다', '증명 보드', []],
	['장면 이름의 낱말을 모두 적으면 찾는다', '보드 패닝', ['cover 컴포넌트 · [패닝] [보드]', 'life 컴포넌트 · [패닝] [보드]', 'proof 컴포넌트 · [패닝] [보드]']],
	['띄어 쓴 낱말은 자리가 달라도 모두 들어 있으면 찾고, 제목에 없는 낱말의 자리를 보인다', '그림을 규칙', ['cover 노트 · 인사하고 오늘 볼 [그림을] 보인다.']],
	['낱말 하나라도 없으면 찾지 않는다', '규칙 없는말', []],
	['매체 참조, 색과 글꼴 이름은 찾지 않는다', 'media', []],
	['색 이름은 찾지 않는다', 'accent', []],
	['글꼴 이름은 찾지 않는다', 'mono', []],
	['장면이 없어진 구간도 남은 글은 찾는다', '남은', ['old 본문 · [남은] 글']],
	['장면이 없어진 구간의 색 값과 이름은 찾지 않는다', '#1a2b3c', []],
	['장면이 없어진 구간의 색 이름은 찾지 않는다', 'muted', []],
	['번호를 적으면 그 구간이 맨 위이고, 그 수가 든 구간이 덱의 차례로 뒤따른다', '2', ['life', 'proof']],
	['없는 번호는 글에서만 찾는다', '110', ['proof 본문 · 규칙 [110] Cook 증명']],
	['번호 앞의 0은 세지 않는다', '04', ['old', 'proof 출처 · …20[04]']]
])('%s', (_, query, found) => {
	expect(find(query)).toEqual(found);
});

it('자모로 풀어 적은 글도 찾고, 길이가 바뀌는 글자가 있어도 맞은 자리를 옳게 가른다', () => {
	expect(find('살아난다'.normalize('NFD'))).toEqual(['life 본문 · …꼭 셋이면 [살아난다]']);
	const row = { ...rows[0], segment: segment('i', { props: { title: 'x', points: ['İİ 앞 규칙 뒤'] } }), title: 'x' };
	expect(searchRows([row], '규칙', () => fields)[0]?.excerpt?.parts).toEqual([
		{ text: 'İİ 앞 ', hit: false }, { text: '규칙', hit: true }, { text: ' 뒤', hit: false }
	]);
});
