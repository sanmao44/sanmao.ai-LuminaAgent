export function getRuntimeStatusPollIntervalMs(switching: boolean) {
  return switching ? 500 : 1_500;
}
