let aiStopped = false;
let preferredClientId: number | null = null;

export function isAiStopped() {
  return aiStopped;
}

export function setAiStopped(value: boolean) {
  aiStopped = value;
}

export function getPreferredClientId() {
  return preferredClientId;
}

export function setPreferredClientId(clientId: number | null) {
  preferredClientId = clientId;
}
