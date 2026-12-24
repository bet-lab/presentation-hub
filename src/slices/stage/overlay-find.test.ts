// 덧씌운 값이 걸릴 요소를 찾는 규칙(설계 6.3의 표). 엉뚱한 요소에 걸리는 것보다 걸리지 않는 것이 낫다.
import { describe, expect, it } from 'vitest';
import { readAdjust } from './deck-plan.wire.ts';
import { createFinder, readScreen } from './overlay-find.client.ts';
import { InvalidValue, SceneProps } from './scene-input.values.ts';

type Place = { at: string; text?: string; tag?: string; of?: number };

/** 화면(html)에서 자리마다 걸린 요소. 요소는 id 로 적고, 찾지 못했으면 빈 목록이다 */
function found(html: string, props: Record<string, unknown>, ...places: Place[]): string[][] {
	const root = document.createElement('div');
	root.innerHTML = html;
	const adjust = readAdjust(places.map((place) => ({ ...place, size: 40 })));
	const content = SceneProps.parse(props);
	if (adjust instanceof InvalidValue || content instanceof InvalidValue) throw new Error('시험의 값이 틀렸다');
	return createFinder(adjust, content)(readScreen(root)).map((elements) => elements.map((seen) => seen.element.id));
}

describe('칸의 자리로 찾기', () => {
	it('칸 하나: 그 칸의 지금 글을 보이는 요소에 건다. 글을 고쳐도 따라간다', () => {
		const html = '<main id="m"><h1 id="a">고친 제목</h1><p id="b">본문</p></main>';
		expect(found(html, { title: '고친 제목', body: '본문' }, { at: '/title' })).toEqual([['a']]);
		expect(found(html, { title: '고친 제목', body: '본문' }, { at: '/title', text: '옛 제목' })).toEqual([['a']]);
	});

	it('목록 칸 전체: 그 칸의 글을 보이는 모든 요소에 건다', () => {
		const props = { titles: ['하나', '둘'], note: '셋' };
		expect(found('<h1 id="a">하나</h1><h1 id="b">둘</h1><p id="c">셋</p>', props, { at: '/titles' })).toEqual([['a', 'b']]);
		// 멈춤점마다 하나씩 서거나, 바뀌는 사이에 둘이 겹쳐도 같다
		expect(found('<h1 id="b">둘</h1><p id="c">셋</p>', props, { at: '/titles' })).toEqual([['b']]);
	});

	it('목록 칸 전체: 같은 글이 되풀이되어도 모두 그 칸의 글이면 건다', () => {
		expect(found('<h1 id="a">하나</h1>', { titles: ['하나', '둘', '하나'] }, { at: '/titles' })).toEqual([['a']]);
	});

	it('목록의 한 항목: 그 항목의 글을 보이는 요소에만 건다', () => {
		const html = '<ul id="u"><li id="a">가</li><li id="b">나</li><li id="c">다</li></ul>';
		expect(found(html, { points: ['가', '나', '다'] }, { at: '/points/1', text: '나' })).toEqual([['b']]);
		expect(found(html, { points: ['가', '나', '다'] }, { at: '/points/1' })).toEqual([['b']]);
	});

	it('목록의 항목을 끼우거나 옮기면 적어 둔 글을 따라간다', () => {
		const point = { at: '/points/1', text: '나' };
		expect(found('<li id="z">새</li><li id="a">가</li><li id="b">나</li>', { points: ['새', '가', '나'] }, point)).toEqual([['b']]);
		expect(found('<li id="b">나</li><li id="a">가</li>', { points: ['나', '가'] }, point)).toEqual([['b']]);
		// 뒤쪽 항목이 지워져 번호가 목록 밖이 된 때도 같다
		expect(found('<li id="b">나</li>', { points: ['나'] }, point)).toEqual([['b']]);
	});

	it('목록의 항목을 지우면 다른 항목에 걸지 않는다. 하나를 빼고 하나를 더해 수가 그대로여도 같다', () => {
		const point = { at: '/points/1', text: '나' };
		expect(found('<li id="a">가</li><li id="c">다</li>', { points: ['가', '다'] }, point)).toEqual([[]]);
		expect(found('<li id="a">가</li><li id="d">라</li>', { points: ['가', '라'] }, point)).toEqual([[]]);
	});

	it('목록에서 적어 둔 글의 항목이 여럿이 되어 가릴 수 없으면 걸지 않는다', () => {
		expect(found('<li id="a">나</li><li id="b">가</li><li id="c">나</li>', { points: ['나', '가', '나'] }, { at: '/points/1', text: '나' })).toEqual([[]]);
	});

	it('객체 목록의 칸도 적어 둔 글을 따라가고, 상자째 가리킨 항목은 그 안의 글로 견준다', () => {
		const steps = [{ title: '모으기', note: '첫 주' }, { title: '고르기', note: '둘째 주' }];
		const html = '<b id="a">모으기</b><i id="b">첫 주</i><b id="c">고르기</b><i id="d">둘째 주</i>';
		expect(found(html, { steps }, { at: '/steps/0/title', text: '고르기' })).toEqual([['c']]);
		expect(found(html, { steps }, { at: '/steps/0', text: '둘째 주' })).toEqual([['c', 'd']]);
	});

	it('내용의 여러 자리에 같은 글이 있으면 모두 한 목록에 있고 요소의 수가 같을 때만 차례로 짝짓는다', () => {
		const two = '<li id="a">같음</li><li id="b">다름</li><li id="c">같음</li>';
		const points = ['같음', '다름', '같음'];
		expect(found(two, { points }, { at: '/points/2', text: '같음' }, { at: '/points/0', text: '같음' })).toEqual([['c'], ['a']]);
		// 하나만 보이면 어느 항목인지 모른다
		expect(found('<li id="a">같음</li>', { points }, { at: '/points/2', text: '같음' })).toEqual([[]]);
		// 다른 칸에도 같은 글이 있으면 수가 같아도 걸지 않는다
		expect(found('<h1 id="t">같음</h1><li id="a">같음</li>', { title: '같음', points: ['같음'] }, { at: '/title' }, { at: '/points/0' })).toEqual([[], []]);
		// 한 항목 안의 두 칸이 같은 글이어도 같다
		expect(found('<b id="a">같음</b><i id="b">같음</i>', { steps: [{ title: '같음', note: '같음' }] }, { at: '/steps/0/title' })).toEqual([[]]);
	});

	it('글은 요소가 직접 가진 글을 먼저 견주고, 없으면 안의 글 전체가 같은 가장 안쪽 요소에 건다', () => {
		expect(found('<p id="p">12<small id="s">%</small></p>', { value: '12', unit: '%' }, { at: '/value' }, { at: '/unit' })).toEqual([['p'], ['s']]);
		const words = '<div id="o"><h1 id="h"><span id="a">물은</span> <span id="b">흐른다</span></h1></div>';
		expect(found(words, { title: '물은 흐른다' }, { at: '/title' })).toEqual([['h']]);
		// 글자마다 쪼갠 제목
		expect(found('<h1 id="h"><i id="a">물</i><i id="b">은</i></h1>', { title: '물은' }, { at: '/title' })).toEqual([['h']]);
	});

	it('다른 칸의 글을 쪼개 보이는 요소에는 걸지 않는다', () => {
		const html = '<p id="p">안녕 <b id="b">여러분</b></p><p id="q">안녕</p>';
		expect(found(html, { greeting: '안녕', line: '안녕 여러분' }, { at: '/greeting' })).toEqual([['q']]);
	});

	it('다른 칸의 글을 낱말이나 글자로 쪼갠 조각에는 걸지 않는다', () => {
		const points = ['모델', '모델 크기'];
		const first = { at: '/points/0', text: '모델' };
		const second = '<li id="b"><span id="b1">모델</span> <span id="b2">크기</span></li>';
		expect(found(`<li id="a"><span id="a1">모델</span></li>${second}`, { points }, first, { at: '/points/1' })).toEqual([['a1'], ['b']]);
		// 첫 항목이 아직 서지 않은 멈춤점
		expect(found(second, { points }, first)).toEqual([[]]);
		// 문장에서 강조한 낱말, 글자까지 다시 쪼갠 낱말
		const props = { name: '모델', line: '중요한 모델' };
		expect(found('<p id="a">모델</p><p id="b">중요한 <b id="c">모델</b></p>', props, { at: '/name' })).toEqual([['a']]);
		expect(found('<h2><b>중요한</b> <b id="w"><i>모</i><i>델</i></b></h2>', props, { at: '/name' })).toEqual([[]]);
		// 장면이 칸의 자리를 적은 조각은 그 칸의 것이다
		expect(found('<p>중요한 <b id="c" data-object-from="/name">모델</b></p>', props, { at: '/name' })).toEqual([['c']]);
	});

	it('번호를 붙이거나 강조 표시를 걷어 내고 그린 글의 조각에도 걸지 않는다', () => {
		const numbered = '<li id="b"><i>2</i><span id="b1">모델</span> <span id="b2">크기</span></li>';
		const points = ['모델', '모델 크기'];
		expect(found(`<li id="a"><i>1</i><span id="a1">모델</span></li>${numbered}`, { points }, { at: '/points/0' })).toEqual([['a1']]);
		const sentence = '<p id="b">중요한 <b id="c">모델</b></p>';
		const emphasized = { name: '모델', line: '중요한 **모델**' };
		expect(found(`<h1 id="a">모델</h1>${sentence}`, emphasized, { at: '/name' })).toEqual([['a']]);
		expect(found(sentence, emphasized, { at: '/name' })).toEqual([[]]);
		expect(found('<p><b id="c">모델</b> 크기</p>', { name: '모델', line: '{모델} 크기' }, { at: '/name' })).toEqual([[]]);
		// 강조하지 않은 쪽의 글이 다른 칸의 글과 같을 때
		expect(found(sentence, { word: '중요한', line: '중요한 **모델**' }, { at: '/word' })).toEqual([[]]);
	});

	it('장면이 걷어 내고 그린 강조 표시는 빼고 견준다. 표시째 그린 글도 찾는다', () => {
		const titles = ['**핵심** 값', '두 번째 제목'];
		const first = { at: '/titles/0', text: '**핵심** 값' };
		expect(found('<h1 id="a">핵심 값</h1>', { titles }, first, { at: '/titles' }, { at: '/titles/1' })).toEqual([['a'], ['a'], []]);
		expect(found('<h1 id="a"><b id="b">핵심</b> <i>값</i></h1>', { titles }, first)).toEqual([['a']]);
		expect(found('<h1 id="a">**핵심** 값</h1>', { titles }, first)).toEqual([['a']]);
		expect(found('<h1 id="a">두 번째 제목</h1>', { titles }, first)).toEqual([[]]);
		// 괄호와 수식의 기호, 두 줄에 걸친 강조, 낱말 사이에 넣은 보이지 않는 글자
		const note = (text: string, html: string) => found(`<p id="a">${html}</p>`, { note: text }, { at: '/note' });
		expect(note('[비슷한 크기]의 {건물}', '비슷한 크기의 건물')).toEqual([['a']]);
		expect(note('목표 $y_{L+1:H}$', '목표 y<sub>L+1:H</sub>')).toEqual([['a']]);
		expect(note('**첫 줄\n둘째** 줄', '첫 줄<br>둘째 줄')).toEqual([['a']]);
		expect(note('per-target model', 'per\u2060-\u2060target model')).toEqual([['a']]);
	});

	it('표시를 걷은 글이 다른 칸의 글과 같으면 어느 칸인지 가리지 않는다', () => {
		expect(found('<h1 id="a">핵심 값</h1>', { title: '**핵심** 값', note: '핵심 값' }, { at: '/title' }, { at: '/note' })).toEqual([[], []]);
	});

	it('값에 붙은 기호는 표시가 아니다', () => {
		expect(found('<b id="a">5%</b><b id="b">12</b>', { rate: '~5%', price: '$12' }, { at: '/rate' }, { at: '/price' })).toEqual([[], []]);
	});

	it('번호나 단위를 곁에 둔 글은 조각이 아니다', () => {
		const ranked = '<li id="r"><i id="n">2</i><span id="s">모델</span></li>';
		expect(found(ranked, { rank: 2, name: '모델' }, { at: '/rank' }, { at: '/name' })).toEqual([['n'], ['s']]);
		expect(found('<li id="r"><i>2</i>모델</li>', { name: '모델' }, { at: '/name' })).toEqual([['r']]);
		// 숫자만 다른 글과 기호만 다른 글은 다른 글이다
		expect(found('<p id="p">12<small id="s">%</small></p>', { value: '12', label: '12%' }, { at: '/value' }, { at: '/label' })).toEqual([[], ['p']]);
	});

	it('한 항목을 두 곳에 보여 수가 우연히 맞으면 짝짓지 않는다', () => {
		const html = '<ol><li id="n">공통</li></ol><section><h2 id="t">공통</h2></section>';
		expect(found(html, { points: ['공통', '다름', '공통'] }, { at: '/points/0' }, { at: '/points/2' })).toEqual([[], []]);
	});

	it('제목과 한 항목의 글이 같으면, 같은 목록의 다른 항목이 놓인 자리에서 센 요소가 그 항목이고 남은 하나가 제목이다', () => {
		const props = { title: '같음', points: ['다름', '같음', '셋째'] };
		const html = '<h1 id="t">같음</h1><ul><li id="a">다름</li><li id="b">같음</li><li id="c">셋째</li></ul>';
		const places = [{ at: '/title' }, { at: '/points/1', text: '같음' }, { at: '/points' }];
		expect(found(html, props, ...places)).toEqual([['t'], ['b'], ['a', 'b', 'c']]);
		// 항목이 자리를 옮겨도 옮겨 간 항목을 따라간다
		expect(found('<h1 id="t">같음</h1><ul><li id="b">같음</li><li id="a">다름</li></ul>', { title: '같음', points: ['같음', '다름'] }, ...places)).toEqual([['t'], ['b'], ['b', 'a']]);
		// 제목이 아직 서지 않았으면 제목은 없다
		expect(found('<ul><li id="a">다름</li><li id="b">같음</li></ul>', props, ...places)).toEqual([[], ['b'], ['a', 'b']]);
		// 그 항목이 아직 서지 않은 멈춤점. 다른 항목과 꼴이 다른 요소는 그 목록의 항목이 아니다
		expect(found('<h1 id="t">같음</h1><ul><li id="a">다름</li></ul>', props, ...places)).toEqual([['t'], [], ['a']]);
		// 견줄 항목이 하나도 없으면 제목인지 항목인지 모른다
		expect(found('<h1 id="t">같음</h1>', props, ...places)).toEqual([[], [], []]);
	});

	it('한 항목의 두 칸이 같은 글이면 다른 항목의 같은 칸이 놓인 자리로 가린다', () => {
		const steps = [{ title: '같음', note: '같음' }, { title: '고르기', note: '둘째 주' }];
		const html = '<ol><li><b id="a">같음</b><i id="b">같음</i></li><li><b id="c">고르기</b><i id="d">둘째 주</i></li></ol>';
		expect(found(html, { steps }, { at: '/steps/0/title' }, { at: '/steps/0/note' }, { at: '/steps/0' })).toEqual([['a'], ['b'], ['a', 'b']]);
	});

	it('다른 항목이 놓인 자리로 가릴 수 없으면 걸지 않는다', () => {
		const both = [{ at: '/title' }, { at: '/points/1' }];
		// 두 단으로 나눠 놓은 목록은 항목 번호의 차이와 놓인 자리의 차이가 다르다
		const grid = '<h1>같음</h1><div><p>가</p><p>같음</p></div><div><p>나</p><p>다</p></div>';
		expect(found(grid, { title: '같음', points: ['가', '같음', '나', '다'] }, ...both)).toEqual([[], []]);
		// 다른 항목의 글도 되풀이되면 견줄 자리가 없다
		expect(found('<h1>같음</h1><p>가</p><p>같음</p><p>가</p>', { title: '같음', points: ['가', '같음', '가'] }, ...both)).toEqual([[], []]);
		// 두 목록이 한 요소를 저마다 제 항목이라고 하면 어느 쪽인지 모른다
		const shared = '<div><p>같음</p><p>가</p></div><div><p>나</p></div>';
		expect(found(shared, { labels: ['같음', '가'], names: ['같음', '나'] }, { at: '/labels/0' }, { at: '/names/0' })).toEqual([[], []]);
	});

	it('줄바꿈이 든 글은 한 요소에 담겨도, 한 줄씩 나뉘어도 찾는다', () => {
		const props = { title: '첫 줄\n둘째 줄' };
		expect(found('<h1 id="h">첫 줄<br id="r">둘째 줄</h1>', props, { at: '/title' })).toEqual([['h']]);
		expect(found('<h1 id="h">첫 줄\n둘째 줄</h1>', props, { at: '/title' })).toEqual([['h']]);
		expect(found('<h1 id="h"><span id="a">첫 줄</span><span id="b">둘째 줄</span></h1>', props, { at: '/title' })).toEqual([['h']]);
		expect(found('<div id="d"><p id="a">첫 줄</p><hr id="r"></div><p id="b">둘째 줄</p>', props, { at: '/title' })).toEqual([['a', 'b']]);
		// 지금 한 줄만 보인다
		expect(found('<p id="b">둘째 줄</p>', props, { at: '/title' })).toEqual([['b']]);
	});

	it('80자가 넘는 글과 빈칸이 다른 글도 같은 글로 본다', () => {
		const long = '가나다라 '.repeat(30).trim();
		expect(found(`<p id="p">  ${long}\n </p>`, { body: long }, { at: '/body' })).toEqual([['p']]);
	});

	it('수를 담은 칸은 그 수를 그대로 보이는 요소를 찾는다', () => {
		expect(found('<b id="a">12</b><b id="b">30</b>', { values: [12, 30], x: 12 }, { at: '/values/1' }, { at: '/values/0' })).toEqual([['b'], ['a']]);
		// 좌표로만 쓰는 수는 보이는 요소가 없다
		expect(found('<b id="a">12</b><b id="b">30</b>', { values: [12, 30], x: 12 }, { at: '/x' })).toEqual([[]]);
		// 글의 칸은 화면에 보이지 않는 수와 겹쳐도 찾는다
		expect(found('<b id="a">12</b>', { label: '12', x: 12 }, { at: '/label' })).toEqual([['a']]);
	});

	it('내용에 없는 칸과 지금 화면에 없는 글에는 걸지 않는다', () => {
		expect(found('<h1 id="a">제목</h1>', { title: '제목', note: '노트' }, { at: '/heading' }, { at: '/title/0' }, { at: '/note' })).toEqual([[], [], []]);
	});

	it('이름에 ~ 와 / 가 든 칸도 가리킨다', () => {
		expect(found('<p id="p">값</p>', { 'a/b~c': '값' }, { at: '/a~1b~0c' })).toEqual([['p']]);
	});
});

describe('data-object-from', () => {
	it('장면이 적은 자리가 글보다 먼저다', () => {
		const html = '<p id="t">96</p><strong id="n" data-object-from="/value">37</strong><img id="i" data-object-from="/image">';
		const props = { value: '96', image: 'media:x', note: '96' };
		expect(found(html, props, { at: '/value' }, { at: '/image' })).toEqual([['n'], ['i']]);
		// 자리를 적은 칸을 빼면 남은 글은 하나뿐이라 가릴 수 있다
		expect(found(html, props, { at: '/note' })).toEqual([['t']]);
	});

	it('목록 칸 전체는 그 안의 자리를 적은 요소를 모두 고른다', () => {
		const html = '<div id="a" data-object-from="/boxes/0">글</div><div id="b" data-object-from="/boxes/1"><p id="p">글</p></div>';
		const props = { boxes: [{ text: '글' }, { text: '글' }] };
		expect(found(html, props, { at: '/boxes' }, { at: '/boxes/1', text: '글' }, { at: '/boxes/1/text' })).toEqual([['a', 'b'], ['b'], ['p']]);
	});

	it('항목이 옮겨졌으면 옮겨진 자리를 적은 요소를 고른다', () => {
		const html = '<div id="a" data-object-from="/boxes/0">새 글</div><div id="b" data-object-from="/boxes/1">글</div>';
		expect(found(html, { boxes: [{ text: '새 글' }, { text: '글' }] }, { at: '/boxes/0', text: '글' })).toEqual([['b']]);
	});

	it('자리를 잘못 적은 요소는 적지 않은 것으로 본다', () => {
		expect(found('<p id="p" data-object-from="title">제목</p>', { title: '제목' }, { at: '/title' })).toEqual([['p']]);
	});
});

describe('자식 차례로 찾기', () => {
	it('그 자리의 태그와 글이 같으면 건다. 요소 자식만 센다', () => {
		const html = '앞 글 <!-- 말 --><div id="d"> <p id="a">눈금</p> <p id="b">눈금</p></div>';
		expect(found(html, {}, { at: '1/2', tag: 'p', of: 2, text: '눈금' })).toEqual([['b']]);
		expect(found(html, {}, { at: '1/2', tag: 'P', of: 2, text: '눈금' })).toEqual([['b']]);
	});

	it('요소가 옮겨졌으면 태그와 글이 같은 하나뿐인 요소에 건다', () => {
		expect(found('<p id="z">앞</p><p id="a">단위: mm</p>', {}, { at: '1', tag: 'p', of: 1, text: '단위: mm' })).toEqual([['a']]);
		// 태그가 다르면 같은 글이라도 아니다
		expect(found('<p id="z">앞</p><b id="a">단위: mm</b>', { z: '앞' }, { at: '1', tag: 'p', of: 1, text: '단위: mm' })).toEqual([[]]);
	});

	it('적어 둔 자리에 그 글이 그대로 있으면, 같은 글을 통째로 가진 다른 요소가 있어도 그 자리다', () => {
		const html = '<h1 id="ghost">제목</h1><h1 id="a"><i>제</i><i>목</i></h1>';
		expect(found(html, {}, { at: '2', tag: 'h1', of: 2, text: '제목' }, { at: '1', tag: 'h1', of: 2, text: '제목' })).toEqual([['a'], ['ghost']]);
	});

	it('같은 글이 여럿이고 자리가 밀렸으면 걸지 않는다', () => {
		const item = { at: '2', tag: 'p', of: 2, text: '눈금' };
		expect(found('<p id="z">앞</p><p id="a">눈금</p><p id="b">눈금</p>', {}, item)).toEqual([[]]);
	});

	it('올라가는 숫자처럼 글이 바뀌어도 자리와 형제의 수가 같으면 건다', () => {
		expect(found('<p id="a">37%</p><p id="b">명</p>', {}, { at: '1', tag: 'p', of: 2, text: '100%' })).toEqual([['a']]);
		// 다 올라간 값과 같은 글이 다른 자리에 있으면 어느 쪽인지 모른다
		expect(found('<p id="a">37%</p><p id="b">100%</p>', {}, { at: '1', tag: 'p', of: 2, text: '100%' })).toEqual([[]]);
	});

	it('적어 둔 글이 내용에서 사라지고 그 자리에 내용의 다른 글이 들어와 있으면 걸지 않는다', () => {
		const item = { at: '1/2', tag: 'li', of: 2, text: '나' };
		const html = '<ul id="u"><li id="a">가</li><li id="d">라</li></ul>';
		expect(found(html, { points: ['가', '라'] }, item)).toEqual([[]]);
		// 적어 둔 글이 아직 내용에 있으면 진행도에 따라 바뀐 것이다
		expect(found(html, { points: ['가', '라', '나'] }, item)).toEqual([['d']]);
		// 그 자리의 글이 내용의 글이 아니면 장면이 만든 글이 바뀐 것이다
		expect(found(html, { points: ['가'] }, item)).toEqual([['d']]);
		// 강조 표시를 걷고 그린 글도 내용의 글이다
		expect(found(html, { points: ['가', '**라**'] }, item)).toEqual([[]]);
	});

	it('글이 없는 그림과 묶음은 태그와 형제의 수로 찾는다', () => {
		const html = '<div id="d"><img id="a"><img id="b"></div>';
		expect(found(html, {}, { at: '1/2', tag: 'img', of: 2 })).toEqual([['b']]);
		expect(found(html, {}, { at: '1/2', tag: 'img', of: 3 })).toEqual([[]]);
		expect(found(html, {}, { at: '1/2', tag: 'video', of: 2 })).toEqual([[]]);
		expect(found(html, {}, { at: '1/3', tag: 'img', of: 2 })).toEqual([[]]);
	});

	it('글도 형제의 수도 없으면 태그가 같은 그 자리에 건다', () => {
		expect(found('<p id="a">가</p><p id="b">나</p>', { points: ['가', '나'] }, { at: '2', tag: 'p' })).toEqual([['b']]);
		expect(found('<p id="a">가</p>', {}, { at: '2', tag: 'p' })).toEqual([[]]);
	});

	it('장면을 바꾸면 그 자리에 든 내용의 글에 걸지 않는다', () => {
		const html = '<section id="s"><h1 id="h">새 제목</h1></section>';
		expect(found(html, { title: '새 제목' }, { at: '1/1', tag: 'h1', of: 1, text: '눈금 이름' })).toEqual([[]]);
	});
});
