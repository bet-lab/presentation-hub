import { describe, expect, it } from 'vitest';
import { Command, EndLoop, EnterFullscreen, ExitFullscreen, GoTo, Next, PauseLoop, Prev, ResetClock, ResumeLoop } from './command.model.ts';
import { channelName, parseHash, parseMessage, presenterHash, serializeMessage, stageHash } from './link.wire.ts';
import {
	Ack,
	Bye,
	CommandMessage,
	Hello,
	InvalidMessage,
	NoRole,
	PresenterRole,
	PresenterState,
	StageGone,
	StageRole,
	StateMessage
} from './message.model.ts';
import {
	CommandSeq,
	Elapsed,
	InvalidId,
	InvalidNumber,
	InvalidToken,
	RestartId,
	Revision,
	SceneTime,
	SessionToken,
	StopIndex,
	WindowId
} from './session.values.ts';

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

const token = (): SessionToken => {
	const t = SessionToken.parse(TOKEN);
	if (t instanceof InvalidToken) throw new Error('토큰이 아니다');
	return t;
};
const stop = (n: number): StopIndex => {
	const s = StopIndex.parse(n);
	if (s instanceof InvalidNumber) throw new Error('자리가 아니다');
	return s;
};
const restart = (raw: string): RestartId => {
	const r = RestartId.parse(raw);
	if (r instanceof InvalidId) throw new Error('재시작 번호가 아니다');
	return r;
};
const win = (raw: string): WindowId => {
	const w = WindowId.parse(raw);
	if (w instanceof InvalidId) throw new Error('창 id 가 아니다');
	return w;
};
const seq = (n: number): CommandSeq => {
	const s = CommandSeq.parse(n);
	if (s instanceof InvalidNumber) throw new Error('일련번호가 아니다');
	return s;
};
const rev = (n: number): Revision => {
	const r = Revision.parse(n);
	if (r instanceof InvalidNumber) throw new Error('판이 아니다');
	return r;
};
const time = (n: number): SceneTime => {
	const t = SceneTime.parse(n);
	if (t instanceof InvalidNumber) throw new Error('시각이 아니다');
	return t;
};
const elapsed = (n: number): Elapsed => {
	const e = Elapsed.parse(n);
	if (e instanceof InvalidNumber) throw new Error('경과가 아니다');
	return e;
};

describe('주소 해시', () => {
	it('parseHash("#s=<32자>&at=3") 은 StageRole(at 3) 이다', () => {
		const role = parseHash(`#s=${TOKEN}&at=3`);
		expect(role).toBeInstanceOf(StageRole);
		if (!(role instanceof StageRole)) return;
		expect(role.token.value).toBe(TOKEN);
		expect(role.at.value).toBe(3);
	});

	it('parseHash("#presenter&s=<32자>") 는 PresenterRole 이다', () => {
		const role = parseHash(`#presenter&s=${TOKEN}`);
		expect(role).toBeInstanceOf(PresenterRole);
		if (!(role instanceof PresenterRole)) return;
		expect(role.token.value).toBe(TOKEN);
	});

	it('토큰이 32자 16진수가 아니면 NoRole 이다', () => {
		for (const hash of [
			'#s=abc&at=1',
			`#s=${'g'.repeat(32)}&at=1`,
			`#s=${TOKEN}0&at=1`,
			'#presenter&s=abc',
			'#presenter',
			''
		]) {
			expect(parseHash(hash), hash).toBeInstanceOf(NoRole);
		}
	});

	it('#s=<맞는 토큰> 에 at 이 없거나 틀리면 토큰을 지키고 at 0 이다', () => {
		for (const at of ['', '&at=', '&at=-1', '&at=1.5', '&at=x', '&at=99999999999999999999']) {
			const role = parseHash(`#s=${TOKEN}${at}`);
			expect(role, at).toBeInstanceOf(StageRole);
			expect(role).toEqual(new StageRole(token(), stop(0)));
		}
	});

	it('stageHash·presenterHash 는 parseHash 로 되읽힌다', () => {
		expect(stageHash(token(), stop(7))).toBe(`#s=${TOKEN}&at=7`);
		expect(presenterHash(token())).toBe(`#presenter&s=${TOKEN}`);
		expect(parseHash(stageHash(token(), stop(7)))).toBeInstanceOf(StageRole);
		expect(parseHash(presenterHash(token()))).toBeInstanceOf(PresenterRole);
	});
});

describe('메시지', () => {
	const state = new PresenterState(restart('r1'), rev(4), stop(2), stop(9), time(12.5), elapsed(3000));
	const command = (action: Command['action']): Command =>
		new Command(win('w1'), seq(5), restart('r1'), action);

	const messages = [
		new Ack(),
		new Hello(win('w1')),
		new Bye(win('w1')),
		new StageGone(restart('r1')),
		new StateMessage(state),
		new CommandMessage(command(new Next())),
		new CommandMessage(command(new Prev())),
		new CommandMessage(command(new GoTo(stop(6)))),
		new CommandMessage(command(new PauseLoop())),
		new CommandMessage(command(new ResumeLoop())),
		new CommandMessage(command(new EndLoop())),
		new CommandMessage(command(new EnterFullscreen())),
		new CommandMessage(command(new ExitFullscreen())),
		new CommandMessage(command(new ResetClock()))
	];

	it.each(messages.map((m, i) => [i, m] as const))('serialize 한 메시지를 parse 하면 같은 클래스와 값이다 (%i)', (_i, m) => {
		const wire = serializeMessage(m);
		const back = parseMessage(JSON.parse(JSON.stringify(wire)));
		expect(back).toBeInstanceOf(m.constructor);
		expect(back).toEqual(m);
	});

	it('상태는 { restart, rev, at, total, time, elapsedMs } 꼴이다', () => {
		expect(serializeMessage(new StateMessage(state))).toEqual({
			t: 'state',
			state: { restart: 'r1', rev: 4, at: 2, total: 9, time: 12.5, elapsedMs: 3000 }
		});
	});

	it('시간이 없는 옛 반복 상태도 읽고, 잘못된 시간과 반복이 끝난 뒤의 일시정지는 버린다', () => {
		const base = { restart: 'r1', rev: 4, at: 2, total: 3, time: 0, elapsedMs: 0 };
		for (const loop of [{ looping: true }, { looping: true, loopSeconds: 2.5, loopPaused: true }]) {
			const wire = { t: 'state', state: { ...base, ...loop } };
			const parsed = parseMessage(wire);
			if (!(parsed instanceof StateMessage)) throw new Error('발표 상태가 아니다');
			expect(serializeMessage(parsed)).toEqual(wire);
		}
		for (const loop of [{ loopPaused: true }, { loopSeconds: 1 }, { looping: true, loopSeconds: 0 }, { looping: true, loopSeconds: Infinity }]) {
			expect(parseMessage({ t: 'state', state: { ...base, ...loop } })).toBeInstanceOf(InvalidMessage);
		}
	});

	it('전체화면 상태가 없는 옛 창과 켜고 끌 수 있는 창을 구분한다', () => {
		const base = { restart: 'r1', rev: 4, at: 2, total: 3, time: 12.5, elapsedMs: 3000 };
		for (const value of [base, { ...base, fullscreen: 'on' }, { ...base, fullscreen: 'off' }]) {
			const wire = { t: 'state', state: value };
			const parsed = parseMessage(wire);
			if (!(parsed instanceof StateMessage)) throw new Error('발표 상태가 아니다');
			expect(serializeMessage(parsed)).toEqual(wire);
		}
		expect(parseMessage({ t: 'state', state: { ...base, fullscreen: true } })).toBeInstanceOf(InvalidMessage);
	});

	it('원본 정지 자리는 발표용 장수보다 커도 되며, 옛 발표 화면은 보내지 않는다', () => {
		const base = { restart: 'r1', rev: 4, at: 2, total: 3, time: 12.5, elapsedMs: 3000 };
		for (const value of [base, { ...base, sourceAt: 6 }]) {
			const wire = { t: 'state', state: value };
			const parsed = parseMessage(wire);
			if (!(parsed instanceof StateMessage)) throw new Error('발표 상태가 아니다');
			expect(serializeMessage(parsed)).toEqual(wire);
		}
		for (const sourceAt of [-1, 0.5, null]) {
			expect(parseMessage({ t: 'state', state: { ...base, sourceAt } })).toBeInstanceOf(InvalidMessage);
		}
	});

	it.each(['input', 'screen'])('상태의 %s 판은 전달할 때마다 보존하고 잘못된 판은 거절한다', (key) => {
		const base = { restart: 'r1', rev: 4, at: 2, total: 9, time: 12.5, elapsedMs: 3000 };
		for (let i = 0; i < 64; i++) {
			const value = 'a'.repeat(i) + '0' + 'f'.repeat(63 - i);
			const wire = { t: 'state', state: { ...base, [key]: value } };
			const message = parseMessage(wire);
			if (!(message instanceof StateMessage)) throw new Error('발표 상태가 아니다');
			expect(serializeMessage(message)).toEqual(wire);
		}
		for (const value of [null, 1, '', 'g'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
			expect(parseMessage({ t: 'state', state: { ...base, [key]: value } })).toBeInstanceOf(InvalidMessage);
		}
	});

	it('살아 있다는 알림과 떠난다는 알림은 { t, win } 꼴이다', () => {
		expect(serializeMessage(new Hello(win('w1')))).toEqual({ t: 'hello', win: 'w1' });
		expect(serializeMessage(new Bye(win('w1')))).toEqual({ t: 'bye', win: 'w1' });
		expect(serializeMessage(new StageGone(restart('r1')))).toEqual({ t: 'gone', restart: 'r1' });
	});

	it('허브의 채널 이름에 세션 토큰이 들어가 토큰마다 다르다', () => {
		const a = SessionToken.parse('a1b2c3d4e5f60718293a4b5c6d7e8f90');
		const b = SessionToken.parse('00000000000000000000000000000001');
		if (a instanceof InvalidToken || b instanceof InvalidToken) throw new Error('토큰이 아니다');
		expect(channelName(a)).toContain(a.value);
		expect(channelName(a)).not.toBe(channelName(b));
	});

	it('t 가 없거나 cmd.kind 가 모르는 값이면 InvalidMessage 다', () => {
		const cmd = { win: 'w1', seq: 1, restart: 'r1' };
		for (const data of [
			null,
			'ack',
			{},
			{ t: 'nope' },
			{ t: 'hello' },
			{ t: 'hello', win: '' },
			{ t: 'bye', win: 7 },
			{ t: 'gone' },
			{ t: 'gone', restart: '' },
			{ t: 'cmd', cmd: { ...cmd, kind: 'jump' } },
			{ t: 'cmd', cmd: { ...cmd } },
			{ t: 'cmd', cmd: { ...cmd, kind: 'goto' } },
			{ t: 'cmd', cmd: { ...cmd, kind: 'goto', at: -1 } },
			{ t: 'cmd', cmd: { ...cmd, seq: 1.5, kind: 'next' } },
			{ t: 'cmd', cmd: { ...cmd, win: '', kind: 'next' } },
			{ t: 'state', state: { restart: 'r1', rev: 1, at: 0, total: 3, time: 0 } },
			{ t: 'state', state: { restart: 'r1', rev: 1, at: 0, total: 3, time: 0, elapsedMs: -5 } }
		]) {
			expect(parseMessage(data), JSON.stringify(data)).toBeInstanceOf(InvalidMessage);
		}
	});
});

describe('청중이 보고 있는 구간과 전환', () => {
	const state = { restart: 'r1', rev: 1, at: 2, total: 5, time: 3, elapsedMs: 1000 };
	it('진행도와 전환을 시작한 자리가 상태와 함께 오간다', () => {
		for (const spot of [{ id: 'a', progress: 0.6 }, { id: 'b', progress: 0, from: 1 }]) {
			const message = { t: 'state', state: { ...state, spot } };
			const read = parseMessage(message);
			if (!(read instanceof StateMessage)) throw new Error('상태를 읽지 못했다');
			expect(serializeMessage(read)).toEqual(message);
		}
	});
	it('진행도와 출발 자리가 벗어나거나 구간 id가 비면 상태를 버린다', () => {
		for (const change of [{ id: '' }, { progress: -1 }, { progress: 1.2 }, { from: -1 }, { from: 0 }, { from: 2 }]) {
			const spot = { id: 'a', progress: 0.5, ...change };
			expect(parseMessage({ t: 'state', state: { ...state, spot } })).toBeInstanceOf(InvalidMessage);
		}
	});
});
