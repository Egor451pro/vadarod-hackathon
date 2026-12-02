import { isAllowPublicLlm, setAllowPublicLlm } from '../../ai/publicLlm.js';

let aiStopped = false;
let preferredClientId: number | null = null;
let modelProfile = 'demo';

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

export function getModelProfile() {
  return modelProfile;
}

export function setModelProfile(profile: string) {
  modelProfile = profile;
}

export { isAllowPublicLlm, setAllowPublicLlm };
