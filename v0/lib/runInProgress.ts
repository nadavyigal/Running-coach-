// True from the start of a recorded run until it is saved or dropped. While it is
// true, this tab keeps the data it has open: an account change or a backup merge waits.
let inProgress = false
const listeners = new Set<() => void>()

export const isRunInProgress = (): boolean => inProgress

export const setRunInProgress = (value: boolean): void => {
  if (inProgress === value) return
  inProgress = value
  listeners.forEach((listener) => listener())
}

/** Calls back on every start and end of a run. Returns the function that stops it. */
export const onRunInProgressChange = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
