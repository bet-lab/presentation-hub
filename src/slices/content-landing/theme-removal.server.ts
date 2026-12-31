/** 화면이 본 테마 폴더 전체의 판과 쓰는 곳을 저장 차례 안에서 확인한다. */
import { gitText } from '../../platform/git.server.ts';
import { bindCheckout, type Checkout } from './checkout.server.ts';
import { readCatalogTree, readFinalDecks, readRemovalRequests, readThemeFiles } from './committed-files.server.ts';
import { available } from './deleted-decks.server.ts';
import { beforeRemoval, filesBefore, folderTags, removalMessage, removeFolders } from './folder-removal.server.ts';
import { lastChange } from './objects.server.ts';
import type { LibraryFile, LibraryPorts, RequestPorts } from './ports.ts';
import { removalNumber, unreadMessage, usedMessage } from './removal-input.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import { deckTheme, finalNames, restoreThemeFirst, themeFields } from './theme-check.server.ts';
import { deckFiles } from './theme-service.server.ts';
import { ObjectName } from './write.values.ts';
import { checkOrigin, conditionalJson, refused, responseHeaders, stale, writeTag } from './write-request.server.ts';
import { singleStringField } from './write-request.wire.ts';

/** 버전마다의 모습에는 테마가 없다. 보관한 버전도 그 덱의 테마로 그린다. */
function uses(id: string, files: readonly LibraryFile[], prefix = '', names?: ReadonlyMap<string, string>) {
	const users = new Set<string>();
	for (const file of files) {
		const value = themeFields(file);
		if (!value) continue;
		const [root, key] = file.path.split('/');
		const title = root === 'finals' ? names?.get(key) ?? key : 'title' in value && typeof value.title === 'string' ? value.title : key;
		if (root === 'themes' && 'derivedFrom' in value && value.derivedFrom === id) {
			users.add(prefix + '테마 ' + ('name' in value && typeof value.name === 'string' ? value.name : key) + ' (' + key + ')');
		} else if ('theme' in value && value.theme === id) {
			users.add(prefix + (root === 'finals' ? '최종본 ' : '덱 ') + title + (title === key ? '' : ' (' + key + ')'));
		}
	}
	return users;
}

export function createThemeRemoval(access: ResourceAccess, ports: LibraryPorts, requests?: RequestPorts) {
	function notify(name?: string) {
		if (name === undefined) ports.changed();
		else ports.workspaceChanged(name);
	}

	/** 열린 실험은 커밋한 판과 고치는 중인 파일을 모두 본다. 아직 받지 않은 실험은 합친 후보의 검사가 맡는다. */
	async function experiments(site: Checkout, id: string) {
		const users = new Set<string>();
		for (const entry of await access.workspaces()) {
			const prefix = '실험 ' + entry.name + ' · ';
			try {
				const head = await gitText(entry.path, ['rev-parse', '--verify', 'HEAD']);
				const saved = await readThemeFiles(site, head);
				const folder = await ports.themes.folder(entry.path);
				if (!folder.ok) return refused(409, prefix + unreadMessage(folder.issues[0]?.file ?? 'themes'));
				const decks = [...saved.decks, ...await deckFiles(entry.path, true)];
				const broken = decks.find((file) => !deckTheme(file));
				if (broken) return refused(409, prefix + unreadMessage(broken.path));
				const files = [...saved.themes, ...decks, ...folder.value.filter(({ path }) => path.endsWith('/theme.json'))];
				for (const user of uses(id, files, prefix)) users.add(user);
			} catch {
				return refused(409, '실험 「' + entry.name + '」을 읽을 수 없어 테마를 삭제하지 않았습니다.');
			}
		}
		return [...users];
	}

	async function remove(request: Request, id: string, name?: string) {
		const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
		if (tag instanceof Response) return tag;
		const number = removalNumber(request);
		if (number instanceof Response) return number;
		return access.write(name, ['library'], async (target) => {
			const { writer, head } = target;
			const site = await bindCheckout(writer);
			const catalog = await readCatalogTree(site, head, true);
			const current = folderTags(catalog.tree, 'themes').get(id);
			if (!current) return refused(404, '이미 삭제했거나 없는 테마입니다.');
			if (current !== tag) return stale();
			const folder = 'themes/' + id;
			const view = ports.themes.read([...catalog.library, ...catalog.themes]);
			const theme = view.themes.find(({ meta }) => meta.id === id);
			if (!theme || view.issues.length) return refused(409, unreadMessage(view.issues[0]?.file ?? folder));
			const files = [...catalog.decks, ...await readFinalDecks(site, head)];
			const broken = files.find((file) => !deckTheme(file));
			if (broken) return refused(409, unreadMessage(broken.path));
			const users = [...uses(id, files, '', await finalNames(site, head))];
			const asked = requests?.unfinished(await readRemovalRequests(site, head));
			if (asked && !asked.ok) return refused(409, unreadMessage(asked.path));
			for (const { target, text } of asked?.requests ?? []) {
				if (target.theme !== id) continue;
				const line = [...text.trim().split(/\r?\n/)[0]];
				users.push('끝나지 않은 요청 「' + line.slice(0, 24).join('') + (line.length > 24 ? '…' : '') + '」');
			}
			for (const { meta } of view.themes) {
				if (meta.derivedFrom === id) users.push('테마 ' + meta.name + ' (' + meta.id + ')');
			}
			const presents = name === undefined ? ports.presents : undefined;
			const shown = async () => [...uses(id, await presents?.decks() ?? [], '저장 전에 연 발표 · ')];
			if (name === undefined) {
				const other = await experiments(site, id);
				if (other instanceof Response) return other;
				users.push(...other, ...await shown());
			}
			const before = [...catalog.library, ...catalog.themes];
			const after = before.filter(({ path }) => !path.startsWith(folder + '/'));
			for (const issue of ports.themes.introduced(before, after)) {
				if (!issue.file.startsWith('themes/')) users.push(issue.file);
			}
			const blocked = (places: string[]) => refused(409, usedMessage([[theme.meta.name, places.join(', ')]]));
			if (users.length) return blocked(users);
			// 발표는 쓰기 큐 밖에서 열린다. 검사 중 새로 연 사본까지 세고 브랜치를 옮길 때까지 기다리게 한다.
			let late: string[] = [];
			const removed = await removeFolders(target, [folder], removalMessage('테마 삭제 ' + id, number), async (commit) => {
				if (!await access.validate(commit)) return false;
				await presents?.pause();
				late = await shown();
				return !late.length;
			}).finally(() => presents?.resume());
			if (late.length) return blocked(late);
			if ('unknown' in removed) return refused(409, '테마 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다. ' + removed.unknown);
			const failed = saveProblem(access, head, removed.report, name, '내용 검사를 통과하지 못해 테마를 삭제하지 않았습니다.');
			if (failed) return failed;
			notify(name);
			return Response.json({ commit: removed.report.head }, { headers: responseHeaders() });
		});
	}

	async function restore(request: Request, id: string, name?: string) {
		const input = await conditionalJson(request, 1024, access.localOrigin, true);
		if (input instanceof Response) return input;
		const removal = singleStringField(input.text, 'undelete');
		const invalid = () => refused(400, '이 테마를 삭제한 커밋이 아닙니다.');
		if (!removal) return invalid();
		return access.write(name, ['library'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const folder = 'themes/' + id;
			const parent = await beforeRemoval(site, head, removal, { folder, main: 'theme.css' });
			const current = ObjectName.parse(head, site.format);
			const deleted = ObjectName.parse(removal, site.format);
			if (!parent || !current || !deleted) return invalid();
			const free = () => available(writer.root, id, 'themes');
			const taken = () => refused(412, '같은 이름의 테마가 생겨 되돌리지 않았습니다.');
			if (!free() || await lastChange(site, current, [folder], deleted)) return taken();
			const changes = await filesBefore(site, parent, [folder]);
			const file = changes.find(({ path }) => path === folder + '/theme.json');
			const meta = file && themeFields(file);
			if (meta && 'derivedFrom' in meta && typeof meta.derivedFrom === 'string') {
				const blocked = await restoreThemeFirst(site, head, meta.derivedFrom);
				if (blocked) return refused(409, blocked);
			}
			const report = await tx.save({
				expected: head, changes, message: '테마 삭제 되돌리기 ' + id,
				validate: async (commit) => await access.validate(commit) && free()
			});
			if (report.problem === 'invalid' && !free()) return taken();
			const failed = saveProblem(access, head, report, name, '내용 검사를 통과하지 못해 테마를 되돌리지 않았습니다.');
			if (failed) return failed;
			notify(name);
			return new Response(null, { status: 201, headers: responseHeaders() });
		});
	}
	return { remove, restore };
}
