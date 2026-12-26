/** 한쪽에서 지운 참고를 다른 쪽이 쓰면, 합친 판의 참고 목록은 읽을 수 없다. 브랜치를 옮기기 전에 그 까닭을 찾는다. */
import { bindCheckout } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import type { Stranded } from './catchup.wire.ts';
import type { LibraryPorts } from './ports.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

type Ports = Pick<LibraryPorts, 'read' | 'missing'> & { themes: Pick<LibraryPorts['themes'], 'introduced'> };
/** ours는 합치기 전의 실험, theirs는 가져올 라이브, merged는 둘을 합친 커밋이다. */
type Merge = { ours: string; theirs: string; merged: string; conflicts: readonly string[] };

/** 까닭을 찾지 못했을 때 적을 진단의 수 */
const ISSUES = 3;

/**
 * 합치기 전의 실험은 읽을 수 있었는데 합친 커밋은 읽을 수 없으면 까닭을 준다. 문제가 없으면 null이다. 전부터 어긋난 실험은 막지 않는다. 라이브
 * 변경을 가져와야 고칠 수 있을 때도 있다.
 */
export async function strandedLibrary(
	ports: Ports, tree: WriterCheckout, { ours, theirs, merged, conflicts }: Merge
): Promise<Stranded | null> {
	const site = await bindCheckout(tree);
	const before = await readTransferFiles(site, ours);
	const after = await readTransferFiles(site, merged);
	if (!ports.read(before.library).ok) return null;
	const introduced = ports.themes.introduced([...before.library, ...before.themes], [...after.library, ...after.themes]);
	const read = ports.read(after.library);
	if (read.ok && !introduced.length) return null;
	const live = await readTransferFiles(site, theirs);
	const left = new Set(after.library.map(({ path }) => path));
	const mine = new Map(before.library.map((file) => [file.path, file]));
	const other = new Map(live.library.map((file) => [file.path, file]));
	// 두 쪽이 서로의 참고를 지웠으면 한쪽만 되살려서는 목록을 읽을 수 없다.
	const gone = [...new Map([...other, ...mine]).values()].filter(({ path }) => !left.has(path));
	const uses = ports.missing(after, gone, conflicts).map(({ path, title, users, chosen }) => ({
		by: mine.has(path) && !other.has(path) ? 'live' as const : 'experiment' as const, title, users, chosen
	}));
	const found = uses.length ? [] : [...read.ok ? [] : read.issues, ...introduced];
	return { uses, issues: found.slice(0, ISSUES).map(({ file, message }) => file + ': ' + message) };
}

/** 첫 줄에 결과와 할 일을 적고, 지운 쪽과 고칠 곳이 같은 것끼리 한 문단으로 모은다. start가 아니면 충돌을 푼 결과를 저장하다 멈춘 것이다. */
export function strandedMessage({ uses, issues }: Stranded, start: boolean): string {
	const stopped = start ? '라이브 변경을 가져오지 않았습니다. 실험은 그대로입니다.' : '해결한 내용을 저장하지 않았습니다.';
	if (!uses.length) return [stopped + ' 합치면 참고 목록을 읽을 수 없습니다.', ...issues].join('\n');
	const cases = [
		['live', false, '라이브에서 삭제한 참고를 이 실험에서 쓰고 있습니다. 실험의 쓰는 곳에서 뺀 뒤 다시 가져오세요.'],
		['live', true, '라이브에서 삭제한 자료의 일부만 남습니다. 다시 가져와 그 항목에서 「라이브 사용」을 고르세요.'],
		['experiment', false, '이 실험에서 삭제한 참고를 라이브에서 쓰고 있습니다. 라이브의 쓰는 곳에서 뺀 뒤 다시 가져오세요.'],
		['experiment', true, '이 실험에서 삭제한 자료의 일부만 남습니다. 다시 가져와 그 항목에서 「실험 사용」을 고르세요. 라이브의 자료를 남기려면 실험에서 삭제한 것을 먼저 되돌리세요.']
	] as const;
	const parts = cases.flatMap(([by, chosen, next]) => {
		const lines = uses.filter((use) => use.by === by && use.chosen === chosen).map(({ title, users }) => `「${title}」: ${users}에서 씁니다.`);
		return lines.length ? [[next, ...lines].join('\n')] : [];
	});
	return [start ? stopped : stopped + ' 「가져오기 중단」을 누르고 아래대로 하세요.', ...parts].join('\n\n');
}
