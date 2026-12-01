export const voiceSpeakers = ['xenia', 'aidar', 'baya', 'kseniya', 'eugene'] as const;
export type VoiceSpeaker = (typeof voiceSpeakers)[number];
export const defaultVoiceSpeaker: VoiceSpeaker = 'xenia';

export function isVoiceSpeaker(value: string | null): value is VoiceSpeaker {
  return voiceSpeakers.some((speaker) => speaker === value);
}
