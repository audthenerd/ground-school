const STATE = Symbol.for('ground-school.model-config.stored');
const host = globalThis as typeof globalThis & { [STATE]?: boolean };

/** Whether the database now holds the shared model configuration. */
export function storedDeploymentActive(): boolean {
  return host[STATE] === true;
}

export function setStoredDeploymentActive(active: boolean): void {
  host[STATE] = active;
}
