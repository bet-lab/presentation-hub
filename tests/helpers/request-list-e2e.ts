/** 요청 목록을 위한 공개 예제의 내용 파일과 격리한 명령 실행 환경. */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { HUB } from './build.ts';
import type { ContentRepo } from './content-repo.ts';
import { test } from './library-e2e.ts';

// 덱 두 개와 참고 하나에 같은 번호를 남겨 URL에서 소속을 잃으면 구별할 수 없게 한다.
export const same = 'edc47f50-3188-4ad8-8020-1268eb153301';
export const asset = 'edc47f50-3188-4ad8-8020-1268eb153302';
export const theme = 'edc47f50-3188-4ad8-8020-1268eb153303';
export const set = 'edc47f50-3188-4ad8-8020-1268eb153304';
export const lost = 'edc47f50-3188-4ad8-8020-1268eb153305';
export const broken = '{"text": "닫히지 않은 요청"';
export const answer = '표지의 연도를 바로잡았습니다.\n두 번째 줄은 그대로 뒀습니다.';
export const area = { x: 157.25, y: 124, w: 345, h: 140.5 };

/** 실제 목록 판독기가 파일을 검사하도록 입력만 Git에 넣는다. 잘못된 파일은 쓰기 시험과 분리한다. */
export async function seedRequests(repo: ContentRepo, diagnostics = false) {
	const at = '2026-12-22T08:00:00Z';
	for (const dir of ['decks/demo', 'decks/pages', 'library']) {
		await mkdir(join(repo.root, dir, 'requests'), { recursive: true });
	}
	const rows = [
		{ scope: 'decks/demo', id: same, target: { segment: 'board-rules', beat: 0.4, region: area }, text: '격자 가운데를 짚어 주세요.', status: 'open' },
		{ scope: 'decks/pages', id: same, target: { segment: 'cover' }, text: '표지의 연도를 확인해 주세요.', status: 'done', reply: answer },
		{ scope: 'library', id: same, target: { item: 'deck-cellular-automata', piece: 'page-1' }, text: '첫 쪽의 간격을 맞춰 주세요.', status: 'doing' },
		{ scope: 'library', id: asset, target: { item: 'asset-rule-90' }, text: '반복 단위를 표시해 주세요.', status: 'open' },
		{ scope: 'library', id: theme, target: { theme: 'night-field' }, text: '밤 배경의 대비를 높여 주세요.', status: 'doing' },
		{ scope: 'library', id: set, target: { set: 'reading-patterns' }, text: '읽는 순서를 정리해 주세요.', status: 'open' }
	];
	if (diagnostics) {
		const old = { id: lost, at, target: { segment: 'board-rules', beat: 0.64 }, text: '이전 멈춤점', status: 'open' };
		await writeFile(join(repo.root, 'decks/demo/requests', lost + '.json'), JSON.stringify(old, null, 4) + '\n');
		await writeFile(join(repo.root, 'library/requests/broken.json'), broken);
	}
	for (const { scope, ...row } of rows) {
		await writeFile(join(repo.root, scope, 'requests', row.id + '.json'), JSON.stringify({ ...row, at }, null, 2) + '\n');
	}
	await repo.git('add', 'decks', 'library');
	await repo.git('commit', '-qm', '두 덱과 참고의 요청');
}

/** 라이브와 관리 실험은 같은 서버를 쓰지만 명령의 현재 폴더와 저장 결과는 달라야 한다. */
export async function requestCommand(repo: ContentRepo, url: string, cwd: string, ...args: string[]) {
	const home = dirname(repo.root);
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
	const { stdout, stderr } = await promisify(execFile)(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args], {
		cwd, env: { ...env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' }
	});
	await test.info().attach('hub-' + args[0], { body: stdout + stderr, contentType: 'text/plain' });
}
