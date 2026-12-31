/** 기기가 선택한 원격 하나의 추적 브랜치만 다룬다. 라이브나 실험의 로컬 브랜치는 여기서 옮기지 않는다. */
import { devNull } from 'node:os';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { bindCheckout, checkAnchor, type Checkout } from './checkout.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';
import { ObjectName } from './write.values.ts';

export type SyncTarget = { live: WriterCheckout; remote: string | null };
export type SharedRef = { name: string; commit: string };
export type SyncSite = Checkout & { remote: string; prefix: string };
export type Tips = Map<string, string>;

/** 관리 작업 공간의 이름만 원격 브랜치와 일대일로 대응한다. */
export function experimentName(name: string): boolean {
	return typeof name === 'string' && name !== 'main' && name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
}

/** Git이 추적 브랜치의 자리로 쓸 수 있는 원격 이름만 받는다. */
export const remoteName = (remote: string | null): remote is string => /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(remote ?? '');

export async function bindSync({ live, remote }: SyncTarget): Promise<SyncSite> {
	if (live.branch !== 'main' || !remoteName(remote)) {
		throw new Error('동기화 대상을 확인할 수 없습니다.');
	}
	return { ...await bindCheckout(live), remote, prefix: 'refs/remotes/' + remote + '/' };
}

/** HEAD 별칭이나 다른 도구가 만든 임의의 브랜치는 목록과 갱신에서 제외한다. */
export async function tracking(site: SyncSite): Promise<Tips> {
	checkAnchor(site);
	const listing = await gitText(site.root, [
		'for-each-ref', '--format=%(refname)%00%(symref)%00%(objecttype)%00%(objectname)', site.prefix
	]);
	const result: Tips = new Map();
	for (const line of listing ? listing.split('\n') : []) {
		const [ref, alias, type, oid] = line.split('\0');
		const name = ref.slice(site.prefix.length);
		if (name !== 'main' && !experimentName(name)) continue;
		if (!ref.startsWith(site.prefix) || alias !== '' || type !== 'commit' || !ObjectName.parse(oid, site.format)) {
			throw new Error('원격 추적 브랜치를 확인할 수 없습니다.');
		}
		result.set(name, oid);
	}
	return result;
}

/** 한 번 받은 목록을 한 트랜잭션으로 갱신한다. 앞서 확인한 값과 다르면 어느 ref도 바꾸지 않는다. */
export async function updateTracking(site: SyncSite, before: Tips, after: Tips): Promise<void> {
	const commands: string[] = [];
	for (const name of new Set([...before.keys(), ...after.keys()])) {
		const old = before.get(name);
		const next = after.get(name);
		if (old === next) continue;
		const ref = site.prefix + name;
		if (!next) commands.push('delete ' + ref + ' ' + old);
		else if (!old) commands.push('create ' + ref + ' ' + next);
		else commands.push('update ' + ref + ' ' + next + ' ' + old);
	}
	if (!commands.length) return;
	checkAnchor(site);
	await gitBytes(site.root, ['-c', 'core.hooksPath=' + devNull, 'update-ref', '--no-deref', '--stdin'], {
		input: commands.join('\n') + '\n'
	});
}

/** 첫 열기와 삭제의 비교 기준이다. 원격에 다시 접속하지 않고 마지막으로 확인된 추적 브랜치를 읽는다. */
export async function listShared(target: SyncTarget): Promise<SharedRef[]> {
	if (!target.remote) return [];
	try {
		const tips = await tracking(await bindSync(target));
		return [...tips].filter(([name]) => name !== 'main').map(([name, commit]) => ({ name, commit }));
	} catch {
		throw new Error('공유 실험 목록을 읽지 못했습니다.');
	}
}
