import { readFileSync } from 'node:fs';

export function readVoiceProfile() {
  try { return JSON.parse(readFileSync(new URL('./voice-profile.json', import.meta.url), 'utf8')); }
  catch { return null; }
}

export function matchesReviewedVoice(identity, kind, profile = readVoiceProfile()) {
  if (!['speech', 'singing'].includes(kind) || typeof identity?.id !== 'string' || typeof identity?.sha256 !== 'string'
    || identity.id !== profile?.voice?.id || identity.sha256 !== profile?.voice?.sha256) return false;
  if (profile.schemaVersion === 2 && profile.mode === 'selectable' && profile.switchingEnabled === true) {
    const entry = profile.voices?.find(voice => voice.id === identity.id && voice.sha256 === identity.sha256);
    return kind === 'speech' && Number.isSafeInteger(profile.revision) && profile.revision > 0
      && ['owner-selection', 'user-requested-style'].includes(profile.activeAuthorization?.type)
      && entry?.technicalVerified === true && entry.enabled === true;
  }
  return profile?.schemaVersion === 1 && profile.mode === 'single'
    && profile.switchingEnabled === false && typeof identity?.id === 'string' && typeof identity?.sha256 === 'string'
    && identity.id === profile.voice?.id && identity.sha256 === profile.voice?.sha256
    && profile.reviews?.[kind]?.status === 'approved';
}

export function currentVoiceRevision(profile = readVoiceProfile()) {
  return profile?.schemaVersion === 2 ? profile.revision : 0;
}

export function matchesGeneratedVoice(record, kind, profile = readVoiceProfile()) {
  return matchesReviewedVoice(record?.savedVoice, kind, profile)
    && (profile.schemaVersion !== 2 || record.selectionRevision === profile.revision);
}
