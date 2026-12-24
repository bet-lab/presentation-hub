// 구간에 덧씌운 값(adjust) 가운데 검사가 보는 것.
import { Position } from './progress.values.ts';
import type { JsonValue, Props } from './props.values.ts';

type Item = { readonly at: string; readonly text?: string | undefined };

const INDEX = /^(?:0|[1-9]\d*)$/;

const stepInto = (value: JsonValue | undefined, key: string): JsonValue | undefined => {
	if (typeof value !== 'object' || value === null) return undefined;
	if (Array.isArray(value)) return INDEX.test(key) ? value[Number(key)] : undefined;
	return Object.hasOwn(value, key) ? value[key] : undefined;
};
const valueAt = (props: Props, path: readonly string[]): JsonValue | undefined => path.reduce<JsonValue | undefined>(stepInto, props.json);

/** 무대가 화면의 글을 견주는 꼴: 빈칸은 하나로, 앞뒤는 떼고, 앞 80자 */
const plain = (text: string): string => [...text.replace(/\s+/g, ' ').trim()].slice(0, 80).join('').trimEnd();
/** 그 값에 든 글 가운데 하나, 또는 그 글의 한 줄이 text 인지 */
const shows = (value: JsonValue | undefined, text: string): boolean => {
	if (typeof value === 'string' || typeof value === 'number') {
		return [String(value), ...String(value).split('\n')].some((line) => plain(line) === text);
	}
	return typeof value === 'object' && value !== null && Object.values(value).some((one) => shows(one, text));
};

/**
 * 칸의 자리(JSON 포인터)가 가리키는 칸이나 항목이 props 에 있는지. 목록의 항목은 적어 둔 글로도 찾는다: 그 번호의 글이 다르면 같은
 * 목록에서 그 글의 하나뿐인 항목이다. 자식 차례는 그려 보아야 알 수 있어 있는 것으로 친다
 */
const isThere = ({ at, text }: Item, props: Props): boolean => {
	if (!at.startsWith('/')) return true;
	const path = at.slice(1).split('/').map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
	const last = path.findLastIndex((key, index) => INDEX.test(key) && Array.isArray(valueAt(props, path.slice(0, index))));
	const list = last === -1 ? undefined : valueAt(props, path.slice(0, last));
	if (text === undefined || !Array.isArray(list)) return valueAt(props, path) !== undefined;
	const wanted = plain(text);
	if (shows(valueAt(props, path), wanted)) return true;
	return list.filter((_, index) => shows(valueAt(props, path.with(last, String(index))), wanted)).length === 1;
};

/** 요소마다 덧씌운 값. 적지 않은 구간은 빈 목록이다 */
export class Adjustments {
	declare private readonly nominal: void;
	private constructor(private readonly items: readonly Item[]) {}

	static of(items: readonly Item[]): Adjustments {
		return new Adjustments(items);
	}

	/** 적은 차례와 상관없이 같은 값인지 */
	equals(other: Adjustments): boolean {
		const keys = (list: Adjustments): string => list.items.map((item) => JSON.stringify(item)).sort().join('\n');
		return keys(this) === keys(other);
	}

	/** 내용에 없는 칸이나 항목을 가리키는 값의 자리 */
	missingIn(props: Props): readonly Position[] {
		return Position.each(this.items).filter(([item]) => !isThere(item, props)).map(([, at]) => at);
	}
}
