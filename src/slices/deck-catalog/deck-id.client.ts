// 새 덱과 복제본의 id 와 복제본의 제목을 채워 둔다. 사람은 제목만 적어도 되고, 주소에 쓰일 이름을 고치고 싶으면 고친다.

/** 주소와 폴더 이름으로 읽을 만한 길이다. 낱말 가운데서 끊지 않는다 */
const LONGEST = 48;
/** 라틴 글자가 아닌 글자. 섞여 있으면 라틴 글자만 남겨도 제목을 알아볼 수 없다 */
const OTHER_LETTER = /[^\p{Script=Latin}\P{L}]/u;

/** 라틴 글자와 숫자만 소문자로 이어 붙인다. 이어 붙일 것이 없거나 다른 글자가 섞였으면 null 이다 */
function slug(title: string): string | null {
	const plain = title.normalize('NFKD').replace(/\p{M}/gu, '');
	if (OTHER_LETTER.test(plain)) return null;
	const words = plain.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g);
	if (words === null) return null;
	while (words.length > 1 && words.join('-').length > LONGEST) words.pop();
	return words.join('-').slice(0, LONGEST);
}

/** 이미 있는 이름이면 2부터 센다 */
function free(base: string, taken: (id: string) => boolean): string {
	let id = base;
	for (let turn = 2; taken(id); turn += 1) id = `${base}-${turn}`;
	return id;
}

const two = (value: number) => String(value).padStart(2, '0');

/** 제목이 영문이면 거기서, 아니면 오늘 날짜로 짓는다. 제목이 비었으면 빈 글이다 */
export function newDeckId(title: string, today: Date, taken: (id: string) => boolean): string {
	if (!title.trim()) return '';
	return free(slug(title) ?? `deck-${today.getFullYear()}-${two(today.getMonth() + 1)}-${two(today.getDate())}`, taken);
}

export const copiedDeckId = (from: string, taken: (id: string) => boolean): string => free(from + '-copy', taken);

/** 목록에서 원본과 가리게 「사본」을 붙인다. 사본의 사본이거나 같은 제목이 이미 있으면 번호를 올린다 */
export function copiedTitle(title: string, taken: (title: string) => boolean): string {
	const [copy, name = title, number = '1'] = /^(.*) 사본(?: (\d+))?$/s.exec(title) ?? [];
	let turn = copy === undefined ? 1 : Number(number) + 1;
	const named = () => `${name} 사본${turn === 1 ? '' : ` ${turn}`}`;
	while (taken(named())) turn += 1;
	return named();
}
