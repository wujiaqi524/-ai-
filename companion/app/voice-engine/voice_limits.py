"""Bounded generation budget, not proof of semantic speech completeness."""
MAX_NEW_TOKENS = 750
FRAMES_PER_SECOND = 12.5
MAX_AUDIO_SECONDS = MAX_NEW_TOKENS / FRAMES_PER_SECOND


def require_below_frame_cap(samples, sample_rate):
    if sample_rate <= 0 or samples <= 0:
        raise ValueError('Empty or invalid voice audio')
    if samples / sample_rate >= MAX_AUDIO_SECONDS - 2 / FRAMES_PER_SECOND:
        raise RuntimeError('Voice reached frame cap; possible unfinished speech refused')
