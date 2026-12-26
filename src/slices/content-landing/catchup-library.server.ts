/** 한쪽에서 지운 참고를 다른 쪽이 쓰면, 합친 판의 참고 목록은 읽을 수 없다. 브랜치를 옮기기 전에 그 까닭을 찾는다. */
import { bindCheckout } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';
import type { Stranded } from './catchup.wire.ts';
import type { LibraryFile, LibraryPorts } from './ports.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

type Ports = Pick<LibraryPorts, 'read' | 'removal'> & { themes: Pick<LibraryPorts['themes'], 'introduced'> };

/** 파일에 적은 이름이다. 읽을 수 없으면 경로로 부른다. */
function title({ path, bytes }: LibraryFile): string {
	try {
		const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
		if (value && typeof value === 'object') {
			if ('title' in value && typeof value.title === 'string') return value.title;
			if ('name' in value && typeof value.name === 'string') return value.name;
		}
	} catch {
		// 아래에서 경로를 쓴다.
	}
	return path;
}

/**
 * 합치기 전의 실험(ours)은 읽을 수 있었는데 라이브(theirs)와 합친 커밋은 읽을 수 없으면 까닭을 준다. 문제가 없으면 null이다. 전부터 어긋난
 * 실험은 막지 않는다. 라이브 변경을 가져와야 고칠 수 있을 때도 있다.
 */
export async function strandedLibrary(ports: Ports, tree: WriterCheckout, ours: string, theirs: string, commit: string): Promise<Stranded | null> {
	const site = await bindCheckout(tree);
	const before = await readTransferFiles(site, ours);
	const after = await readTransferFiles(site, commit);
	if (!ports.read(before.library).ok) return null;
	const introduced = ports.themes.introduced([...before.library, ...before.themes], [...after.library, ...after.themes]);
	if (ports.read(after.library).ok && !introduced.length) return null;
	const left = new Set(after.library.map(({ path }) => path));
	/** 사라진 파일을 되살린 판에서 누가 쓰는지 묻는다. 어긋난 판에서는 목록을 읽을 수 없어 알 수 없다. */
	function uses(side: readonly LibraryFile[]) {
		const gone = side.filter(({ path }) => !left.has(path));
		const library = [...after.library, ...gone].sort((a, b) => a.path < b.path ? -1 : 1);
		return gone.filter(({ path }) => /^library\/(?:items|sets)\/[^/]+\.json$/.test(path)).flatMap((file) => {
			const plan = ports.removal({ library, themes: after.themes, decks: after.decks }, file.path, []);
			return plan.ok && plan.value.used ? ['「' + title(file) + '」: ' + plan.value.used] : [];
		});
	}
	const mine = uses(before.library);
	if (mine.length) return { by: 'live', uses: mine };
	const live = uses((await readTransferFiles(site, theirs)).library);
	return { by: live.length ? 'experiment' : null, uses: live };
}
