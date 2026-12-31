/** 위치 기록은 다른 작업 사본에서 중단된 작업을 이 사본이 이어 쓰지 못하게 한다. */
import { closeSync, constants, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { startupVolume, volume, VolumeUnavailable } from '../../platform/volume.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { publishFile, regularFile } from './worktree.server.ts';

type Site = Pick<Checkout, 'root' | 'gitDir' | 'commonDir' | 'ref'>;
const anchor = (site: Site) => join(site.gitDir, 'hub-location.json');
const text = (path: string) => regularFile(path)?.bytes.toString();
const folders = (site: Site) => [site.root, site.gitDir, site.commonDir];
const stat = (path: string) => lstatSync(path, { bigint: true });
const verified = new Map<string, string>();

/** 옛 진단 전체를 확인한 뒤에만 적는다. 인덱스가 새로 쓰여도 다음 확인에 쓸 수 있다. */
export function verifiedHookDevice(common: string, device: string) {
	verified.set(common, device);
}

export const locationRecord = (site: Site) => text(anchor(site));

/** 세 경로 모두 같은 시동 볼륨이고, 옛 기록도 한 장치여야 한다. inode가 하나라도 다르면 번호만 바꿔서 일치하지 않는다. */
export function previousDevice(identity: string, stored: unknown): string | null {
	if (typeof stored !== 'string') return null;
	const dev = /^([1-9]\d{0,9}):/.exec(stored)?.[1];
	if (!dev || Number(dev) > 0xffffffff) return null;
	const current = identity.split(':', 1)[0];
	if (!startupVolume(BigInt(current)) || identity.split('/').some((id) => !id.startsWith(current + ':'))) return null;
	return identity.split('/').map((part) => dev + part.slice(current.length)).join('/') === stored ? dev : null;
}

/** 허브가 직접 만든 시동 볼륨의 파일만 기록과 같은 장치 번호로 환산한다. */
export function restoredStamp(id: string, old: string | null): string {
	if (!old || !id.startsWith(old + ':')) return id;
	return String(stat('/').dev) + id.slice(old.length);
}

/** 버리는 도중에는 원래 경로로 등록한 실험이 임시 이름에 있다. 기록에서 읽은 경로로 파일을 열지 않는다. */
function location(site: Site, original: string) {
	return folders(site).map((path, i) => {
		const info = stat(path);
		if (!info.isDirectory() || realpathSync.native(path) !== path) throw new Error('워크트리 경로가 바뀌었습니다.');
		return [i ? path : original, volume(info.dev), String(info.ino), startupVolume(info.dev) ? String(info.birthtimeNs) : null];
	});
}

/** 진행 중인 작업의 근거를 새 위치로 바꾸지 않는다. 복제한 회차가 새 위치에서 다시 유효해져서도 안 된다. */
function mayReplace(site: Checkout) {
	const matches = (id: unknown) => site.identity === id || previousDevice(site.identity, id) !== null;
	const pending = ['hub-write.json', 'hub-restore', 'hub-save.json', 'hub-catchup.json', 'hub-media-add.json', 'hub-collect.json'];
	if (pending.some((name) => lstatSync(join(site.gitDir, name), { throwIfNoEntry: false }))) return false;
	for (const name of ['presentation-hub-drops', 'presentation-hub-creating']) {
		const dir = join(site.commonDir, name);
		if (!lstatSync(dir, { throwIfNoEntry: false })) continue;
		if (!stat(dir).isDirectory()) return false;
		for (const entry of readdirSync(dir)) {
			const raw = text(join(dir, entry));
			if (!raw) return false;
			const { source, identity } = JSON.parse(raw);
			if (matches(source) || matches(identity)) return false;
		}
	}
	for (const name of readdirSync(site.gitDir)) {
		if (!/^hub-sync-[a-f0-9]{64}\.json$/.test(name)) continue;
		const raw = text(join(site.gitDir, name));
		if (!raw) continue;
		const { identity, report } = JSON.parse(raw);
		if (matches(identity) && report?.state !== 'synced') return false;
	}
	return true;
}

export const locationNotice = '내용 폴더를 옮기기 전의 작업이 끝나지 않아 저장할 수 없습니다. 파일을 그대로 두고 허브 관리자에게 알려 주세요.';

export function locationBlocked(site: Checkout) {
	return locationRecord(site) !== undefined && !sameLocation(site, site.identity) && !mayReplace(site);
}

/** 새 작업은 낡은 위치를 교체할 수 있다. 이전 작업을 인수할 때는 그 위치를 절대로 덮지 않는다. */
export function rememberLocation(site: Checkout, prior?: string) {
	checkAnchor(site);
	const path = anchor(site);
	const before = text(path);
	const dev = stat(site.root).dev;
	// 시동 볼륨 밖에서는 번호까지 같아야 한다. 내장 디스크에서 따라온 부록이 있으면 새 작업 전에 교체한다.
	if (before === undefined && !startupVolume(dev)) return;
	if (before !== undefined) {
		if (sameLocation(site, site.identity)) return;
		if (prior !== undefined || !mayReplace(site)) throw new Error('기록을 남긴 워크트리가 다릅니다.');
	}
	const device = startupVolume(dev) ? verified.get(site.commonDir) ?? previousDevice(site.identity, prior) ?? String(dev) : String(dev);
	let data: string;
	try {
		data = JSON.stringify({ device, folders: location(site, site.root) });
	} catch (error) {
		// 위치 부록이 없고 옛 장치 번호까지 맞으면 기존의 1판 확인만으로도 충분하다.
		if (error instanceof VolumeUnavailable && before === undefined && (!prior || prior === site.identity)) return;
		throw error;
	}
	if (!publishFile(site, path, Buffer.from(data), 0o600, () => text(path) === before && (before === undefined || mayReplace(site)))) {
		throw new Error('워크트리의 위치 기록이 바뀌었습니다.');
	}
}

/** v1에는 생성 시각이 없다. 그때 설치한 쓰기 표시의 실제 두 경로·브랜치와 모든 inode가 맞을 때만 이전 번호를 인정한다. */
export function sameLocation(site: Site & { identity: string }, stored: unknown, original = site.root): boolean {
	if (site.identity !== stored && !previousDevice(site.identity, stored)) return false;
	const raw = text(anchor(site));
	const dev = stat(site.root).dev;
	if (raw === undefined) {
		if (!startupVolume(dev)) return true;
		const marker = text(join(site.gitDir, 'presentation-hub-writer'));
		return marker === undefined ? site.identity === stored :
			marker === ['presentation-hub writer v1', site.gitDir, original, site.ref, ''].join('\n');
	}
	let device: unknown;
	try {
		device = JSON.parse(raw)?.device;
	} catch {
		return false;
	}
	return typeof device === 'string' && (startupVolume(dev) ? /^[1-9]\d{0,9}$/.test(device) : device === String(dev)) &&
		JSON.stringify({ device, folders: location(site, original) }) === raw;
}

/**
 * 성공으로 끝난 회차에는 이어 갈 쓰기가 없다. 같은 장치·inode에 경로나 생성 시각만 달라졌으면 옛 성공 시각을 버리고 새로 시작한다.
 * 위치 파일을 비워 둔 경우에도 지금 쓰기 표시가 맞아야 한다. 다른 볼륨이나 복사한 회차는 인수하지 않는다.
 */
export function freshSync(site: Checkout, identity: string) {
	const raw = locationRecord(site);
	if (identity !== site.identity || raw === undefined ||
		text(join(site.gitDir, 'presentation-hub-writer')) !== ['presentation-hub writer v1', site.gitDir, site.root, site.ref, ''].join('\n')) return false;
	if (raw !== '') {
		const prior = JSON.parse(raw)?.folders;
		if (!Array.isArray(prior) || prior.length !== 3 ||
			!location(site, site.root).every(([, disk, ino], i) => prior[i]?.[1] === disk && prior[i]?.[2] === ino)) return false;
	}
	rememberLocation(site);
	return true;
}

/** v1 훅 진단에는 번호가 따로 없다. Git 관리 폴더에 남은 번호는 전체 진단 원문을 다시 만들 때만 사용한다. */
export function recordedDevices(common: string, gitDir: string) {
	const devices = new Set<string>();
	const known = verified.get(common);
	if (known) devices.add(known);
	for (const dir of new Set([common, gitDir])) readDevices(dir, devices);
	return devices;
}

function readDevices(common: string, devices: Set<string>) {
	for (const name of readdirSync(common)) {
		if (name !== 'hub-location.json' && !/^hub-sync-[a-f0-9]{64}\.json$/.test(name)) continue;
		try {
			const path = join(common, name);
			if (stat(path).size > 16384n) continue;
			const record = JSON.parse(text(path) ?? '');
			const dev = name === 'hub-location.json' ? record.device : record.identity.split(':')[0];
			if (typeof dev === 'string' && /^[1-9]\d{0,9}$/.test(dev)) devices.add(dev);
		} catch {
			// 손상된 회차는 동기화 쪽에서 따로 거절한다.
		}
	}
	// 동기화하지 않는 허브에도 Git 인덱스의 첫 항목에 마지막으로 대조한 파일의 st_dev가 남을 수 있다.
	const index = join(common, 'index');
	try {
		if (stat(index).isFile()) {
			const fd = openSync(index, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
			try {
				const header = Buffer.alloc(32);
				if (readSync(fd, header) === header.length && header.toString('ascii', 0, 4) === 'DIRC' &&
					[2, 3, 4].includes(header.readUInt32BE(4)) && header.readUInt32BE(8) && header.readUInt32BE(28)) {
					devices.add(String(header.readUInt32BE(28)));
				}
			} finally {
				closeSync(fd);
			}
		}
	} catch {
		// 비어 있거나 아직 설치하지 않은 인덱스는 단서로 쓰지 않는다.
	}
}
