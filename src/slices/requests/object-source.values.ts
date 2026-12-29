/** 그림의 자료와 현재 구간에서 같은 칸을 대조한다. 줄 번호나 물체의 순번으로 새 자리를 추정하지 않는다. */
import type { PickedObject } from './target.values.ts';

/** 덱의 칸과 요청 원문을 포트에서 공유할 때 허용하는 값이다. */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { [key: string]: JsonValue };

/** 이전에 수집한 목록에는 멈춤점만 있다. 그 목록으로는 자료의 변화를 알 수 없다. */
export type SlideSource = { scene?: string; sceneVersion?: number; props?: Record<string, JsonValue> };

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** 무대와 같이 JSON으로 기록할 수 있는 자기 칸만 읽는다. 배열에는 length나 임의의 속성이 없다. */
export function pointedValue(props: Record<string, unknown>, from: string): unknown {
	let value: unknown = props;
	for (const token of from.slice(1).split('/')) {
		const key = token.replaceAll('~1', '/').replaceAll('~0', '~');
		if (Array.isArray(value)) {
			if (!/^(0|[1-9]\d*)$/.test(key) || !Object.hasOwn(value, key)) return undefined;
			value = value[Number(key)];
		} else if (record(value) && Object.hasOwn(value, key)) value = value[key];
		else return undefined;
	}
	return value;
}

/** 무대가 줄바꿈과 폭 없는 문자를 걷고 200자까지 저장한 이름표와 대조한다. */
function label(value: unknown): string | undefined {
	if (typeof value !== 'string' && typeof value !== 'number') return undefined;
	const text = String(value).replace(/[\u200b\u2060\ufeff]/g, '').trim().replace(/\s+/g, ' ');
	return text.length > 200 ? text.slice(0, 200) + '…' : text;
}

/** 같은 글을 여러 요소로 나누어 그리거나 여러 줄 중 한 줄만 눌렀을 수 있다. */
function matchesText(value: string, text: string): boolean {
	const written = text.replace(/\s/g, '');
	return [value, ...value.split('\n')].some((part) => label(part)?.replace(/\s/g, '') === written);
}

/** 장면이 직접 적어 둔 글의 경로다. 미디어 주소와 표시에 붙인 임의의 이름은 글과 대조하지 않는다. */
const textPaths = new Map([
	['table', /^\/(?:columns\/\d+|rows\/\d+\/\d+)$/],
	['timeline', /^\/(?:now|items\/\d+\/(?:date|name|text))$/],
	['image-grid', /^\/pictures\/\d+\/caption$/],
	['comparison', /^\/(?:left|right)(?:Name|Text|Conclusion)$/],
	['two-column', /^\/(?:points\/\d+|caption)$/],
	['pan-board', /^\/(?:steps\/\d+|caption)$/]
]);

/** 이 장면들은 글을 그대로 그린다. 그 밖의 장면에서 같은 이름의 물체가 형식이나 단위를 더했을 수 있다. */
const plainText = new Set([...textPaths.keys(), 'big-number', 'chart', 'cover', 'full-image', 'key-question', 'placeholder', 'section', 'title']);
const builtIn = new Set([...plainText, 'free-layout']);

/** 같은 값이 여러 번 나오는 장면은 순서뿐 아니라 가리킨 때의 행·열, 설명, 항목 이름도 확인한다. */
function changedContext(scene: string, from: string, props: Record<string, unknown>, { data = {}, name, id }: PickedObject): boolean {
	const differs = (key: string, value: unknown) => data[key] !== undefined && data[key] !== label(value);
	const at = (path: string) => pointedValue(props, path);
	const [, , index, part] = from.split('/');
	if (scene === 'chart' && /^\/values\/\d+\/\d+$/.test(from)) {
		const changedKind = (name === '점' && props.form === 'bar') || (name === '막대' && props.form === 'line');
		return changedKind || (data.값 !== undefined && typeof at(from) !== 'number') ||
			differs('범주', at('/categories/' + part)) || differs('계열', at('/series/' + index)) || differs('값', at(from));
	}
	if (scene === 'table') {
		if (/^\/columns\/\d+$/.test(from)) return differs('열', at(from));
		if (/^\/rows\/\d+\/\d+$/.test(from)) return differs('행', at('/rows/' + index + '/0')) || differs('열', at('/columns/' + part));
	}
	if (scene === 'timeline' && /^\/items\/\d+(?:\/(?:date|name|text))?$/.test(from)) {
		return differs('날짜', at('/items/' + index + '/date')) || differs('이름', at('/items/' + index + '/name'));
	}
	if (scene === 'image-grid' && /^\/pictures\/\d+\/(?:src|caption)$/.test(from)) {
		const mark = Array.isArray(props.pictures) && props.pictures.length > 1 ? '(' + String.fromCharCode(97 + Number(index)) + ')' : '';
		return differs('표시', mark) || differs('설명', at('/pictures/' + index + '/caption'));
	}
	if (scene === 'comparison') {
		const side = /^\/(left|right)(?:Name|Text|Conclusion|Picture\/src)$/.exec(from)?.[1];
		if (side) return differs('쪽', side === 'left' ? '왼쪽' : '오른쪽') ||
			differs('이름', at('/' + side + 'Name')) || differs('설명', at('/' + side + 'Picture/alt'));
	}
	if (scene === 'free-layout' && /^\/boxes\/\d+$/.test(from)) {
		const box = at(from);
		if (!record(box)) return true;
		if (data.상자 !== undefined && ((name === '그림' && box.kind !== 'image') || (name === '영상' && box.kind !== 'video'))) return true;
		if (data.text && (name === '글' || data.상자 !== undefined) && (typeof box.text !== 'string' || !matchesText(box.text, data.text))) return true;
		return differs('상자', Number(index) + 1) || differs('모양', box.shape) || differs('설명', box.alt);
	}
	if ((scene === 'two-column' && from === '/image') || (scene === 'pan-board' && from === '/clip')) return differs('설명', props.caption);
	if ((scene === 'two-column' && name === '요점' && /^\/points\/\d+$/.test(from)) ||
		(scene === 'pan-board' && name === '단계' && /^\/steps\/\d+$/.test(from))) {
		return id !== undefined && /^\d+$/.test(id) && Number(id) !== Number(index) + 1;
	}
	return false;
}

/** 장면이 임의로 붙인 이름표는 보이는 글이나 값을 그대로 담았다고 가정하지 않는다. */
export function changedObject({ props, scene }: SlideSource, object: PickedObject): boolean {
	const { from, name, data, drawnBy } = object;
	if (!from || !props) return false;
	const value = pointedValue(props, from);
	if (value === undefined) return true;
	const source = scene?.split('@')[0];
	if (!source) return false;
	// 기본 장면의 최상위 파일만 비교한다. 커스텀 장면이 다른 장면의 부품을 불러 쓸 수 있다.
	const original = drawnBy && !drawnBy.by?.length && /^hub\/src\/scenes\/([a-z0-9-]+)\/Scene\.svelte$/.exec(drawnBy.file)?.[1];
	if (original && builtIn.has(source) && builtIn.has(original) && original !== source) return true;
	if (changedContext(source, from, props, object)) return true;
	if (!data?.text || !plainText.has(source)) return false;
	if (name !== '글' && !textPaths.get(source)?.test(from)) return false;
	if (typeof value !== 'string') return true;
	// 세로축은 편집기에서 고르면 이름 원문을, 그림에서 누르면 단위를 붙인 전체 이름을 보낸다.
	if (source === 'chart' && from === '/yName') {
		const { unit } = props;
		const shown = value && typeof unit === 'string' && unit ? `${value} (${unit})` : value;
		return data.text !== label(value) && data.text !== label(shown);
	}
	return !matchesText(value, data.text);
}
