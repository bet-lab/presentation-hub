// 목록, 확인 창, 참조가 구간을 부르는 이름. 서버의 명령도 함께 쓰도록 순수 함수로 둔다. 구간 id는 이름으로 쓰지 않는다.
// SegmentJson과 SceneMetaJson을 그대로 받는다. wire 파일은 같은 슬라이스의 wire를 import할 수 없어 읽는 칸만 적는다.

type Field = { kind: string; emphasis?: true; item?: Field; tag?: string; cases?: Record<string, Record<string, Field>> };
type Segment = { scene: string; props: Readonly<Record<string, unknown>> };

const isTable = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** 한 줄로 이은 글. 본문에서 굵게 적는 **표시**는 이름에서 뺀다 */
function line(value: unknown, literal = false) {
	const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
	return literal ? text : text.replace(/\*\*(.+?)\*\*/g, '$1');
}

function first<T>(items: readonly T[], read: (item: T) => string) {
	for (const item of items) {
		const text = read(item);
		if (text) return text;
	}
	return '';
}

/** 선언한 차례의 첫 글. 목록은 앞 항목부터, 갈래는 고른 갈래의 칸만 본다. */
function written(value: unknown, field: Field): string {
	if (field.kind === 'text') return line(value, field.emphasis);
	const { item, tag, cases } = field;
	if (item && Array.isArray(value)) return first(value, (entry) => written(entry, item));
	if (tag === undefined || !cases || !isTable(value)) return '';
	return inside(value, cases[String(value[tag])] ?? {});
}

const inside = (props: Readonly<Record<string, unknown>>, fields: Record<string, Field>) =>
	first(Object.entries(fields), ([name, field]) => written(props[name], field));

/** 제목 칸, 자유 배치의 첫 글, 장면이 선언한 차례의 첫 글 칸, 장면 이름, 장면 id의 차례로 찾는다. */
export function segmentTitle({ scene, props }: Segment, meta: { name: string; fields: Record<string, Field> } | undefined): string {
	const boxes: unknown[] = Array.isArray(props.boxes) ? props.boxes : [];
	return line(props.title, meta?.fields.title?.emphasis) || first(boxes, (box) => isTable(box) ? line(box.text) : '') ||
		(meta ? inside(props, meta.fields) || meta.name : scene);
}
