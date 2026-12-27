/** 배터리로 도는 기기를 가리는 규칙. 알 수 없는 기기는 배터리로 보지 않는다. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { drainsBattery, onBattery } from './power.server.ts';

it('macOS 의 답에서 배터리로 도는 때만 가린다', () => {
	expect(drainsBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t80%; discharging; 3:10 remaining present: true\n")).toBe(true);
	expect(drainsBattery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t80%; AC attached; not charging present: true\n")).toBe(false);
	expect(drainsBattery('')).toBe(false);
});

it.each([
	['외부 전원이 켜져 있다', { AC: { type: 'Mains', online: '1' }, BAT0: { type: 'Battery', status: 'Discharging' } }, false],
	['외부 전원이 모두 꺼졌다', { AC: { type: 'Mains', online: '0' }, BAT0: { type: 'Battery', status: 'Discharging' } }, true],
	['외부 전원의 표시 없이 배터리가 준다', { BAT0: { type: 'Battery', status: 'Discharging' } }, true],
	['외부 전원의 표시 없이 배터리가 찼다', { BAT0: { type: 'Battery', status: 'Full' } }, false],
	['전원 정보가 없는 서버다', {}, false]
])('Linux: %s', async (_, supplies, expected) => {
	const folder = await mkdtemp(join(tmpdir(), 'ph-power-'));
	onTestFinished(() => rm(folder, { recursive: true }));
	for (const [name, fields] of Object.entries(supplies)) {
		await mkdir(join(folder, name));
		for (const [field, value] of Object.entries(fields)) await writeFile(join(folder, name, field), value + '\n');
	}
	expect(await onBattery('linux', folder)).toBe(expected);
});

it('읽을 수 없거나 모르는 기기는 배터리로 보지 않는다', async () => {
	expect(await onBattery('linux', join(tmpdir(), 'ph-no-such-folder'))).toBe(false);
	expect(await onBattery('win32')).toBe(false);
});
