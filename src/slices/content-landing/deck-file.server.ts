/** 명령이 작업 사본의 덱을 바꾼다. 서버의 자동 저장이 언제든 끼어드므로 다 쓴 파일과 폴더만 한 번에 드러낸다. */
import { randomUUID } from 'node:crypto';
import {
	closeSync, fchmodSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { catchupActive } from './catchup-state.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { mediaPending, unfinished } from './experiment-media-files.server.ts';
import { experimentRegistration } from './experiment-owner.server.ts';
import type { MediaFile } from './ports.ts';
import { publishFile, regularFile } from './worktree.server.ts';

export const changed = () => new Error('작업 사본이나 덱 폴더가 달라졌습니다. 경로와 커밋을 확인하세요.');
export const resolving = '따라잡기 중입니다. 충돌을 모두 확정하고 저장하거나 hub catchup --abort로 중단하세요.';
export const notOwner = '파일 편집 권한이 없습니다. hub try로 실험을 먼저 이어받으세요.';

/** fact는 일어난 일이고 todo는 아직 아무것도 쓰지 않았을 때 할 일이다. 덱 하나를 이미 쓴 명령은 fact만 알린다. */
const unwritten = (fact: string, todo: string, options?: ErrorOptions) => Object.assign(new Error(fact + ' ' + todo, options), { fact });
export const edited = (id: string) => unwritten(`그사이 decks/${id}/deck.json이 바뀌어 고치지 않았습니다.`, '같은 명령을 다시 실행하세요.');

/** 명령이 고칠 작업 사본과, 허브에 묻기 전에 읽은 소유 등록의 원문이다. */
export type DeckSite = Checkout & { registration: string };

/** 등록이 없거나 읽을 수 없으면 null이다. */
export function registrationOf(site: Checkout): string | null {
	try {
		return experimentRegistration(site);
	} catch {
		return null;
	}
}

export function directory(path: string): string | null {
	const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	if (!stat) return null;
	if (!stat.isDirectory() || realpathSync.native(path) !== path ||
		lstatSync(join(path, '.git'), { throwIfNoEntry: false })) throw changed();
	return stat.dev + ':' + stat.ino;
}

/** 서버에 물은 뒤의 인수와, 그 뒤에 시작한 따라잡기와 매체 추가도 본다. */
function steady(site: DeckSite) {
	checkAnchor(site);
	if (registrationOf(site) !== site.registration) throw new Error(notOwner);
	if (catchupActive(site)) throw new Error(resolving);
	if (mediaPending(site)) throw new Error(unfinished(site));
}

/** 임시 파일을 Git에 보이지 않는 관리 폴더에 두려면 이름만 바꿔 옮길 수 있어야 한다. */
function sameDevice(site: Checkout, dir: string) {
	if (lstatSync(site.gitDir).dev !== lstatSync(dir).dev) {
		throw new Error('작업 사본과 Git 관리 폴더가 서로 다른 장치에 있어 파일을 안전하게 바꿀 수 없습니다.');
	}
}

/** 저장하지 않은 편집도 그대로 읽는다. 덱이 없으면 null이다. */
export function readDeckFile(site: Checkout, id: string): Buffer | null {
	const folder = join(site.root, 'decks', id);
	if (!directory(join(site.root, 'decks')) || !directory(folder)) return null;
	try {
		const file = regularFile(join(folder, 'deck.json'));
		return file && Buffer.from(file.bytes);
	} catch (cause) {
		throw unwritten(`decks/${id}/deck.json이 링크이거나 읽을 수 없는 파일입니다.`, '일반 파일로 바꾼 뒤 다시 실행하세요.', { cause });
	}
}

/** 읽은 바이트가 그대로일 때만 바꾼다. 관리 폴더의 임시 파일에 쓰고 이름을 바꾼다. */
export function replaceDeckFile(site: DeckSite, id: string, before: Uint8Array, after: Uint8Array): void {
	const folder = join(site.root, 'decks', id);
	const file = join(folder, 'deck.json');
	const same = () => {
		steady(site);
		return readDeckFile(site, id)?.equals(before) ?? false;
	};
	if (!same()) throw edited(id);
	sameDevice(site, folder);
	if (!publishFile(site, file, after, lstatSync(file).mode & 0o777, same)) throw edited(id);
}

/** 지운 덱의 폴더를 되살린다. 비어 있거나 무시한 파일만 든 폴더도 덮지 않는다. */
export function placeDeckFolder(site: DeckSite, id: string, files: readonly MediaFile[]): void {
	placeFolder(site, 'decks', id, files, `decks/${id} 폴더가 이미 있어 되살리지 않았습니다. 폴더를 옮긴 뒤 다시 실행하세요.`);
}

/** 새 장면의 폴더를 놓는다. */
export function placeSceneFolder(site: DeckSite, id: string, files: readonly MediaFile[]): void {
	placeFolder(site, 'scenes', id, files, `scenes/${id}가 이미 있습니다. 다른 이름을 고르세요.`);
}

function placeFolder(site: DeckSite, top: 'decks' | 'scenes', id: string, files: readonly MediaFile[], taken: string): void {
	const parent = join(site.root, top);
	const folder = join(parent, id);
	const free = () => {
		steady(site);
		directory(parent);
		if (lstatSync(folder, { throwIfNoEntry: false })) throw new Error(taken);
	};
	free();
	sameDevice(site, site.root);
	const staging = join(site.gitDir, 'hub-pending-' + randomUUID());
	mkdirSync(staging);
	try {
		for (const { path, bytes, mode } of files) {
			const file = join(staging, path.slice(`${top}/${id}/`.length));
			mkdirSync(dirname(file), { recursive: true });
			const fd = openSync(file, 'wx', 0o600);
			try {
				writeFileSync(fd, bytes, { flush: true });
				fchmodSync(fd, mode === '100755' ? 0o755 : 0o644);
			} finally {
				closeSync(fd);
			}
		}
		free();
		mkdirSync(parent, { recursive: true });
		renameSync(staging, folder);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
}
