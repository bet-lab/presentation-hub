type Task<T> = Promise<T>;
type Time = Task<Date>;
export type Read = () => Time;
export type Store = (value: Task<string>) => void;
export type Listen = () => Task<() => void>;
