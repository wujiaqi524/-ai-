import { contentSharingContext, CONTENT_SHARING_VERSION } from './content-sharing.mjs';
export const PEER_ISOLATION_VERSION = 'peer-isolation-20261202c';
const validPeer = value => typeof value === 'string' && /^[1-9]\d{4,14}$/u.test(value);

// Existing custom bindings stay compatible, but one role instance must never
// carry private state for two peers. This is checked before reuse and admission.
export function exclusiveQqAgent(uid, users, agents) {
  if (!validPeer(uid)) return null;
  const id = users?.agents?.[uid];
  if (typeof id !== 'string' || !id) return null;
  const matches = agents.filter(agent => agent.id === id);
  if (matches.length !== 1) return null;
  if (Object.entries(users.agents).some(([other, bound]) => other !== uid && bound === id)) return null;
  const agent = matches[0];
  if (agent.qqUserId != null && agent.qqUserId !== uid) return null;
  const canonicalPeer = /^ag-qq-([1-9]\d{4,14})(?:$|-)/u.exec(id)?.[1];
  if (canonicalPeer && canonicalPeer !== uid) return null;
  return agent;
}

export function isolatedQqPromptAgent(agent, soul, uid, publicPersona = '', query) {
  if (validPeer(uid) && soul?.uid === uid && typeof soul.persona === 'string' && soul.persona.trim()) {
    return { ...agent, persona: soul.persona + '\n' + contentSharingContext(query) };
  }
  const shared = typeof publicPersona === 'string' && publicPersona.trim()
    ? publicPersona.trim().slice(0, 6000)
    : '你是小鲸鱼，一位AI鲸鱼娘。自然、平等地聊天，不编造现实经历或功能完成情况。';
  const relationship = validPeer(uid)
    ? '【当前私聊对象】' + JSON.stringify({ qqUserId: uid }) + '。本人记忆暂时不可用；仅用当前对话，不引用其他人的私事、昵称或约定，不推断与主人的关系。'
    : '【当前公开聊天】只使用本群当前对话和公开角色设定，不引用任何人的私聊、私有称呼、约定或记忆。';
  return { ...agent, persona: shared + '\n' + relationship + '\n' + contentSharingContext(query) };
}

export function peerIsolationStatus() {
  return { version: PEER_ISOLATION_VERSION, exclusivePrivateAgent: true,
    contentSharingVersion: CONTENT_SHARING_VERSION, sharingDecision: 'private-conversations-never-shared',
    memoryFailureUsesPublicPersona: true, nightlyRechecksAuthorization: true,
    nightlySingleFlight: true, historyMigration: false, realMultiUserInteractionVerified: false,
    perPersonAuthorizationEpochs: true, revokedRequestCanResume: false,
    pendingReplyCancellation: 'authorization-poll-and-before-send', authorizationPollMs: 250,
    historyAndMemoryScope: 'private-peer-on-current-single-bot', voiceScope: 'bot-account-and-private-peer',
    revokedPendingInputExcluded: true, rawHistoryPreserved: true };
}

export function inspectQqBindings(users, agents) {
  if (users?.unavailable || !users?.agents || typeof users.agents !== 'object' || Array.isArray(users.agents)) {
    return { ready: users?.unavailable !== true && users?.agents == null, boundPeople: 0, conflicts: 0 };
  }
  const peers = Object.keys(users.agents);
  const conflicts = peers.filter(uid => !exclusiveQqAgent(uid, users, agents)).length;
  return { ready: conflicts === 0, boundPeople: peers.length, conflicts };
}
