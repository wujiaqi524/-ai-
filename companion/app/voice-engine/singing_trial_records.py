"""Explicit experiment routing and review-preserving trial replacement."""
from copy import deepcopy


TRIAL_KEYS={
    'rhythm-only':'scoreRhythmComparison',
    'phrase-stability':'scoreStabilityComparison',
    'phrase-expression':'scoreExpressionComparison',
    'phrase-legato':'scoreLegatoComparison',
    'reference-alignment':'scoreAlignmentComparison',
    'reference-pitch':'scorePitchComparison',
    'final-slur':'scoreSlurComparison',
    'melody-control':'scoreMelodyComparison',
    'quality-steps':'scoreQualityComparison',
    'audio-cleanup':'scoreCleanupComparison',
    'precision-control':'scorePrecisionComparison',
    'song-reference':'scoreSongReferenceComparison',
    'song-voicing':'scoreSongVoicingComparison',
    'song-phrasing':'scoreSongPhrasingComparison',
    'song-local-rhythm':'scoreSongLocalRhythmComparison',
    'chat-reference':'scoreChatReferenceComparison',
    'local-articulation':'scoreLocalArticulationComparison',
}
DEFAULT_KEY='scoreSynthesisComparison'


def trial_key(request):
    if 'experiment' not in request:
        return DEFAULT_KEY
    experiment=request['experiment']
    if not isinstance(experiment,dict) or experiment.get('kind') not in TRIAL_KEYS:
        raise ValueError('Unknown singing experiment kind; refusing to overwrite another trial')
    return TRIAL_KEYS[experiment['kind']]


def register_trial(status,key,result):
    if key not in set(TRIAL_KEYS.values())|{DEFAULT_KEY} or result.get('complete') is not True:
        raise ValueError('Cannot register an incomplete or unknown singing trial')
    previous=status.get(key)
    if previous:
        old=previous.get('result',{})
        if (old.get('audioSha256') and old.get('audioSha256')==result.get('audioSha256')
                and old.get('savedVoice')==result.get('savedVoice')
                and old.get('inputHashes') and old.get('inputHashes')==result.get('inputHashes')):
            # An identical output from identical inputs does not revoke its existing feedback.
            return False
        status.setdefault('scoreTrialHistory',[]).append({'key':key,'record':deepcopy(previous)})
    status[key]={'result':deepcopy(result),'auditoryReview':'pending',
                 'purpose':'local-audition-not-production-approval'}
    return True
