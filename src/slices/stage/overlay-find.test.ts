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

	it('같은 글이 가리킨 자리 밖의 칸에도 있으면 어느 칸의 요소인지 몰라 걸지 않는다', () => {
		const html = '<li id="a">같음</li><li id="b">다름</li><li id="c">같음</li>';
		const points = ['같음', '다름', '같음'];
		expect(found(html, { points }, { at: '/points/2', text: '같음' }, { at: '/points/0', text: '같음' }, { at: '/points/1' })).toEqual([[], [], ['b']]);
		// 목록 전체를 가리키면 모두 그 칸의 글이다
		expect(found(html, { points }, { at: '/points' })).toEqual([['a', 'b', 'c']]);
		expect(found('<h1 id="t">같음</h1><li id="a">같음</li>', { title: '같음', points: ['같음'] }, { at: '/title' }, { at: '/points/0' })).toEqual([[], []]);
		// 한 항목 안의 두 칸이 같은 글이면 그 항목만 가리킬 수 있다
		const steps = [{ title: '같음', note: '같음' }];
		expect(found('<b id="a">같음</b><i id="b">같음</i>', { steps }, { at: '/steps/0/title' }, { at: '/steps/0' })).toEqual([[], ['a', 'b']]);
	});

	it('놓인 꼴이 목록처럼 보여도 같은 글의 칸과 요소를 짝짓지 않는다', () => {
		// 한 항목의 두 칸을 한 부모에 평평하게 놓은 목록. 이웃한 두 글이 서로 바뀔 수 있다
		const rows = [{ from: '석탄', to: '가스' }, { from: '가스', to: '수소' }];
		const flat = '<span id="0f">석탄</span><span id="0t">가스</span><span id="1f">가스</span><span id="1t">수소</span>';
		expect(found(flat, { rows }, { at: '/rows/0/to' }, { at: '/rows/1/from' }, { at: '/rows/0/from' })).toEqual([[], [], ['0f']]);
		// 둘째 항목이 아직 서지 않았는데 같은 글을 보이는 다른 칸이 있는 멈춤점
		const points = ['가', '같음'];
		const early = [{ at: '/points/1', text: '같음' }, { at: '/points' }, { at: '/note' }];
		expect(found('<p id="0">가</p><p id="n">같음</p>', { points, note: '같음' }, ...early)).toEqual([[], ['0'], []]);
		// 제목이 화면에 없고 항목 하나를 다른 꼴로 강조한 화면
		const strong = '<ul><li id="0">가</li><li><strong id="1">같음</strong></li></ul>';
		expect(found(strong, { title: '같음', points }, { at: '/title' }, { at: '/points/1' })).toEqual([[], []]);
		// 역순으로 그린 목록
		const reversed = '<p id="2">같음</p><p id="1">가</p><p id="0">같음</p>';
		expect(found(reversed, { points: ['같음', '가', '같음'] }, { at: '/points/0' }, { at: '/points/2' })).toEqual([[], []]);
	});

	it('제목과 같은 글이 되풀이되는 큰 목록에서도 글마다 내용 전체를 다시 훑지 않는다', () => {
		const points = Array.from({ length: 1000 }, (_, index) => (index % 2 ? '같음' : `항목 ${index}`));
		const html = `<h1 id="t">같음</h1><ul>${points.map((point, index) => `<li id="p${index}">${point}</li>`).join('')}</ul>`;
		// 다시 훑으면 십수 초가 걸려 시험의 시간 한도를 넘는다
		const [title, list, first, same] = found(html, { title: '같음', points }, { at: '/title' }, { at: '/points' }, { at: '/points/0' }, { at: '/points/1' });
		expect([title, list?.length, first, same]).toEqual([[], 500, ['p0'], []]);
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

	it('안의 요소로 끊긴 글을 이어 붙인 것이 우연히 다른 칸의 글과 같아도 걸지 않는다', () => {
		const html = '<li id="a"><i>1</i>나 나</li><li id="b"><i>2</i><b>가</b> 나 <b>가</b> 나</li>';
		expect(found(html, { points: ['나 나', '**가** 나 **가** 나'] }, { at: '/points/0' })).toEqual([['a']]);
	});

	it('번호나 단위를 곁에 둔 글은 조각이 아니다', () => {
		const ranked = '<li id="r"><i id="n">2</i><span id="s">모델</span></li>';
		expect(found(ranked, { rank: 2, name: '모델' }, { at: '/rank' }, { at: '/name' })).toEqual([['n'], ['s']]);
		expect(found('<li id="r"><i>2</i>모델</li>', { name: '모델' }, { at: '/name' })).toEqual([['r']]);
		// 숫자만 다른 글과 기호만 다른 글은 다른 글이다
		expect(found('<p id="p">12<small id="s">%</small></p>', { value: '12', label: '12%' }, { at: '/value' }, { at: '/label' })).toEqual([[], ['p']]);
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
		expect(found('<b id="a">12</b><b id="b">30</b>', { values: [12, 30], x: 15 }, { at: '/values/1' }, { at: '/values/0' })).toEqual([['b'], ['a']]);
		// 좌표에도 같은 수를 썼으면 화면의 수가 어느 칸의 것인지 모른다
		expect(found('<b id="a">12</b><b id="b">30</b>', { values: [12, 30], x: 12 }, { at: '/values/0' }, { at: '/x' })).toEqual([[], []]);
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

	it('그 글이 내용의 여러 칸에 있으면, 지금 하나만 보여도 다른 자리의 요소를 따라가지 않는다', () => {
		const html = '<p id="a">같음</p><p id="b">가</p>';
		const moved = { at: '2', tag: 'p', of: 3, text: '같음' };
		expect(found(html, { points: ['같음', '가', '같음'] }, moved)).toEqual([[]]);
		expect(found(html, { points: ['가', '같음'] }, moved)).toEqual([['a']]);
		// 표시를 걷고 그린 글도 그 글이다
		expect(found(html, { points: ['**같음**', '가'], note: '같음' }, moved)).toEqual([[]]);
		// 적힌 자리에 있어도 형제의 수가 다르면 같다. 그 글이 한 칸에만 있을 때는 형제가 늘거나 줄어도 그 요소다
		expect(found(html, { points: ['같음', '가', '같음'] }, { ...moved, at: '1' })).toEqual([[]]);
		expect(found(html, { points: ['같음', '가'] }, { ...moved, at: '1' })).toEqual([['a']]);
	});

	it('형제의 수를 적지 않은 값은 적힌 자리를 믿지 않고, 화면과 내용에 하나뿐인 글만 따라간다', () => {
		const item = { at: '2', tag: 'p', text: '같음' };
		expect(found('<p id="a">같음</p><p id="b">같음</p>', {}, item)).toEqual([[]]);
		expect(found('<p id="a">같음</p><p id="b">가</p>', { points: ['가', '같음'] }, item)).toEqual([['a']]);
		expect(found('<p id="a">가</p><p id="b">같음</p>', { points: ['같음', '가', '같음'] }, item)).toEqual([[]]);
	});

	it('올라가는 숫자처럼 글이 바뀌어도 자리와 형제의 수가 같으면 건다', () => {
		expect(found('<p id="a">37%</p><p id="b">명</p>', {}, { at: '1', tag: 'p', of: 2, text: '100%' })).toEqual([['a']]);
		// 다 올라간 값과 같은 글이 다른 자리에 있으면 어느 쪽인지 모른다
		expect(found('<p id="a">37%</p><p id="b">100%</p>', {}, { at: '1', tag: 'p', of: 2, text: '100%' })).toEqual([[]]);
	});

	it('적어 둔 자리에 내용의 다른 글이 들어와 있으면 걸지 않는다', () => {
		const item = { at: '1/2', tag: 'li', of: 2, text: '나' };
		const html = '<ul id="u"><li id="a">가</li><li id="d">라</li></ul>';
		expect(found(html, { points: ['가', '라'] }, item)).toEqual([[]]);
		// 적어 둔 글이 내용에 남아 있어도, 그 요소가 아직 서지 않은 것인지 진행도에 따라 글이 바뀐 것인지 모른다
		expect(found(html, { points: ['가', '라', '나'] }, item)).toEqual([[]]);
		// 그 자리의 글이 내용의 글이 아니면 장면이 만든 글이 바뀐 것이다
		expect(found(html, { points: ['가'] }, item)).toEqual([['d']]);
		// 강조 표시를 걷고 그린 글도 내용의 글이다
		expect(found(html, { points: ['가', '**라**'] }, item)).toEqual([[]]);
	});

	it('형제의 수가 0 이면 어느 요소의 값인지 잃은 값이라 어디에도 걸지 않는다', () => {
		const html = '<p id="a">가</p><p id="b">나</p>';
		expect(found(html, { points: ['가', '나'] }, { at: '1', tag: 'p', of: 0, text: '가' }, { at: '1', tag: 'p', of: 0 })).toEqual([[], []]);
	});

	it('낱말마다 쪼개 그려 빈칸이 사라진 글도 내용의 같은 글로 센다', () => {
		const words = (id: string, text: string) => `<p id="${id}">${text.split(' ').map((word) => `<span>${word}</span>`).join('')}</p>`;
		const third = { at: '3', tag: 'p', of: 3, text: '데이터센터' };
		expect(found(words('a', '데이터 센터'), { points: ['데이터 센터', '나', '**데이터** 센터'] }, third)).toEqual([[]]);
		expect(found(words('a', '데이터 센터'), { points: ['데이터 센터', '나'] }, third)).toEqual([['a']]);
	});

	it('번호나 따옴표를 붙여 그린 글도 내용의 글로 본다', () => {
		const props = { points: ['첫 글', '둘째 글', '200억 원', '300억 원'] };
		const quote = { at: '1', tag: 'q', of: 1, text: '“첫 글”' };
		expect(found('<q id="a">“첫 글”</q>', props, quote)).toEqual([['a']]);
		expect(found('<q id="b">“둘째 글”</q>', props, quote)).toEqual([[]]);
		// 번호가 바뀌어도 그 글을 보이는 하나뿐인 요소에 건다
		const second = { at: '2', tag: 'li', of: 3, text: '2. 둘째 글' };
		expect(found('<li id="b">1. 둘째 글</li><li id="a">2. 첫 글</li>', props, second)).toEqual([['b']]);
		expect(found('<li id="b">1. 둘째 글</li>', { points: ['둘째 글', '가', '둘째 글'] }, second)).toEqual([[]]);
		// 숫자만 다른 글끼리는 올라가는 숫자로 보지만, 번호를 붙여 그린 두 글은 다른 항목이다
		expect(found('<li id="c">1. 300억 원</li>', props, { at: '1', tag: 'li', of: 1, text: '1. 200억 원' })).toEqual([[]]);
		expect(found('<b id="d">1,024억 원</b>', props, { at: '1', tag: 'b', of: 1, text: '3,200억 원' })).toEqual([['d']]);
	});

	it('다른 칸들의 글을 모은 묶음이나, 다른 글을 쪼갠 조각이 우연히 같은 글이면 그 글로 보지 않는다', () => {
		const props = { title: '전력 효율', points: ['전력', '효율'], note: '전력 효율 지표' };
		const title = { at: '2', tag: 'div', of: 2, text: '전력 효율' };
		expect(found('<div id="g"><p>전력</p><p>효율</p></div>', props, title)).toEqual([[]]);
		expect(found('<div id="n"><div id="piece">전력 효율</div> 지표</div>', props, title)).toEqual([[]]);
		expect(found('<div id="t">전력 효율</div>', props, title)).toEqual([['t']]);
	});

	it('여러 줄 글의 한 줄을 보이는 요소는 그 글의 조각이 아니다. 항목이 옮겨져도 찾는다', () => {
		const lines = '<div><p id="other">새 항목</p></div><div><p id="first">첫 줄</p><p id="second">둘째 줄</p></div>';
		const item = { at: '1/1', tag: 'p', text: '첫 줄' };
		expect(found(lines, { points: ['새 항목', '첫 줄\n둘째 줄'] }, item)).toEqual([['first']]);
		expect(found(`<ol><li>1. 새 항목</li><li><i>2</i><p id="first">첫 줄</p><p>둘째 줄</p></li></ol>`, { points: ['새 항목', '첫 줄\n둘째 줄'] }, item)).toEqual([['first']]);
		// 이어 붙인 글이 다른 칸의 글이기도 하면 어느 글의 조각인지 알 수 없다
		expect(found(lines, { points: ['새 항목', '첫 줄\n둘째 줄'], note: '첫 줄 둘째 줄' }, item)).toEqual([[]]);
	});

	it('비운 칸의 요소는 다른 글의 것이라, 적힌 차례에 있어도 걸지 않는다', () => {
		const item = { at: '2', tag: 'p', of: 2, text: '나' };
		expect(found('<p id="a">가</p><p id="b"></p>', { title: '가', note: '' }, item)).toEqual([[]]);
		// 내용에 빈 칸이 없으면 장면이 잠깐 비운 요소다
		expect(found('<p id="a">가</p><p id="b"></p>', { title: '가', note: '나' }, item)).toEqual([['b']]);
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
