/** 같은 기기에서 관리 실험의 상태를 확인하고, 그때 본 대상만 보관·복원한다. */
import * as v from 'valibot';
import { WritePath } from './write.values.ts';

export const HUB_DROP_PATH = '/api/hub/drop';
export const DROP_REQUEST_BYTES = 4096;
export const DROP_RESPONSE_BYTES = 4 * 1024 * 1024;

const Text = v.pipe(v.string(), v.nonEmpty());
const Name = v.pipe(Text, v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), v.check((name) => name !== 'main'));
const Oid = v.pipe(Text, v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/), v.check((id) => !/^0+$/.test(id)));
const Hash = v.pipe(Text, v.regex(/^[a-f0-9]{64}$/));
const Count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const Path = v.pipe(Text, v.check((path) => WritePath.parse(path) !== null));
const Target = {
	name: Name,
	checkout: v.nullable(v.strictObject({ repository: Hash, commit: Oid }))
};

export function dropRef(ref: string) {
	const match = /^refs\/hub\/trash\/([^/]+)\/(0|[1-9]\d{0,15})-[a-f0-9]{32}$/.exec(ref);
	if (!match || !v.is(Name, match[1])) return null;
	const archivedAt = Number(match[2]);
	return archivedAt <= 8_640_000_000_000_000 ? { name: match[1], archivedAt } : null;
}

const Ref = v.pipe(Text, v.maxLength(160), v.check((ref) => dropRef(ref) !== null));
const Command = v.variant('action', [
	v.strictObject({ action: v.literal('preview'), ...Target }),
	v.strictObject({ action: v.literal('drop'), ...Target, token: Hash, remote: v.nullable(Oid) }),
	v.strictObject({ action: v.literal('restore'), ref: Ref, commit: Oid }),
	v.strictObject({ action: v.literal('archives') })
]);

const Preview = v.strictObject({
	name: Name, owner: v.picklist(['files', 'hub']), commit: Oid, live: Oid, dirty: v.boolean(),
	changes: v.array(Path), unlanded: Count, token: Hash
});
const Archive = v.pipe(
	v.strictObject({ name: Name, ref: Ref, commit: Oid, archivedAt: Count }),
	v.check(({ name, ref, archivedAt }) => {
		const parts = dropRef(ref);
		return parts?.name === name && parts.archivedAt === archivedAt;
	})
);
const problem = <S extends string>(state: S) =>
	v.strictObject({ state: v.literal(state), code: v.pipe(Text, v.maxLength(128)), message: v.pipe(Text, v.maxLength(4096)) });
const Response = v.variant('state', [
	v.strictObject({ state: v.literal('preview'), preview: Preview, remote: v.nullable(Oid) }),
	v.strictObject({ state: v.literal('dropped'), archive: Archive, remote: v.picklist(['kept', 'deleted', 'failed']) }),
	v.strictObject({ state: v.literal('restored'), name: Name, commit: Oid }),
	v.strictObject({ state: v.literal('archives'), archives: v.array(Archive) }),
	problem('rejected'), problem('unknown')
]);

export type DropCommandJson = v.InferOutput<typeof Command>;
export type DropCommandResponseJson = v.InferOutput<typeof Response>;

export function readDropCommand(value: unknown): DropCommandJson | null {
	const parsed = v.safeParse(Command, value);
	if (!parsed.success) return null;
	const result = parsed.output;
	if (result.action === 'drop' && result.checkout && result.remote &&
		result.checkout.commit.length !== result.remote.length) return null;
	return result;
}

export function readDropCommandResponse(value: unknown): DropCommandResponseJson | null {
	const parsed = v.safeParse(Response, value);
	if (!parsed.success) return null;
	const result = parsed.output;
	if (result.state === 'preview') {
		const { commit, live, changes, dirty } = result.preview;
		if (commit.length !== live.length || (result.remote && result.remote.length !== commit.length) ||
			dirty !== (changes.length > 0) || new Set(changes).size !== changes.length) return null;
	}
	if (result.state === 'archives' && new Set(result.archives.map((item) => item.ref)).size !== result.archives.length) return null;
	return result;
}
