/** macOS가 부팅할 때마다 붙이는 번호는 같은 부팅 안에서만 쓴다. */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';

const startup = process.platform === 'darwin' ? statSync('/', { bigint: true }).dev : null;
let data: string | undefined;

/** 시스템과 한 경로로 보이는 Data 볼륨. 외장·네트워크 볼륨은 이 번호 변경을 허용하지 않는다. */
export function startupVolume(dev: bigint): boolean {
	return dev === startup;
}

/** 아직 확인할 수 없는 볼륨을 다른 볼륨으로 판정해 쓰기나 동기화를 영구 중단하지 않는다. */
export class VolumeUnavailable extends Error {}

/** 다른 부팅의 같은 inode와 생성 시각을 대조할 때에도 어느 볼륨의 파일인지 함께 본다. */
export function volume(dev: bigint): string {
	if (!startupVolume(dev)) return String(dev);
	if (data) return data;
	try {
		const path = '/System/Volumes/Data';
		if (statSync(path, { bigint: true }).dev !== dev) return String(dev);
		const plist = execFileSync('/usr/sbin/diskutil', ['info', '-plist', path], {
			encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], env: {}
		});
		const uuid = /<key>VolumeUUID<\/key>\s*<string>([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})<\/string>/i.exec(plist)?.[1];
		if (uuid) {
			data = 'volume-' + uuid.toLowerCase();
			return data;
		}
	} catch {
		// 진단 명령의 원문이나 기기 정보를 노출하지 않는다.
	}
	throw new VolumeUnavailable('시동 볼륨을 확인하지 못했습니다.');
}
