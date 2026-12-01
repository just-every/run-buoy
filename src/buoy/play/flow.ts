export function waitUntil(clock: Date, seconds: number) {
 return new Date(clock.getTime() + seconds * 1000).toISOString()
}

export function waitReady(at: string, dueAt: string) {
 return at >= dueAt
}

export function branchDestination<T>(matched: boolean, next: T, otherwise: T): T {
 return matched ? next : otherwise
}
