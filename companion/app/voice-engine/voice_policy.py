"""Application jobs use one reviewed identity. Preview experiments remain separate."""
import json
import re
from pathlib import Path

PROFILE = Path(__file__).resolve().parent.parent / 'voice-profile.json'


def effective_profile(profile_file=PROFILE, expected=None):
    profile = json.loads(Path(profile_file).read_text(encoding='utf-8'))
    if not isinstance(expected, dict) or 'scope' not in expected:
        return profile
    scope = expected['scope']
    if not isinstance(scope, str) or not re.fullmatch(r'[a-f0-9]{64}', scope):
        raise ValueError('Invalid personal voice scope')
    selection_file = Path(profile_file).with_name('personal-voices.json')
    selections = json.loads(selection_file.read_text(encoding='utf-8')) if selection_file.exists() else {'schemaVersion': 1, 'voices': {}}
    if selections.get('schemaVersion') != 1 or not isinstance(selections.get('voices'), dict):
        raise ValueError('Personal voice settings unavailable')
    row = selections['voices'].get(scope)
    personal_revision = row.get('revision') if isinstance(row, dict) else 0
    if (type(personal_revision) is not int or personal_revision < 0 or personal_revision > 999999
            or (row is not None and personal_revision < 1) or profile.get('schemaVersion') != 2
            or type(profile.get('revision')) is not int or not 1 <= profile['revision'] <= 1_000_000_000):
        raise ValueError('Invalid personal voice revision')
    chosen = row.get('id') if isinstance(row, dict) else profile.get('voice', {}).get('id')
    entry = next((item for item in profile.get('voices', []) if item.get('id') == chosen
                  and item.get('enabled') is True and item.get('technicalVerified') is True), None)
    if entry is None:
        raise ValueError('Personal voice is unavailable')
    profile['voice'] = {key: entry[key] for key in ('id', 'sha256')}
    profile['revision'] = profile['revision'] * 1_000_000 + personal_revision
    return profile


def require_reviewed_voice(identity, kind='speech', profile_file=PROFILE, expected=None):
    profile = effective_profile(profile_file, expected)
    voice = profile.get('voice', {})
    if profile.get('schemaVersion') == 2:
        entry = next((row for row in profile.get('voices', [])
                      if row.get('id') == identity.get('id') and row.get('sha256') == identity.get('sha256')), {}) if isinstance(identity, dict) else {}
        if (kind != 'speech' or profile.get('mode') != 'selectable' or profile.get('switchingEnabled') is not True
                or type(profile.get('revision')) is not int or profile['revision'] < 1
                or profile.get('activeAuthorization', {}).get('type') not in ('owner-selection', 'user-requested-style')
                or identity != {'id': voice.get('id'), 'sha256': voice.get('sha256')}
                or entry.get('enabled') is not True or entry.get('technicalVerified') is not True):
            raise ValueError('音色未获准用于当前回复，已停止')
        return identity
    if (kind not in ('speech', 'singing') or profile.get('schemaVersion') != 1
            or profile.get('mode') != 'single' or profile.get('switchingEnabled') is not False
            or not isinstance(identity, dict) or not identity.get('id') or not identity.get('sha256')
            or identity.get('id') != voice.get('id') or identity.get('sha256') != voice.get('sha256')
            or profile.get('reviews', {}).get(kind, {}).get('status') != 'approved'):
        raise ValueError('当前声音未通过该用途的用户审核，或与锁定音色不同；已停止生成。')
    return identity


def require_selected_request(identity, expected, profile_file=PROFILE):
    profile = effective_profile(profile_file, expected)
    revision = profile.get('revision') if profile.get('schemaVersion') == 2 else 0
    target = {**identity, 'revision': revision}
    if isinstance(expected, dict) and 'scope' in expected:
        target['scope'] = expected['scope']
    if expected is not None and expected != target:
        raise ValueError('音色选择已变化，请使用新选择重试')
    return revision


def voice_delivery_instruction(identity, delivery, fallback, profile_file=PROFILE, expected=None, text=None):
    """Apply only the selected identity's bounded delivery override, if present."""
    require_reviewed_voice(identity, profile_file=profile_file, expected=expected)
    profile = effective_profile(profile_file, expected)
    if delivery not in ('chat', 'playful', 'caring'):
        raise ValueError('Unknown voice delivery')
    if profile.get('schemaVersion') != 2:
        return fallback
    entry = next(row for row in profile['voices'] if row.get('id') == identity['id'] and row.get('sha256') == identity['sha256'])
    instructions = entry.get('deliveryInstructions', {})
    if not isinstance(instructions, dict):
        raise ValueError('Invalid voice delivery configuration')
    instruction = instructions.get(delivery, fallback)
    if not isinstance(instruction, str) or len(instruction) > 250:
        raise ValueError('Invalid voice delivery instruction')
    if text is not None:
        if not isinstance(text, str) or not text.strip() or len(text) > 300:
            raise ValueError('Invalid spoken text')
        # Direction changes phrasing, never the selected saved reference or pitch.
        instruction += (' 正常日常语速，不赶也不拖；按本句语义自然起伏，兴奋时略轻快，'
                        '温柔时略舒缓，但不逐字放慢或拖尾。按完整意群连贯说完，'
                        '不在词中间停顿，不额外重复字词，不漏掉句尾。')
    return instruction
