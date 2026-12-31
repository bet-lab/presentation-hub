import type { TextSteps } from './emphasis.values.ts';
import { applyEdit, type EditJson, type ItemShift } from './edit.client.ts';
import type { BoxPick, EditorPart, EditorView } from './editor.client.ts';
import type { JsonObject, JsonValue } from './format.wire.ts';
import type { InspectorAsset, InspectorLibrary } from './inspector.wire.ts';
import type { MediaKind } from './media-kinds.client.ts';
import { pathOf, pointerOf, textHolders } from './overlay.values.ts';
import type { ElementTool } from './element-tool.svelte.ts';
import type { PictureTurns } from './picture-turns.client.ts';
import type { DeckLanguage, FieldJson, ThemeLanguages } from './ports.ts';
import { isJsonObject, Props } from './props.values.ts';

export type FieldPath = (string | number)[];
export type Option = { value: string; label: string };
export type InspectorContext = EditorPart & {
	library: InspectorLibrary | null; picked: BoxPick | null; pick(index: number): void;
	/** 무대에서 고른 글의 자리 */
	at: string | undefined;
	/** 무대의 글을 새로 고른 횟수. 자리가 같아도 새로 골랐는지 이것으로 안다. */
	picks: number;
	/** 무대에서 요소를 고르고 재는 도구 */
	tool?: Pick<ElementTool, 'seek' | 'clear' | 'picked'>;
	/** 고른 그림의 차례. 무대와 함께 쓴다 */
	turns: PictureTurns;
};
/** shift는 목록 칸에서 끼우거나 빼거나 옮긴 항목이다. 덧씌운 값이 그 항목을 따라간다 */
export type Change = (value: JsonValue, preview?: boolean, shift?: ItemShift, edits?: TextSteps) => string;
export type { MediaKind };

export function sameSelection(start: EditorView, current: EditorView) {
	return current.writable && start.writable && start.workspace === current.workspace &&
		start.deck.id === current.deck.id && start.generation.id === current.generation.id &&
		start.segment?.id === current.segment?.id && start.revision === current.revision;
}

/** 확정과 미리보기 모두 실제 덱 판독기로 검사한다. 같은 part의 다른 구간도 함께 보아야 한다. */
export function submit({ view, actions }: EditorPart, op: EditJson, preview = false): string {
	const current = actions.current();
	if (!sameSelection(view, current)) return '선택이 바뀌었습니다. 다시 시도하세요.';
	const result = applyEdit(current.deck, op, current.generation.sceneMetas);
	if (!result.ok) {
		const issue = result.errors[0];
		return issue ? [issue.message, issue.path].filter(Boolean).join(' · ') : '값을 확인하세요.';
	}
	if (preview) {
		// 빈 덱 또는 무대가 아직 연결되지 않은 때도 칸의 값은 유효하다.
		if (current.target) actions.preview(op);
		return '';
	}
	return actions.commit(op) ? '' : '변경을 적용할 수 없습니다.';
}

export function propAt(value: JsonValue, steps: FieldPath): JsonValue | undefined {
	let found = value;
	for (const step of steps) {
		if (typeof step === 'number' && Array.isArray(found) && Object.hasOwn(found, step)) found = found[step];
		else if (typeof step === 'string' && isJsonObject(found) && Object.hasOwn(found, step)) found = found[step];
		else return undefined;
	}
	return found;
}

/** 칸의 자리(JSON 포인터)를 칸 이름과 번호로 나눈다. 자식 차례로 적은 자리면 null이다 */
export const stepsOf = (at: string): FieldPath | null =>
	pathOf(at)?.map((key) => (/^\d+$/.test(key) ? Number(key) : key)) ?? null;

/** 그 자리의 칸을 장면이 무엇으로 선언했는지 */
function fieldAt(fields: Record<string, FieldJson>, props: JsonObject, path: FieldPath): FieldJson | undefined {
	const [first] = path;
	let field = typeof first === 'string' && Object.hasOwn(fields, first) ? fields[first] : undefined;
	path.slice(1).forEach((step, index) => {
		const value = propAt(props, path.slice(0, index + 1));
		if (field?.kind === 'list') field = typeof step === 'number' ? field.item : undefined;
		else if (field?.kind === 'variant' && isJsonObject(value)) field = field.cases[String(value[field.tag])]?.[step];
		else field = undefined;
	});
	return field;
}

/**
 * 고른 글을 고치는 칸의 자리. 장면이 스스로 적은 글, 여러 칸에 똑같이 적혀 어느 것인지 모르는 글, 속성에 칸이 나오지 않는 판의 장면이면
 * null이다
 */
export function textField({ segment, generation }: Pick<EditorView, 'segment' | 'generation'>, { at, text }: { at: string; text?: string | undefined }): string | null {
	const scene = generation.sceneMetas.scenes.find(({ id }) => id === segment?.scene);
	const props = segment && Props.parse(segment.props);
	if (!segment || !(props instanceof Props) || scene?.version !== segment.sceneVersion) return null;
	const named = stepsOf(at);
	const isCell = named !== null && ['string', 'number'].includes(typeof propAt(segment.props, named));
	const { exact } = isCell || text === undefined ? { exact: [] } : textHolders(props, text);
	const found = isCell ? at : exact.length === 1 && exact[0] ? pointerOf(exact[0].cell.path) : null;
	const path = found === null ? null : stepsOf(found);
	const kind = path && fieldAt(scene.fields, segment.props, path)?.kind;
	return kind === 'text' || kind === 'number' ? found : null;
}

/** 속성에서 그 자리의 칸을 보이는 데로 가져오고 글을 모두 고른다 */
export function openField(panel: HTMLElement | undefined, at: string) {
	const field = panel?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-at="${CSS.escape(at)}"]`);
	field?.focus({ preventScroll: true });
	field?.select();
	field?.scrollIntoView({ block: 'center' });
}

/** 무대에서 고른 글이 그 목록의 몇째 항목에 든 것인지. 그 목록의 글이 아니면 undefined다 */
export function itemAt(at: string | undefined, list: FieldPath): number | undefined {
	const inside = pointerOf(list) + '/';
	const key = at?.startsWith(inside) ? at.slice(inside.length).split('/')[0] : '';
	return /^\d+$/.test(key) ? Number(key) : undefined;
}

// 임의의 칸 이름은 '.'이나 '/'로 나눌 수 없다. 바뀐 경로만 복사한다.
export function replace(value: JsonValue, [head, ...rest]: FieldPath, next: JsonValue): JsonValue {
	if (head === undefined) return next;
	if (typeof head === 'number' && Array.isArray(value)) return value.with(head, replace(value[head], rest, next));
	if (typeof head === 'string' && isJsonObject(value)) return { ...value, [head]: replace(value[head], rest, next) };
	return value;
}

export function changeProp(part: EditorPart, path: FieldPath, value: JsonValue, preview = false, shift?: ItemShift, edits?: TextSteps) {
	const current = part.actions.current();
	const segment = current.segment;
	if (!segment || !sameSelection(part.view, current) || propAt(segment.props, path) === undefined) {
		return '편집하던 칸이 바뀌었습니다.';
	}
	const props = replace(segment.props, path, value);
	if (!isJsonObject(props)) return '슬라이드의 내용을 확인하세요.';
	return submit(part, { kind: 'setProps', id: segment.id, props, ...(edits && { edits }), ...(shift && { list: { at: pointerOf(path), ...shift } }) }, preview);
}

export function beatNotes(view: EditorView, index: number, notes: string): EditJson | null {
	const segment = view.segment;
	if (!segment?.beats[index]) return null;
	const beats = segment.beats.map((beat, i) => {
		if (i !== index) return beat;
		const next = { ...beat };
		if (notes) next.notes = notes;
		else delete next.notes;
		return next;
	});
	return { kind: 'setBeats', id: segment.id, beats };
}

/** 덱의 언어를 정했으면 그 언어를 지원하는 테마부터 놓고, 나머지에는 까닭을 적는다. 맞지 않는 테마도 목록에 남긴다 */
export function themeOptions(
	library: InspectorLibrary, generation: EditorView['generation'], language?: DeckLanguage, rules?: ThemeLanguages | null
): Option[] {
	const usable = (['adopted', 'candidate'] as const).flatMap((status) => library.themes
		.filter((theme) => theme.status === status && Object.hasOwn(generation.themes, theme.id)));
	return usable.sort((a, b) => rules ? rules.rank(language, a.languages) - rules.rank(language, b.languages) : 0).map(({ id, name, status, languages }) => ({
		value: id, label: [name, status === 'candidate' && '후보', rules?.note(language, languages)].filter(Boolean).join(' · ')
	}));
}

// media에는 px 판독 여부만 있다. 확실한 이름이 없으면 그림과 영상을 함께 제공한다.
export function mediaKind(label: string, key: string, branch?: string): MediaKind {
	if (/^(영상|동영상|비디오|video|clip)$/i.test(label)) return 'video';
	if (/^(그림|사진|이미지|image|photo)$/i.test(label)) return 'image';
	if (branch === 'video' || /^(video|clip)$/i.test(key)) return 'video';
	if (branch === 'image' || /^(image|photo)$/i.test(key)) return 'image';
	return 'either';
}

export function compatible(assets: InspectorAsset[], kind: MediaKind, preferred?: string) {
	const rows = assets.filter((asset) => kind === 'either' || (asset.kind === 'video') === (kind === 'video'));
	return rows.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
}

export function numericInput(raw: string, field: Extract<FieldJson, { kind: 'number' }>) {
	const text = raw.trim();
	if (/^[+-]?(?:\.?|(?:\d+\.?\d*|\.\d+)[eE][+-]?)$/.test(text)) return null;
	if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) || !Number.isFinite(Number(text))) return '유한한 수를 입력하세요.';
	const value = Number(text);
	if (field.min !== null && value < field.min) return field.min === Number.MIN_VALUE ? '0보다 큰 수를 입력하세요.' : field.min + ' 이상으로 입력하세요.';
	if (field.max !== null && value > field.max) return field.max + ' 이하로 입력하세요.';
	return value;
}

/** 칸에 보이는 수. 무대에서 끌어 생긴 긴 소수는 px 칸에서만 둘째 자리까지 보인다. 저장한 값은 고칠 때까지 그대로다 */
export function shownNumber(value: number, field: Extract<FieldJson, { kind: 'number' }>): string {
	return String(field.unit === 'px' ? Number(value.toFixed(2)) : value);
}

export function fieldName(field: FieldJson): string {
	return field.kind === 'list' ? fieldName(field.item) : field.label;
}

/**
 * 항목에는 id가 없다. 목록의 길이나 차례가 바뀌면 같은 번호에 다른 항목이 와 있을 수 있다.
 * 길이가 바뀌었으면 앞쪽과 그 항목이 그대로이고 뒤에서 바뀐 것이 분명할 때만 같은 항목으로 본다.
 */
export function sameItem(before: JsonValue[], after: JsonValue[], index: number) {
	const text = (items: JsonValue[]) => JSON.stringify(items);
	if (before.length === after.length) {
		// 내용을 고치면 목록에 든 값이 달라진다. 값은 그대로인데 이 자리만 다르면 차례가 바뀐 것이다.
		const values = (items: JsonValue[]) => text(items.map((item) => JSON.stringify(item)).sort());
		return text([before[index]]) === text([after[index]]) || values(before) !== values(after);
	}
	if (text(before.slice(0, index + 1)) !== text(after.slice(0, index + 1))) return false;
	const rest = before.slice(index + 1);
	// 같은 값이 이어지면 그 항목과 다음 항목 중 어느 쪽을 지웠는지 구별할 수 없다.
	return after.length > before.length || text(after.slice(after.length - rest.length)) !== text(rest);
}

/** 그 번호의 항목이 내용까지 그대로인지. 바깥에서 바뀐 목록에서는 고친 항목과 새로 온 항목을 가를 수 없어 이것만 믿는다 */
export const sameValue = (before: JsonValue[], after: JsonValue[], index: number) =>
	index < before.length && JSON.stringify(before[index]) === JSON.stringify(after[index]);

const names = new Map(Object.entries({
	text: '글', image: '그림', shape: '도형', video: '영상', rect: '사각형', ellipse: '타원', bar: '막대', line: '선',
	fill: '채우기', whole: '전체 보이기',
	auto: '자동', beside: '눈금 옆에 세로로', above: '축 위에 가로로', top: '위', right: '오른쪽',
	none: '없음', done: '지난 일', ahead: '앞으로 할 일',
	'--font-heading': '제목 글꼴', '--font-sans': '본문 글꼴', '--font-mono': '고정폭 글꼴',
	'--color-text-primary': '기본 글자', '--color-text-secondary': '보조 글자', '--color-accent': '강조',
	'--color-accent-muted': '옅은 강조', '--color-accent-light': '밝은 강조', '--color-text-muted': '흐린 글자',
	'--color-slide-bg': '슬라이드 바탕', '--color-surface': '표면', '--color-border': '테두리',
	'--color-success': '성공', '--color-success-bg': '성공 바탕', '--color-danger': '오류', '--color-danger-bg': '오류 바탕'
}));
export const optionName = (name: string) => names.get(name) ?? name;

export function itemName(item: JsonValue, field: FieldJson) {
	if (Array.isArray(item)) return fieldName(field) + ' ' + item.length + '개';
	if (isJsonObject(item) && field.kind === 'variant') {
		const kind = String(item[field.tag]);
		const text = Object.entries(field.cases[kind] ?? {}).find(([, child]) => child.kind === 'text');
		if (text && item[text[0]]) return String(item[text[0]]).replace(/\s+/g, ' ');
		return optionName(kind);
	}
	if (field.kind === 'boolean') return item === true ? '켜짐' : '꺼짐';
	return field.kind === 'media' ? field.label : String(item) || fieldName(field);
}

/** 미리보기에서 해당 갈래에 맞는 초기값을 찾는다. 매체가 없으면 참조를 임의로 만들지 않는다. */
export function initialValue(field: FieldJson, examples: JsonValue[] = [], branch?: string, previous?: JsonObject): JsonValue {
	switch (field.kind) {
		case 'list': return [];
		case 'beat': return 0;
		case 'boolean': return false;
		case 'text': return '';
		case 'media': return examples.find((item) => typeof item === 'string') ?? '';
		case 'number': return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, field.min === Number.MIN_VALUE ? 1 : 0));
		case 'color':
		case 'select': return field.options[0];
		case 'variant': {
			const tag = branch ?? Object.keys(field.cases)[0];
			const sample = examples.find((item): item is JsonObject => isJsonObject(item) && item[field.tag] === tag);
			const value: JsonObject = { [field.tag]: tag };
			const before = previous && field.cases[String(previous[field.tag])];
			for (const [key, child] of Object.entries(field.cases[tag])) {
				const keep = previous && before && Object.hasOwn(before, key) && before[key].kind === child.kind && child.kind !== 'media';
				value[key] = keep ? previous[key] : sample && Object.hasOwn(sample, key) && child.kind !== 'beat'
					? sample[key] : initialValue(child);
			}
			return value;
		}
	}
}

/** 애셋을 고르고 들어온 때 처음 열 항목. 그 애셋을 받을 칸이 있는 첫 항목이고, 목록에 그런 항목이 없으면 undefined다 */
export function itemFor(field: FieldJson, items: JsonValue[], asset: InspectorAsset): number | undefined {
	if (field.kind !== 'variant') return undefined;
	const found = items.findIndex((item) => {
		if (!isJsonObject(item)) return false;
		const branch = String(item[field.tag]);
		return Object.entries(field.cases[branch] ?? {})
			.some(([key, child]) => child.kind === 'media' && compatible([asset], mediaKind(child.label, key, branch)).length > 0);
	});
	return found < 0 ? undefined : found;
}
