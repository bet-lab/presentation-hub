/** 허브 화면의 기준 이미지를 찍는 창과 플랫폼. 공유 서버의 화면과 요청 화면이 같은 네 꼴을 쓴다. */

/** 저장해 둔 기준 이미지를 만든 플랫폼. 프로젝트마다 하나다(발표 화면의 기준 이미지와 같다) */
export const BASELINE_PLATFORM: Record<string, string> = { chrome: 'linux', webkit: 'darwin' };

/** 창의 크기와 밝기. 이름은 기준 이미지 파일 이름의 뒷부분이다 */
export const BASELINE_SHOTS = [
	{ name: '1440-light', viewport: { width: 1440, height: 900 }, colorScheme: 'light' },
	{ name: '1440-dark', viewport: { width: 1440, height: 900 }, colorScheme: 'dark' },
	{ name: '1100-light', viewport: { width: 1100, height: 800 }, colorScheme: 'light' },
	{ name: '1920-light', viewport: { width: 1920, height: 1080 }, colorScheme: 'light' }
] as const;
