/** 서버의 확인을 기다리는 동안 바뀐 작업 사본이나 decks 폴더에 새 파일을 놓지 않는다. */
import {
	closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, realpathSync, writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { bindCheckout, checkAnchor, readHead } from './checkout.server.ts';
import type { CommandCheckout } from './command-checkout.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { mediaPending, unfinished } from './experiment-media-files.server.ts';

const changed = () => new Error('작업 사본이나 덱 폴더가 달라졌습니다. 경로와 커밋을 확인하세요.');

function directory(path: string): string | null {
	const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	if (!stat) return null;
	if (!stat.isDirectory() || realpathSync.native(path) !== path ||
		lstatSync(join(path, '.git'), { throwIfNoEntry: false })) throw changed();
	return stat.dev + ':' + stat.ino;
}

/** 확인 전에는 읽기만 한다. 반환한 함수는 서버가 같은 files 사본을 확인한 뒤 한 번만 호출한다. */
export async function prepareDeck(here: CommandCheckout, id: string, content: string) {
	if (!validDeckId(id)) throw new Error('덱 id는 소문자와 숫자 덩어리를 하이픈으로 이은 이름입니다.');
	const site = await bindCheckout(here);
	const decks = join(site.root, 'decks');
	const before = directory(decks);
	const folder = join(decks, id);
	const file = join(folder, 'deck.json');
	return async () => {
		if ((await readHead(site)).text !== here.checkout.commit || directory(decks) !== before) throw changed();
		// 서버가 답한 뒤에 시작한 매체 추가나 참고 수집도 본다. 여기부터 파일을 닫을 때까지 기다리는 곳이 없다.
		if (mediaPending(site)) throw new Error(unfinished(site));
		if (before === null) mkdirSync(decks);
		const parent = directory(decks);
		if (!parent || (before && before !== parent)) throw changed();
		try {
			mkdirSync(folder);
		} catch (error) {
			if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
				throw new Error(`덱 폴더가 이미 있습니다. ${folder}`, { cause: error });
			}
			throw error;
		}
		const created = directory(folder);
		const verify = () => {
			checkAnchor(site);
			if (mediaPending(site) || !created || directory(decks) !== parent || directory(folder) !== created) throw changed();
		};
		verify();
		const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW);
		try {
			const checkFile = () => {
				verify();
				const stat = fstatSync(fd, { bigint: true });
				const named = lstatSync(file, { bigint: true });
				if (!stat.isFile() || stat.nlink !== 1n || stat.dev !== named.dev || stat.ino !== named.ino) throw changed();
			};
			checkFile();
			writeFileSync(fd, content);
			checkFile();
		} finally {
			closeSync(fd);
		}
		return file;
	};
}
