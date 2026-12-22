import * as v from 'valibot';
import { checkMembers } from './set.decide.ts';
import { Member, MissingItem, MissingPiece, RefSet } from './set.model.ts';
import { ItemId, ItemPieces, PieceId, type PieceListJson } from './set.values.ts';
import { fieldMessage, shapeIssues, slug, type TasteIssueJson } from './taste.values.ts';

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

export function readRefSet(file: string, raw: unknown, items: readonly PieceListJson[]):
	{ ok: true; value: RefSetJson } | { ok: false; issues: TasteIssueJson[] } {
	const parsed = v.safeParse(schema(file), raw, { abortPipeEarly: true, message: fieldMessage });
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
