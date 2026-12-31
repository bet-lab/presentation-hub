/**
 * 작은 그림의 이름을 그 그림을 정하는 것만으로 짓는다. 화면은 이 이름으로 받은 그림을 다시 찾고, 서버는 저장된 덱에서 이름을 다시 지어
 * 청한 것과 같을 때만 그린다. 그래서 저장 앞뒤나 바깥 변경과 겹쳐도 다른 모습의 그림이 오지 않는다. 화면과 서버가 함께 쓴다.
 */
import { previewDeckFor } from './output.client.ts';
import type { OpenDeckJson } from './deck.wire.ts';
import type { DeckJson, SegmentJson, TakeJson } from './format.wire.ts';
import { deckUrl, type DeckAddress } from './save-api.wire.ts';
import { lookOf, openedWithoutTakes, withoutTakes, type TakeCode } from './takes.client.ts';

/** 그릴 덱과 세대 */
type Pictured = { deck: DeckJson; generation: { id: string } };
/** 그 세대에서 장면을 찾는 데 쓰는 것 */
type Drawing = { scenes: Record<string, unknown>; failedPins?: { name: string; message: string }[] };
/** 덱의 index번째 구간. 버전을 끼웠으면 그 버전의 모습이다 */
type Placed = { segment: SegmentJson; index: number };

/** 열쇠를 적은 차례는 그림에 나오지 않는다. 손으로 쓴 덱과 다시 쓴 덱이 같은 이름을 갖는다 */
const sorted = (_: string, value: unknown): unknown => value !== null && typeof value === 'object' && !Array.isArray(value)
	? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value;

/** 브라우저의 암호 해시는 답을 기다려야 해서 64비트를 바로 센다. 남이 지어낸 값을 가리는 데는 쓰지 않는다 */
function print(value: unknown): string {
	const text = JSON.stringify(value, sorted);
	let a = 0xdeadbeef, b = 0x41c6ce57;
	for (let at = 0; at < text.length; at++) {
		const code = text.charCodeAt(at);
		a = Math.imul(a ^ code, 2654435761);
		b = Math.imul(b ^ code, 1597334677);
	}
	a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
	b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
	return [a, b].map((half) => (half >>> 0).toString(16).padStart(8, '0')).join('');
}

const drawn = new WeakMap<SegmentJson, string>();
/** 구간이 정하는 것. 노트와 들어오는 전환은 멈춘 그림에 나오지 않는다. 고치지 않은 구간은 같은 객체라 다시 세지 않는다 */
function drawnIn(segment: SegmentJson): string {
	const known = drawn.get(segment);
	if (known !== undefined) return known;
	const name = print({ ...lookOf(segment), notes: undefined, enter: undefined, beats: segment.beats.map(({ at, dur }) => [at, dur ?? null]) });
	drawn.set(segment, name);
	return name;
}

/** 내용의 이름. 덱의 테마나 노트, 장면을 묶은 커밋이 달라도 글과 그림, 맞춤이 같으면 같다. 여러 덱에 있는 같은 슬라이드를 하나로 묶는 데 쓴다 */
export const contentName = ({ scene, props, range, adjust, marks }: SegmentJson): string =>
	print([scene.replace(/@.*$/, ''), props, range ?? null, adjust ?? null, ...(marks?.length ? [marks] : [])]);

/** 노트와 멈춤 지점, 쓰지 않는 버전까지 든 온 구간의 이름. 본 뒤로 무엇이든 바뀌었으면 다르다 */
export const wholeName = (segment: SegmentJson): string => print(segment);

/** 쪽 번호를 그리는 구간인지. 번호는 덱의 차례라 자리를 옮기면 그림이 바뀐다 */
const numbered = ({ pageFrame }: DeckJson, segment: SegmentJson) => pageFrame === true && segment.pageFrame !== false;

/** 이어진 구간은 앞 구간의 이동 시간까지 세어 멈춘 자리의 기준 시각을 정한다 */
const linkedBefore = ({ segments }: DeckJson, { part }: SegmentJson, index: number) =>
	part === undefined ? [] : segments.slice(0, index).filter((row) => row.part === part);

/** 구간의 멈춘 그림들의 이름. 같으면 덱을 고쳐 저장했어도 같은 그림이다 */
export function lookName({ deck, generation }: Pictured, { segment, index }: Placed): string {
	const skipped = deck.segments[index]?.skip;
	const page = numbered(deck, segment) && !skipped;
	const before = skipped ? [] : linkedBefore(deck, segment, index);
	const start = before.findLastIndex((row) => row.skip) + 1;
	return print([
		generation.id, deck.theme, deck.canvas, deck.type ?? null, page ? deck.segments.slice(0, index).filter((row) => !row.skip).length : null,
		...(page && (deck.firstPage || deck.footer) ? [deck.firstPage ?? 1, deck.footer ?? null] : []),
		...(skipped && numbered(deck, segment) && segment.source ? ['source'] : []),
		...(skipped && numbered(deck, segment) && deck.footer ? [deck.footer] : []),
		// 영어 덱의 문서만 lang이 다르다. 나머지는 적지 않아 받아 둔 그림을 그대로 쓴다.
		...(deck.language === 'en' ? ['en'] : []),
		before.slice(start).map(({ scene, beats }) => [scene, beats.map(({ dur }) => dur ?? null)]), drawnIn(segment)
	]);
}

const shown = new WeakMap<TakeJson, SegmentJson>();
/** 그 버전을 쓰면 보일 구간. 지금 그릴 수 없으면 null이다. 짝은 이 구간의 그림에 나오지 않아 보지 않는다 */
export function shownTake(segment: SegmentJson, take: TakeJson, sceneOf: TakeCode['sceneOf']): SegmentJson | null {
	if (take.use) return segment;
	const scene = sceneOf(take);
	if (scene === null) return null;
	const known = shown.get(take);
	if (known?.scene === scene && known.id === segment.id) return known;
	const next = { id: segment.id, ...lookOf(take), scene };
	shown.set(take, next);
	return next;
}

/** 문서의 lang에 적는 언어. 영어 덱만 en이고 나머지는 모두 ko다 */
export type DocumentLanguage = 'ko' | 'en';
export const documentLanguage = (language: DeckJson['language']): DocumentLanguage => language === 'en' ? 'en' : 'ko';

/** 청하는 그림 하나. take가 없으면 그 구간이 쓰는 모습이고, at은 이력에 든 지난 판의 커밋이다. theme과 lang은 저장된 덱의 모습을 확인한 뒤 바꿔 그릴 테마와 문서의 언어다 */
export type PictureWant = { segment: string; take?: string; beat: number; look: string; at?: string; theme?: string; lang?: DocumentLanguage };

/** 그림의 주소. 덱이나 작업 공간의 이름이 주소에 쓸 수 없는 것이면 null이다 */
export function pictureUrl(deck: DeckAddress, { segment, take, beat, look, at, theme, lang }: PictureWant): string | null {
	const api = deckUrl(deck);
	const query = new URLSearchParams({ segment, beat: String(beat), look, ...(take === undefined ? {} : { take }), ...(at === undefined ? {} : { at }), ...(theme === undefined ? {} : { theme }), ...(lang === undefined ? {} : { lang }) });
	return api && api.slice('/api'.length) + '/picture?' + query;
}

/** pictureUrl이 지은 주소의 물음을 읽는다. 꼴이 다르거나 같은 것을 두 번 적었으면 null이다 */
export function readPictureWant(query: URLSearchParams): PictureWant | null {
	const [segment, beat, look, take, at, theme, lang] = ['segment', 'beat', 'look', 'take', 'at', 'theme', 'lang'].map((key) => query.getAll(key));
	if ([segment, beat, look].some(({ length }) => length !== 1) || [take, at, theme, lang].some(({ length }) => length > 1)) return null;
	if (!/^(0|[1-9][0-9]{0,3})$/.test(beat[0]) || !/^[0-9a-f]{16}$/.test(look[0])) return null;
	const language = (['ko', 'en'] as const).find((value) => value === lang[0]);
	if (lang.length && !language) return null;
	return {
		segment: segment[0], beat: Number(beat[0]), look: look[0],
		...(take.length ? { take: take[0] } : {}), ...(at.length ? { at: at[0] } : {}), ...(theme.length ? { theme: theme[0] } : {}), ...(language && { lang: language })
	};
}

/** 덱 전체 글자는 제 테마의 글꼴을 가리킬 수 있어 다른 테마로 그릴 때는 뺀다. 새 덱을 만들 때와 같다 */
function inTheme(deck: DeckJson, theme: string): DeckJson {
	const next = { ...deck, theme };
	delete next.type;
	return next;
}

/**
 * 그 그림을 그릴 덱과 정지 자리. 보이는 그림을 정하는 구간만 남기므로 다른 슬라이드를 고쳐도 찍어 둔 그림을 다시 쓴다. changed는 저장된
 * 덱에 청한 모습이 없다는 뜻이고, undrawable은 그 버전의 장면을 지금 그릴 수 없다는 뜻이다.
 */
export function pictureDeck(
	{ deck, generation }: Pictured, want: PictureWant, sceneOf: TakeCode['sceneOf']
): { deck: DeckJson; stop: number } | 'changed' | 'undrawable' {
	const index = deck.segments.findIndex(({ id }) => id === want.segment);
	const home = index < 0 ? undefined : deck.segments[index];
	const take = want.take === undefined ? undefined : home?.takes?.find(({ id }) => id === want.take);
	if (!home || (want.take !== undefined && !take)) return 'changed';
	const segment = take ? shownTake(home, take, sceneOf) : home;
	if (!segment) return 'undrawable';
	if (lookName({ deck, generation }, { segment, index }) !== want.look || want.beat > segment.beats.length) return 'changed';
	const shown = previewDeckFor(deck, home.id);
	const place = shown.segments.findIndex((row) => row.id === segment.id);
	const picture = take && !take.use ? { ...segment, ...(home.skip && { skip: home.skip }) } : shown.segments[place];
	const before = numbered(shown, segment) ? shown.segments.slice(0, place) : linkedBefore(shown, shown.segments[place], place);
	return {
		deck: withoutTakes({ ...(want.theme === undefined || want.theme === deck.theme ? shown : inTheme(shown, want.theme)), ...(want.lang && { language: want.lang }), segments: [...before, picture] }),
		stop: before.reduce((sum, { beats }) => sum + 1 + beats.length, want.beat)
	};
}

type LookPorts<Drawn> = {
	/** 저장된 덱을 쓰지 않는 버전까지 든 채로 연다 */
	open(): Promise<OpenDeckJson>;
	/** 이력에 든 지난 판을 연다 */
	openAt(commit: string): Promise<OpenDeckJson>;
	drawnScene(look: { scene: string; at?: string }, from: Required<Drawing>): string | null;
	/** 그 모습 하나만 든 덱의 자리를 찍는다. 덱을 열지 못했으면 그 결과에서 쓰지 않는 버전의 글을 뗀 것을 받아, 다른 작은 그림과 같은 글로 까닭을 답한다 */
	draw(opened: OpenDeckJson, stop: string): Promise<Drawn>;
};

/** 그림 주소의 물음에 답한다. 쓰지 않는 버전도 그리지만, 찍을 덱에 다른 버전의 글은 없다 */
export async function openLook<Drawn>(
	query: URLSearchParams, generation: (Drawing & { id: string }) | undefined, { open, openAt, drawnScene, draw }: LookPorts<Drawn>
): Promise<Drawn | { status: number; message: string }> {
	const want = readPictureWant(query);
	if (!want) return { status: 400, message: '그림 주소가 올바르지 않습니다.' };
	if (!generation) return { status: 503, message: '아직 성공한 세대가 없습니다.' };
	const opened = await (want.at === undefined ? open() : openAt(want.at));
	// 쓰지 않는 버전 때문에 열지 못했으면 다른 작은 그림처럼 자리만 알린다.
	if (!opened.ok) return draw(openedWithoutTakes(opened), '0');
	const { scenes, failedPins = [] } = generation;
	const found = pictureDeck({ deck: opened.deck, generation }, want, (look) => drawnScene(look, { scenes, failedPins }));
	if (found === 'changed') return { status: 409, message: '저장된 덱에 그 모습이 없습니다.' };
	if (found === 'undrawable') return { status: 422, message: '그 버전을 지금 그릴 수 없습니다.' };
	return draw({ ok: true, deck: found.deck, warnings: [] }, String(found.stop));
}
