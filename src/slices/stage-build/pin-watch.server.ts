/**
 * 덱과 라이브러리가 부르는 커밋에 묶은 장면을 마지막 세대가 모두 가졌는지 지켜본다. 덱만 바꾼 저장은 세대를 다시 짓지 않지만,
 * 묶은 장면이 새로 필요하면 지어야 그릴 수 있다. 가진 것으로 넉넉하면(버전을 바꾸거나 지운 저장) 짓지 않는다.
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { watchDeckInputs, watchLibraryInputs } from './bake-watch.server.ts';
import type { ManifestJson } from './generation.values.ts';
import { coversPins, folderFiles, neededPins, readPins } from './pinned-scenes.server.ts';
import type { TreeWatch, WatchMode } from './tree-watch.server.ts';

/** 저장 도중의 잘라 쓰기와 폴더 교체에서 연달아 온 알림을 모은다 */
const SETTLE_MS = 150;

export function createPinWatch(o: {
	hubRoot: string;
	contentRoot: string;
	/** 마지막으로 성공한 세대 */
	manifest(): ManifestJson | undefined;
	/** 지금 확인해도 되는지. 감시를 보류한 동안에는 아니다. 다시 이을 때 changed 를 부른다 */
	ready(): boolean;
	/** 기다리는 빌드와 도는 빌드가 끝날 때까지 */
	idle(): Promise<void>;
	/** 세대에 없는 묶은 장면이 필요하다 */
	missing(): void;
}) {
	let checking: Promise<void> | undefined;
	let again = false;
	/** 마지막으로 견준 세대와, 필요한 것을 모두 가졌는지 */
	let last: { manifest: ManifestJson; covered: boolean } | undefined;
	/** 이미 청한 빌드. 그 빌드로도 갖지 못한 것을 되풀이해 청하지 않는다 */
	let asked: string | undefined;

	const inHub = async (scene: string): Promise<boolean> =>
		(await stat(join(o.hubRoot, 'src/scenes', scene, 'scene.ts')).catch(() => null))?.isFile() === true;

	const check = async (): Promise<void> => {
		// 도는 빌드가 이미 읽은 덱일 수 있다. 끝난 세대와 견준다
		await o.idle();
		const manifest = o.manifest();
		if (!o.ready() || !manifest) return;
		const needed = await neededPins(await readPins(o.contentRoot), folderFiles(o.contentRoot), inHub);
		// 그사이 새 세대가 나왔으면 그때 다시 부른다
		if (!o.ready() || manifest !== o.manifest()) return;
		const lacking = needed.filter((pin) => !coversPins(manifest, [pin])).map(({ name }) => name);
		last = { manifest, covered: lacking.length === 0 };
		const wanted = [manifest.id, ...lacking].join('\n');
		if (last.covered || asked === wanted) return;
		asked = wanted;
		o.missing();
	};

	/** 덱이나 라이브러리, 세대가 바뀌었다. 확인하는 사이에 또 바뀌면 끝난 뒤 한 번 더 본다 */
	const changed = (): void => {
		if (checking) {
			again = true;
			return;
		}
		checking = check()
			.catch((error: unknown) => console.error('덱이 쓰는 묶은 장면을 확인하지 못했습니다.', error))
			.finally(() => {
				checking = undefined;
				if (!again) return;
				again = false;
				if (o.ready()) changed();
			});
	};

	return {
		changed,
		/** 감시와 함께 걸고 함께 뗀다. 덱의 변화는 부른 쪽에도 알린다 */
		watch(watchMode: WatchMode, onDeck?: () => void): TreeWatch {
			const follow = (start: typeof watchDeckInputs, act: () => void): TreeWatch => {
				let timer: ReturnType<typeof setTimeout> | undefined;
				const watcher = start({
					contentRoot: o.contentRoot, watchMode,
					onChange: () => {
						clearTimeout(timer);
						timer = setTimeout(act, SETTLE_MS);
						timer.unref();
					}
				});
				return { close() { clearTimeout(timer); watcher.close(); } };
			};
			const decks = follow(watchDeckInputs, () => { onDeck?.(); changed(); });
			const library = follow(watchLibraryInputs, changed);
			return { close() { decks.close(); library.close(); } };
		},
		/** 마지막 세대에 없는 묶은 장면이 필요한 줄 알고 있으면 거짓이다. 아직 확인하지 않은 것은 말하지 않는다 */
		covered: (): boolean => last === undefined || last.covered || last.manifest !== o.manifest(),
		/** 도는 확인이 끝날 때까지. 닫을 때 기다린다 */
		idle: async (): Promise<void> => { await checking; }
	};
}
