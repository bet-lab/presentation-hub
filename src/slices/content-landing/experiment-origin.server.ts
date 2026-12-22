/** 공유 실험과 충돌 실험은 도착한 커밋 자체에서 시작한다. 라이브나 원격의 브랜치 이름을 다시 풀지 않는다. */
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { treeOf } from './objects.server.ts';
import { distinctPaths, regularFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';

/** 로컬 생성과 달리 명시 인수 뒤에도 최초 출처와 전체 OID를 함께 보존한다. */
export type Origin = { kind: 'shared' | 'conflict'; commit: ObjectName };

/** 판에 맞는 전체 객체 이름만 등록하거나 기록에서 읽는다. */
function oid(raw: unknown, format: string): ObjectName {
	const id = ObjectName.parse(raw, format);
	if (!id) throw new Error('전체 커밋 이름이 필요합니다.');
	return id;
}

/** 태그·트리와 지원하지 않는 파일·링크는 브랜치와 작업 폴더를 만들기 전에 거절한다. */
export async function receivedCommit(live: Checkout, raw: string): Promise<ObjectName> {
	const id = oid(raw, live.format);
	if (await gitText(live.root, ['cat-file', '-t', id.text]) !== 'commit' ||
		!distinctPaths((await treeOf(live, id)).keys())) throw new Error('실험 커밋을 확인하지 못했습니다.');
	checkAnchor(live);
	return id;
}

/** 읽은 출처는 소유 증거가 아니다. 호출자가 실제 워크트리에서 재구성한 기록 전체와 대조한다. */
export function originOf(raw: string, format: string, name: string): Origin | undefined {
	const fields: unknown = JSON.parse(raw);
	if (!fields || typeof fields !== 'object') throw new Error('실험의 출처를 확인할 수 없습니다.');
	if (!('kind' in fields) && !('commit' in fields)) return undefined;
	if (!('kind' in fields) || (fields.kind !== 'shared' && fields.kind !== 'conflict') || !('commit' in fields)) {
		throw new Error('실험의 출처를 확인할 수 없습니다.');
	}
	const commit = oid(fields.commit, format);
	if (fields.kind === 'conflict' && !forConflict(name, commit.text)) throw new Error('충돌의 시작 커밋이 달라졌습니다.');
	return { kind: fields.kind, commit };
}

/** 이름은 충돌 후보를 좁히는 데만 사용한다. 재접수할 때에는 항상 전체 OID를 비교한다. */
export function conflictStem(commit: string): string {
	return 'sync-' + commit.slice(0, 12);
}

/** 선점한 이름을 건너뛰면서 붙인 일련번호도 허용한다. */
export function forConflict(name: string, commit: string): boolean {
	const stem = conflictStem(commit);
	return name === stem || (name.startsWith(stem + '-') && /^(?:[2-9]|[1-9][0-9]+)$/.test(name.slice(stem.length + 1)));
}

const localOutputs = [
	{ dir: '.hub', probe: '.hub/', ignore: '*\n' },
	{ dir: 'node_modules', probe: 'node_modules/', ignore: '*\n' },
	...['.agents/skills', '.claude/skills'].map((dir) => ({
		dir, probe: dir + '/presentation-hub-', ignore: '/.gitignore\n/presentation-hub-*\n'
	}))
];

/**
 * 받은 커밋에 편집 도구용 무시 규칙이 없을 때만 이 사본의 출력 폴더에 자기 자신도 무시하는 규칙을 둔다.
 * 공용 info/exclude와 추적 파일은 고치지 않는다. check-ignore는 고정된 경로만 받으며 literal 모드를 지원하지 않는다.
 */
export async function excludeLocalOutputs(site: Checkout, confirm: () => void): Promise<void> {
	let ignored = new Set<string>();
	try {
		const paths = localOutputs.map(({ probe }) => probe);
		const result = await gitText(site.root, ['--no-literal-pathspecs', 'check-ignore', '--no-index', '--', ...paths]);
		ignored = new Set(result.split('\n'));
	} catch (error) {
		// 검사한 경로 중 무시된 것이 하나도 없으면 Git의 종료 코드는 1이다.
		if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
	}
	confirm();
	for (const { dir: path, probe, ignore } of localOutputs) {
		if (ignored.has(probe)) continue;
		let dir = site.root;
		for (const part of path.split('/')) {
			dir = join(dir, part);
			if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir);
			if (!lstatSync(dir).isDirectory() || realpathSync.native(dir) !== dir ||
				lstatSync(join(dir, '.git'), { throwIfNoEntry: false })) throw new Error('준비할 폴더가 달라졌습니다.');
		}
		const file = join(dir, '.gitignore');
		if (!regularFile(file)) writeFileSync(file, ignore, { flag: 'wx' });
	}
}
