/** In-memory fail-next counters (shared within one Node process). */
const failNext = { status500: 0, status502: 0 };

export function peekFailNext() {
  return { ...failNext };
}

export function bumpFailNext(status: 500 | 502, count: number) {
  if (status === 500) failNext.status500 += count;
  else failNext.status502 += count;
}

export function consumeOperatorFailNext(): '500' | '502' | undefined {
  if (failNext.status500 > 0) {
    failNext.status500 -= 1;
    return '500';
  }
  if (failNext.status502 > 0) {
    failNext.status502 -= 1;
    return '502';
  }
  return undefined;
}
