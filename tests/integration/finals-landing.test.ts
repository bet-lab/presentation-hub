/** 실험을 합칠 때 라이브의 최종본이 조용히 바뀌지 않는지, 합치기와 외부 변경 검토를 거친 최종본이 어떻게 보이는지 확인한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { deck, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';

vi.setConfig({ testTimeout: 120_000 });

const origin = 'http://127.0.0.1:3679';
const html = '<!doctype html><title>구운 덱</title>';
const [spring, autumn] = ['2026-12-28-1a2b3c4d', '2026-12-29-5e6f7a8b'];
const record = (id: string, name: string) => JSON.stringify({
	v: 1, id, name, made: id.slice(0, 10) + 'T05:12:33.000Z', deck: { id: 'book', title: '책' }, commit: 'a'.repeat(40),
	html: { sha256: createHash('sha256').update(html).digest('hex'), size: Buffer.byteLength(html) }, slides: 1, stops: 1
}, null, '\t') + '\n';
const final = (id: string, name: string) => ({
	['finals/' + id + '/final.json']: record(id, name), ['finals/' + id + '/deck.html']: html, ['finals/' + id + '/deck.json']: format(deck(segment('a')))
});
const at = (id: string, file: string) => 'finals/' + id + '/' + file;
const codes = ({ blocks }: { blocks: { code: string }[] }) => blocks.map(({ code }) => code);
const change = async (root: string, files: Record<string, string | null>) => {
	for (const [file, text] of Object.entries(files)) {
		if (text === null) await rm(join(root, file), { recursive: true });
		else {
			await mkdir(dirname(join(root, file)), { recursive: true });
			await writeFile(join(root, file), text);
		}
	}
};

it('실험이 라이브의 최종본을 지우거나 고치면 비교와 합치기가 같은 까닭으로 막고, 알린 명령으로 되돌리면 합쳐진다', async () => {
	const f = await openChanges(undefined, { ...final(spring, '봄 학회'), ...final(autumn, '가을 학회') });
	const live = await f.tip(f.git);
	const kept = await f.git('ls-tree', '-r', 'HEAD', 'finals');
	const cases: [string, Record<string, string | null>, string[]][] = [
		['모두 지웠다', { finals: null }, [spring, autumn]],
		['이름을 바꿨다', { [at(spring, 'final.json')]: record(spring, '바꾼 이름') }, [spring]],
		['구운 파일을 고쳤다', { [at(autumn, 'deck.html')]: html + ' ' }, [autumn]],
		['그때의 덱을 지웠다', { [at(spring, 'deck.json')]: null }, [spring]],
		['없던 그림을 더했다', { [at(spring, 'cover.webp')]: '그림' }, [spring]]
	];
	await f.edit({ [path]: format(deck(segment('a', '실험에서 고친 글'), segment('b'), segment('c'))) });
	for (const [reason, edits, ids] of cases) {
		await change(f.work, edits);
		await f.edit({});
		const found = await f.changes();
		const command = 'git restore --source=main -- ' + ids.map((id) => 'finals/' + id).join(' ');
		const names = ids.map((id) => id === spring ? '「봄 학회」' : '「가을 학회」').join(', ');
		const message = '라이브의 최종본은 실험에서 고치거나 삭제할 수 없습니다(' + names + '). 작업 사본에서 ' + command + ' 를 실행하고 hub save를 실행한 뒤 다시 합치세요.';
		expect(found.blocks, reason).toEqual([{ code: 'finals', message }]);
		expect(found.outside, reason).not.toEqual([]);
		expect(await f.post('land', found.tag), reason).toEqual({ status: 409, body: { message } });
		expect(await f.land(), reason).toMatchObject({ status: 422, body: { message: '실험을 합친 내용이 검사를 통과하지 못했습니다.\n' + message } });
		await f.trial(...command.split(' ').slice(1));
		await f.edit({});
		expect(codes(await f.changes()), reason).toEqual([]);
	}

	// 원격은 최종본을 보관하기 전의 라이브에 머물러 있다. 거기에 없다고 다른 기기가 지운 것으로 보지 않는다.
	await f.git('update-ref', 'refs/remotes/origin/main', (await f.git('rev-list', '--max-parents=0', 'HEAD')).trim());
	await change(f.work, { finals: null });
	await f.edit({});
	expect(codes(await f.changes())).toEqual(['finals']);
	expect((await f.land()).status).toBe(422);
	// 다른 기기도 같은 최종본을 지웠다. 그 커밋을 실험이 받기 전에는 실험에서 지운 것이고, 받은 뒤에는 그 기기에서 지운 것이다.
	const elsewhere = (await f.trial('commit-tree', 'HEAD^{tree}', '-p', live, '-m', '다른 기기에서 지움')).trim();
	await f.git('update-ref', 'refs/remotes/origin/main', elsewhere);
	expect(codes(await f.changes())).toEqual(['finals']);
	expect((await f.land()).status).toBe(422);
	await f.trial('merge', '-q', '--no-edit', elsewhere);
	expect(codes(await f.changes())).toEqual([]);
	await f.trial('restore', '--source=main', '--', 'finals');
	await f.edit({});
	expect(await f.tip(f.git)).toBe(live);
	expect([f.checked, f.finals.changed]).toEqual([[], 0]);

	expect((await f.land()).status).toBe(200);
	expect(await readFile(join(f.root, path), 'utf8')).toContain('실험에서 고친 글');
	expect(await f.git('ls-tree', '-r', 'HEAD', 'finals')).toBe(kept);
	expect(f.finals.changed).toBe(0);
});

it('라이브에서 지운 최종본을 되살리거나 새로 더한 것을 막지 않고, 최종본만 바뀐 반영은 발표를 다시 열지 않는다', async () => {
	const f = await openChanges(undefined, final(spring, '봄 학회'));
	await rm(join(f.root, 'finals'), { recursive: true });
	await f.commitLive({});
	await f.edit(final(autumn, '가을 학회'));
	const found = await f.changes();
	expect(found).toMatchObject({ blocks: [], decks: [], outside: ['deck.html', 'deck.json', 'final.json'].map((file) => at(autumn, file)) });
	expect((await f.post('land', found.tag)).status).toBe(200);
	expect(existsSync(join(f.root, 'finals', spring))).toBe(false);
	expect(await readFile(join(f.root, at(autumn, 'deck.html')), 'utf8')).toBe(html);
	expect([f.finals.changed, f.landing.published]).toEqual([1, 0]);

	// 덱까지 바꾼 실험은 발표를 다시 열고, 최종본이 바뀌지 않았으면 그 목록은 다시 읽게 하지 않는다.
	await f.edit({ [path]: format(deck(segment('a', '고친 글'), segment('b'), segment('c'))) });
	expect((await f.land()).status).toBe(200);
	expect([f.finals.changed, f.landing.published]).toEqual([1, 1]);
});

it('라이브에서 손으로 고친 최종본은 외부 변경 검토에서 받아들이거나 버리고, 모르는 파일이 섞이면 확인받지 않는다', async () => {
	const f = await openChanges(undefined, final(spring, '봄 학회'));
	const review = async (action?: string, tag = '') => {
		const response = await f.writes.review(new Request(origin + '/api/hub/write-review', action === undefined ? {} : {
			method: 'POST', headers: { origin, 'content-type': 'application/json', 'if-match': tag }, body: JSON.stringify({ action })
		}));
		const text = await response.text();
		return { status: response.status, tag: response.headers.get('etag') ?? '', body: text ? JSON.parse(text) : null };
	};
	const file = join(f.root, at(spring, 'final.json'));
	const list = async () => {
		const response = await f.writes.finals.list(new Request(origin + '/finals.json'));
		return (await response.json()).finals.map(({ name }: { name: string }) => name);
	};
	for (const [action, name] of [['discard', '봄 학회'], ['accept', '손으로 고친 이름']]) {
		await writeFile(file, record(spring, '손으로 고친 이름'));
		await rm(join(f.root, at(spring, 'deck.json')));
		const seen = await review();
		expect(seen.body, action).toMatchObject({
			state: 'changed', changes: [
				{ path: at(spring, 'deck.json'), kind: 'deleted', before: null, after: null }, { path: at(spring, 'final.json'), kind: 'modified', before: null, after: null }
			]
		});
		const settled = await review(action, seen.tag);
		expect(settled.status, JSON.stringify(settled.body)).toBe(204);
		expect(await list()).toEqual([name]);
		expect(existsSync(join(f.root, at(spring, 'deck.json')))).toBe(action === 'discard');
	}
	expect(f.finals.changed).toBe(1);
	await writeFile(join(f.root, 'finals', spring, 'memo.txt'), '모르는 파일');
	expect((await review()).body).toMatchObject({ state: 'blocked', message: expect.stringContaining('검토하지 않는 종류') });
});
