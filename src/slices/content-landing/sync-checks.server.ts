import * as v from 'valibot';
import { editorOf } from '../../platform/editor.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { deckFile } from './deck-names.server.ts';

const label = v.pipe(v.string(), v.nonEmpty(), v.maxLength(160), v.regex(/^[^@/\\\p{C}]+$/u));
const rule = v.picklist([
	'beat-order', 'beat-out-of-range', 'beat-at-range-start', 'duplicate-segment-id', 'prop-field',
	'deck-version-newer', 'deck-shape', 'deck-unreadable', 'pin-stray', 'theme-missing', 'media-missing', 'media-format', 'media-metadata-invalid', 'unknown'
]);
// 읽지 못한 덱도 제목이나 매체가 가리키는 슬라이드는 확인할 수 있다.
const deckInfo = v.object({
	title: v.optional(v.unknown()),
	segments: v.fallback(v.array(v.fallback(v.nullable(v.object({ id: v.string() })), null)), [])
});
const limit = 3;
const item = v.strictObject({
	deck: v.pipe(v.string(), v.check(validDeckId)), title: v.nullable(label), by: v.nullable(label),
	slide: v.nullable(v.pipe(v.number(), v.safeInteger(), v.minValue(1))), rule
});
export const syncChecks = v.strictObject({
	decks: v.pipe(v.array(item), v.minLength(1), v.maxLength(limit)),
	more: v.pipe(v.number(), v.safeInteger(), v.minValue(0))
});
export type SyncChecks = v.InferOutput<typeof syncChecks>;
export type DeckFailure = { slide: number | null; rule: string; segment?: string };

/** 파일이 없는 것은 원본이든 파생본이든, 바이트든 메타든 고치는 법이 같다. 원본을 다시 넣는다. */
const ruleOf = (name: string) => name.replace(/^media-(?:derived-)?(?:meta-)?missing$/, 'media-missing');

/** 검사한 사본과 같은 판에서 제목을 읽는다. 허브가 임시로 만든 병합 커밋은 편집자로 세지 않는다. */
export async function describeChecks(root: string, commit: string, failures: Map<string, DeckFailure>): Promise<SyncChecks> {
	const decks = await Promise.all([...failures].slice(0, limit).map(async ([deck, issue]) => {
		const path = deckFile(deck);
		const [data, by] = await Promise.all([
			gitText(root, ['show', commit + ':' + path]).then((raw) => v.parse(deckInfo, JSON.parse(raw))).catch(() => null),
			gitText(root, ['log', '-1', '--no-merges', '--format=%an', commit, '--', path]).then(editorOf).catch(() => null)
		]);
		const title = data?.title;
		const name = ruleOf(issue.rule);
		const index = issue.segment && data ? data.segments.findIndex((item) => item?.id === issue.segment) : -1;
		return {
			deck, title: v.is(label, title) ? title : null, by: v.is(label, by) ? by : null,
			slide: index < 0 ? issue.slide : index + 1, rule: v.is(rule, name) ? name : 'unknown' as const
		};
	}));
	return { decks, more: failures.size - decks.length };
}
