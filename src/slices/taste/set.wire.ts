import * as v from 'valibot';
import { checkMembers } from './set.decide.ts';
import { Member, MissingItem, MissingPiece, RefSet } from './set.model.ts';
import { ItemId, ItemPieces, PieceId, type PieceListJson } from './set.values.ts';
import { fieldMessage, shapeIssues, slug, type TasteIssueJson } from './taste.values.ts';

const options = { abortPipeEarly: true, message: fieldMessage };
const text = v.pipe(v.string('글이 필요하다'), v.check((value) => value.trim().length > 0, '빈 글을 쓸 수 없다'));
const member = v.strictObject({
	item: v.pipe(v.string(), v.transform(ItemId.parse), v.custom<ItemId>((value) => value instanceof ItemId, '항목 id에 종류와 이름을 적는다')),
	piece: v.exactOptional(v.pipe(v.string(), v.transform(PieceId.parse), v.custom<PieceId>((value) => value instanceof PieceId, '조각 id를 확인한다'))),
	note: v.exactOptional(v.string())
});
const schema = (file: string) => v.strictObject({
	v: v.literal(1, '묶음의 판은 1이다'),
	id: v.pipe(v.string(), v.regex(slug, '묶음 id를 확인한다'),
		v.check((id) => file === `library/sets/${id}.json`, '묶음 경로와 id가 다르다')),
	name: text,
	about: v.array(v.strictTuple([text, v.string()], '이름과 값을 한 쌍으로 적는다')),
	members: v.array(member),
	created: v.strictObject({
		at: v.pipe(v.string(), v.isoTimestamp('만든 시각을 ISO 형식으로 적는다'),
			v.check((at) => Number.isFinite(Date.parse(at)) &&
				new Date(at.slice(0, 10)).toISOString().slice(0, 10) === at.slice(0, 10), '만든 시각을 확인한다')),
		how: text
	})
});
export type RefSetJson = v.InferInput<ReturnType<typeof schema>>;
type SetResult = { ok: true; value: RefSetJson } | { ok: false; issues: TasteIssueJson[] };

export function readRefSet(file: string, raw: unknown, items: readonly PieceListJson[]): SetResult {
	const parsed = v.safeParse(schema(file), raw, options);
	if (!parsed.success) return { ok: false, issues: shapeIssues(file, parsed.issues) };
	const { members } = parsed.output;
	const group = new RefSet(members.map(({ item, piece }) => new Member(item, piece)));
	const issues = checkMembers(group, new ItemPieces(items)).flatMap((error, index): TasteIssueJson[] => {
		if (!error) return [];
		const path = `/members/${index}`;
		if (error instanceof MissingItem) {
			return [{ file, path: path + '/item', rule: 'missing-item', message: `목록에서 항목을 찾을 수 없다 (${error.item.text})` }];
		}
		if (error instanceof MissingPiece) {
			return [{ file, path: path + '/piece', rule: 'missing-piece',
				message: `항목에서 조각을 찾을 수 없다 (${error.item.text}/${error.piece.text})` }];
		}
		const unreachable: never = error;
		return unreachable;
	});
	if (issues.length) return { ok: false, issues };
	return {
		ok: true,
		value: {
			...parsed.output,
			members: members.map(({ item, piece, ...rest }) => ({
				...rest, item: item.text, ...(piece && { piece: piece.text })
			}))
		}
	};
}

// 참고 화면이 묶음을 고치는 요청. 구성원 한 자리만 더하거나 빼고, 이름·설명과 다른 자리의 메모는 받지 않는다. 항목과 조각이 이 판에
// 있는지는 고친 묶음 전체를 다시 읽을 때 한 번에 본다.
const aim = { item: v.string(), piece: v.exactOptional(v.string()) };
const place = v.strictObject({ ...aim, note: v.exactOptional(v.string()) });
const position = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const added = v.strictObject({ add: place, at: v.exactOptional(position) });
const removed = v.strictObject({ remove: v.strictObject(aim), at: position });
const created = v.strictObject({ name: v.string(), add: v.exactOptional(place) });

/** 고친 값도 파일을 읽을 때와 같은 검사를 지나야 한다. 원문의 칸 순서를 지키려고 검사기의 출력 대신 넘긴 값을 돌려준다. */
function checked(file: string, value: RefSetJson, items: readonly PieceListJson[]): SetResult {
	const result = readRefSet(file, value, items);
	return result.ok ? { ok: true, value } : result;
}

/** 원문에서 한 자리만 바꾼다. 같은 참고가 여러 자리에 있을 수 있어 뺄 때는 순번과 항목이 모두 맞아야 한다. */
export function editRefSet(file: string, source: RefSetJson, raw: unknown, items: readonly PieceListJson[]): SetResult {
	const parsed = v.safeParse(raw && typeof raw === 'object' && 'remove' in raw ? removed : added, raw, options);
	if (!parsed.success) return { ok: false, issues: shapeIssues(file, parsed.issues) };
	const members = [...source.members];
	const edit = parsed.output;
	const at = edit.at ?? members.length;
	const there = members[at];
	if ('remove' in edit ? there?.item !== edit.remove.item || there.piece !== edit.remove.piece : at > members.length) {
		return { ok: false, issues: [{ file, path: '/at', rule: 'member-place', message: '묶음의 그 자리에 있는 참고가 다르다' }] };
	}
	if ('remove' in edit) members.splice(at, 1);
	else members.splice(at, 0, edit.add);
	return checked(file, { ...source, members }, items);
}

/** 이름만 받는다. 나머지는 빈 칸으로 두고 만든 시각과 자리를 적는다. */
export function createRefSet(file: string, raw: unknown, items: readonly PieceListJson[], at: string): SetResult {
	const parsed = v.safeParse(created, raw, options);
	if (!parsed.success) return { ok: false, issues: shapeIssues(file, parsed.issues) };
	const { name, add } = parsed.output;
	const id = file.slice('library/sets/'.length, -'.json'.length);
	return checked(file, {
		v: 1, id, name: name.trim(), about: [], members: add ? [add] : [], created: { at, how: '참고 화면에서 만듦' }
	}, items);
}
