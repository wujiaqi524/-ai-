"""One-time, preflighted migration of reference originals and their indexes."""
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1] / 'image-engine/references'
MANAGEMENT = ROOT / '90_管理'

def within(path):
    path.resolve().relative_to(ROOT.resolve())
    return path

def location(asset):
    category, title = asset['category'], asset['title']
    form = {'chibi': 'Q版', 'girl': '少女版', 'shared': '通用', 'multi': '双人'}.get(asset['form'], '通用')
    if category.startswith('interactions') or asset['form'] == 'multi':
        folder = '08_双人互动'
    elif category.startswith('identity'):
        folder = '01_形象/配色与身体特征'
    elif category.startswith('forms/comparison'):
        folder = '01_形象/比例对照'
    elif 'bust' in category and any(word in title for word in ['害羞', '大笑']):
        folder = f'03_表情/{form}'
    elif category.startswith('forms'):
        folder = f'01_形象/{form}'
    elif category == 'poses' or (category == 'expressions' and any(word in title for word in ['比心', '点赞', '挥手', '扶额', '托腮'])):
        folder = f'02_动作/{form}'
    elif category == 'expressions':
        folder = f'03_表情/{form}'
    elif category.startswith('outfits'):
        folder = f'04_服装/{form}'
    elif category == 'accessories':
        folder = f'05_配饰/{form}'
    elif category.startswith('scenes'):
        theme = next((label for pattern, label in [(r'宫殿|深海|海底', '深海与宫殿'), (r'星空', '星空'), (r'雨天|雨窗', '雨天窗边'), (r'办公桌', '书桌办公'), (r'邮轮|船上', '邮轮海景'), (r'白底', '白底壁纸')] if re.search(pattern, title)), '其他场景')
        folder = f'06_场景/{theme}'
    elif category == 'styles':
        folder = f'07_画风/{form}'
    else:
        raise ValueError(f'Unclassified asset: {asset}')
    name = re.sub(r'^(?:成熟|Q版|共享|双人)[·・]', '', title).replace('成熟', '少女版')
    name = re.sub(r'[<>:"/\\|?*]', '-', name)
    return folder + '/' + name + '__' + Path(asset['file']).name

if __name__ == '__main__':
    if (MANAGEMENT / '路径映射.json').exists():
        raise SystemExit('Migration already completed; use 90_管理/sync-assets.ps1 to synchronize.')
    index = json.loads((ROOT / 'asset-index.json').read_text(encoding='utf-8'))
    mapping = {a['file']: location(a) for a in index}
    if len(set(mapping.values())) != len(index):
        raise ValueError('Destination collision')
    hashes = {}
    for old, new in mapping.items():
        source, target = within(ROOT / old), within(ROOT / new)
        if not source.is_file() or target.exists():
            raise ValueError(f'Invalid source/destination: {old} -> {new}')
        hashes[new] = hashlib.sha256(source.read_bytes()).hexdigest()
    # Recursive directory moves are confined to these explicitly named workspace paths.
    for name in ['sources', 'community']:
        source, target = within(ROOT / name), within(MANAGEMENT / name)
        if not source.is_dir() or target.exists():
            raise ValueError(f'Invalid management move: {name}')
    MANAGEMENT.mkdir(exist_ok=True)
    for old, new in mapping.items():
        target = ROOT / new
        target.parent.mkdir(parents=True, exist_ok=True)
        (ROOT / old).rename(target)
    for name in ['sources', 'community', 'asset-index.json', 'asset-index.csv', 'asset-audit.json', 'download-failures.csv', 'sync-assets.ps1', 'supplement-assets.py']:
        within(ROOT / name).rename(within(MANAGEMENT / name))
    for asset in index:
        asset['file'] = mapping[asset['file']]
    (MANAGEMENT / 'asset-index.json').write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding='utf-8')
    (MANAGEMENT / '路径映射.json').write_text(json.dumps(mapping, ensure_ascii=False, indent=2), encoding='utf-8')
    manifest_path = MANAGEMENT / 'community/community-assets.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    def reference(value):
        return '../../' + mapping[value.removeprefix('../')]
    for asset in manifest['assets']:
        asset['file'] = reference(asset['file'])
    manifest['identityAnchors'] = {key: [reference(v) for v in values] for key, values in manifest['identityAnchors'].items()}
    for option in manifest['renderStyles']['options']:
        if 'files' in option:
            option['files'] = {key: reference(v) for key, v in option['files'].items()}
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    config_path = ROOT.parent / 'character-reference.json'
    config = json.loads(config_path.read_text(encoding='utf-8'))
    config['files'] = ['references/' + mapping[v.removeprefix('references/')] for v in config['files']]
    config_path.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding='utf-8')
    # Remove only empty legacy directories, without recursive deletion.
    for name in ['forms', 'identity', 'poses', 'expressions', 'outfits', 'accessories', 'scenes', 'styles', 'interactions', 'misc']:
        base = within(ROOT / name)
        if base.exists():
            for directory in sorted((p for p in base.rglob('*') if p.is_dir()), key=lambda p: len(p.parts), reverse=True):
                if not any(directory.iterdir()):
                    within(directory).rmdir()
            if not any(base.iterdir()):
                base.rmdir()
    for new, expected in hashes.items():
        if hashlib.sha256((ROOT / new).read_bytes()).hexdigest() != expected:
            raise ValueError('Original bytes changed: ' + new)
    print(json.dumps({'moved': len(mapping), 'hashesUnchanged': True}, ensure_ascii=False))
