import { describe, expect, it } from 'vitest';
import { reloadDecision } from './player-frame.decide.ts';
import { KeepPlayer, PlayerFiles, ReloadPlayer } from './player-frame.model.ts';
import { PlayerFileName } from './player-frame.values.ts';
import { framePlayer, playerDocumentOf, type PlayerDocumentJson } from './player-frame.wire.ts';

const files = (...names: string[]): PlayerFiles => new PlayerFiles(names.map((name) => PlayerFileName.of(name)));

describe('reloadDecision', () => {
	it('플레이어 파일 이름이 같으면 다시 띄우지 않고, 하나라도 다르면 다시 띄운다', () => {
		const shown = files('assets/_player-a1.js', 'assets/_player-b1.css');
		expect(reloadDecision(shown, files('assets/_player-a1.js', 'assets/_player-b1.css'))).toBeInstanceOf(KeepPlayer);
		// js 하나만, css 하나만 달라도 다시 띄운다
		expect(reloadDecision(shown, files('assets/_player-a2.js', 'assets/_player-b1.css'))).toBeInstanceOf(ReloadPlayer);
		expect(reloadDecision(shown, files('assets/_player-a1.js', 'assets/_player-b2.css'))).toBeInstanceOf(ReloadPlayer);
		// 파일이 늘거나 줄어도 다르다
		expect(reloadDecision(shown, files('assets/_player-a1.js'))).toBeInstanceOf(ReloadPlayer);
		expect(reloadDecision(shown, files('assets/_player-a1.js', 'assets/_player-b1.css', 'assets/_player-c1.css'))).toBeInstanceOf(
			ReloadPlayer
		);
		// CSS 를 거는 차례가 바뀌면 문서의 모습이 달라질 수 있다. 차례도 견준다
		const two = files('assets/_player-a1.js', 'assets/x.css', 'assets/y.css');
		expect(reloadDecision(two, files('assets/_player-a1.js', 'assets/y.css', 'assets/x.css'))).toBeInstanceOf(ReloadPlayer);
	});
});

describe('playerDocumentOf', () => {
	it('세대의 플레이어 문서 주소와 파일 이름을 고른다. 세대가 없으면 null', () => {
		const generation = { player: '/g/0000000000000001/player.html', playerFiles: ['assets/_player-a.js'] };
		expect(playerDocumentOf(generation)).toEqual({ src: generation.player, files: generation.playerFiles });
		expect(playerDocumentOf(null)).toBeNull();
	});
});

describe('framePlayer', () => {
	const doc = (generation: string, ...names: string[]): PlayerDocumentJson => ({
		src: `/g/${generation}/player.html`,
		files: names
	});

	it('아직 띄운 문서가 없으면 새 세대의 문서를 띄운다', () => {
		const next = doc('0000000000000001', 'assets/_player-a.js');
		expect(framePlayer(null, next)).toBe(next);
	});

	it('새 세대가 없으면(빌드 전) 띄운 문서를 그대로 둔다', () => {
		const shown = doc('0000000000000001', 'assets/_player-a.js');
		expect(framePlayer(shown, null)).toBe(shown);
		expect(framePlayer(null, null)).toBeNull();
	});

	it('주소는 세대마다 다르다. 파일 이름이 같으면 주소가 달라도 띄운 문서를 그대로 쓴다', () => {
		const shown = doc('0000000000000001', 'assets/_player-a.js', 'assets/_player-a.css');
		expect(framePlayer(shown, doc('0000000000000002', 'assets/_player-a.js', 'assets/_player-a.css'))).toBe(shown);
	});

	it('파일 이름이 다르면 새 세대의 문서로 바꾼다', () => {
		const shown = doc('0000000000000001', 'assets/_player-a.js', 'assets/_player-a.css');
		const next = doc('0000000000000002', 'assets/_player-b.js', 'assets/_player-a.css');
		expect(framePlayer(shown, next)).toBe(next);
	});
});
