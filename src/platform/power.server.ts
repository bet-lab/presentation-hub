/** 이 기기가 배터리로 도는지. 미뤄도 되는 일을 콘센트에 꽂을 때까지 미루는 데 쓴다. */
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const SUPPLIES = '/sys/class/power_supply';

/** macOS 의 pmset 이 적는 첫 줄로 가린다 */
export const drainsBattery = (text: string): boolean => /^Now drawing from 'Battery Power'/m.test(text);

/** Linux 는 외부 전원(Mains)이 하나라도 켜져 있으면 배터리로 돌지 않는다. 배터리만 있으면 그 상태를 본다 */
async function linuxOnBattery(folder: string): Promise<boolean> {
	const read = async (name: string, field: string) => (await readFile(join(folder, name, field), 'utf8').catch(() => '')).trim();
	const supplies = await Promise.all((await readdir(folder)).map(async (name) => {
		const type = await read(name, 'type');
		return { type, state: await read(name, type === 'Mains' ? 'online' : 'status') };
	}));
	const mains = supplies.filter(({ type }) => type === 'Mains');
	return mains.length ? mains.every(({ state }) => state === '0')
		: supplies.some(({ type, state }) => type === 'Battery' && state === 'Discharging');
}

/** 알 수 없으면 거짓이다. 배터리가 없는 서버에는 전원 정보가 없을 수 있다. */
export async function onBattery(platform = process.platform, folder = SUPPLIES): Promise<boolean> {
	try {
		if (platform === 'darwin') return drainsBattery((await promisify(execFile)('pmset', ['-g', 'batt'], { timeout: 5_000 })).stdout);
		return platform === 'linux' && await linuxOnBattery(folder);
	} catch {
		return false;
	}
}
