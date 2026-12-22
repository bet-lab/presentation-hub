/** 같은 쓰기 큐에서 고정한 후보 전체를 검사한다. 라이브와 인덱스는 건드리지 않는다. */
export type ValidateWrite = (commit: string) => Promise<boolean>;

/** 조립부가 라이브 판정과 후보 검사를 연결한다. 다른 작업 공간을 고르는 포트는 없다. */
export type WritePorts = {
	readCheckout(folder: string): Promise<{ commonDir: string; branch: string | null } | null>;
	validate: ValidateWrite;
};
