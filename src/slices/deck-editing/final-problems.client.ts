// 최종본으로 새 덱을 만들지 못한 까닭의 글. 만드는 창에는 구간의 목록이 없으므로 몇 번 슬라이드의 어느 칸인지까지 적는다.
import { readDeckShape, type DeckIssueJson } from './deck.wire.ts';
import type { SegmentJson } from './format.wire.ts';
import type { FieldJson, SceneMetaListJson } from './ports.ts';

/** 창에 적는 곳의 수. 나머지는 몇 곳인지만 적는다 */
const SHOWN = 3;
const MEDIA = 'media:';

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
	record && Object.hasOwn(record, key) ? record[key] : undefined;
const inside = (value: unknown, key: string): unknown =>
	typeof value === 'object' && value !== null && Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
const keysOf = (path: string): string[] => path.split('/').slice(1).map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
/** 목록에는 제 이름이 없어 든 것의 이름을 쓴다 */
const labelOf = (field: FieldJson): string => (field.kind === 'list' ? labelOf(field.item) : field.label);

type Found = { name: string; field: FieldJson | undefined; value: unknown };

/** props 안의 자리를 장면이 정한 이름으로 적는다. 장면이 모르는 칸은 열쇠를 그대로 쓴다 */
function fieldAt({ scene, props }: SegmentJson, keys: readonly string[], scenes: SceneMetaListJson): Found {
	let fields = scenes.scenes.find(({ id }) => id === scene)?.fields;
	let field: FieldJson | undefined;
	let value: unknown = props;
	const names: string[] = [];
	for (const key of keys) {
		const items = Array.isArray(value);
		value = inside(value, key);
		if (items) {
			field = field?.kind === 'list' ? field.item : undefined;
			names.push(Number(key) + 1 + '번째');
		} else {
			field = own(fields, key);
			names.push('「' + (field ? labelOf(field) : key) + '」');
		}
		const tag = field?.kind === 'variant' ? inside(value, field.tag) : undefined;
		fields = field?.kind === 'variant' && typeof tag === 'string' ? own(field.cases, tag) : undefined;
	}
	return { name: names.join(' ') + ' 칸', field, value };
}

const reasonOf = ({ field, value }: Found): string =>
	!field ? '지금 슬라이드 코드에 없는 칸입니다.' : value === undefined ? '지금 슬라이드 코드에 필요한 값이 없습니다.' : '값이 지금 슬라이드 코드와 맞지 않습니다.';

/** 문제 하나의 자리와 까닭 */
function line({ path, message }: DeckIssueJson, segments: readonly SegmentJson[], scenes: SceneMetaListJson): string {
	const [head, at = '', part, ...keys] = keysOf(path);
	const segment = head === 'segments' ? segments[Number(at)] : undefined;
	const sentence = message.replace(/\.?$/, '.');
	if (!segment) return sentence;
	const slide = Number(at) + 1 + '번 슬라이드';
	if (part !== 'props' || !keys.length) return slide + ': ' + sentence;
	const found = fieldAt(segment, keys, scenes);
	return slide + '의 ' + found.name + ': ' + reasonOf(found);
}

const refusal = (lines: readonly string[]): string => [
	'최종본으로 덱을 만들지 못했습니다.', ...lines.slice(0, SHOWN), ...(lines.length > SHOWN ? ['그 밖에 ' + (lines.length - SHOWN) + '곳이 더 있습니다.'] : [])
].join(' ');

/** segments 는 새 덱에 넣으려던 구간이다. 읽을 수 없는 최종본이면 비어 있다 */
export const reopenProblem = (issues: readonly DeckIssueJson[], segments: readonly SegmentJson[], scenes: SceneMetaListJson): string =>
	refusal(issues.map((issue) => line(issue, segments, scenes)));

/** props 안에서 media 의 매체를 부르는 자리 */
function placesOf(value: unknown, media: ReadonlySet<string>, at: readonly string[] = []): (readonly string[])[] {
	if (typeof value === 'string') return value.startsWith(MEDIA) && media.has(value.slice(MEDIA.length)) ? [at] : [];
	return typeof value === 'object' && value !== null
		? Object.entries(value).flatMap(([key, child]) => placesOf(child, media, [...at, key])) : [];
}

/** id 는 만들려던 덱이고 media 는 그 덱이 부르는 것 가운데 기록이나 파일이 없는 매체의 sha256 이다. themes 가 null 이면 테마를 가리지 않는다 */
type BlockedInput = { text: string; id: string; media: readonly string[]; themes: readonly string[] | null };

/** 저장 검사가 새 덱을 막았을 때 덱에 없는 테마와 매체를 찾아 적는다. 다른 까닭이면 null 이다 */
export function blockedDeck({ text, id, media, themes }: BlockedInput, scenes: SceneMetaListJson): string | null {
	const read = readDeckShape(text, { id });
	if (!read.ok) return null;
	const { theme, segments } = read.deck;
	const missing = new Set(media);
	const lines = segments.flatMap((segment, index) => placesOf(segment.props, missing).map((keys) =>
		index + 1 + '번 슬라이드의 ' + fieldAt(segment, keys, scenes).name + ': 그림·영상의 등록 기록이나 파일이 없습니다.'));
	if (themes && !themes.includes(theme)) lines.unshift('테마 「' + theme + '」: 없거나 테마 검사에 걸려 쓸 수 없습니다.');
	return lines.length ? refusal(lines) : null;
}
