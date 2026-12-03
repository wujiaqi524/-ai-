import json
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'image-engine/references'
management = root / '90_管理'
layout_file = management / '路径映射.json'
plans_file = management / 'sources/curated-additions.json'
layout = json.loads(layout_file.read_text(encoding='utf-8'))
plans = json.loads(plans_file.read_text(encoding='utf-8'))
additions = []
for name, title, canonical, folder, tags in [
    ('whale-girl-reading', 'Q版双手捧书阅读', 'poses/HY-reading.png', '02_动作/Q版', ['Q版', '看书', '读书姿势']),
    ('whale-girl-tea', 'Q版双手捧杯喝茶', 'poses/HY-tea.png', '02_动作/Q版', ['Q版', '喝茶', '双手捧杯']),
    ('whale-girl-office-idle', 'Q版白领职业套装', 'outfits/office/HY-office.png', '04_服装/Q版', ['Q版', '白领装', '职业套装']),
    ('whale-girl-sport-idle', 'Q版运动套装', 'outfits/sport/HY-sport.png', '04_服装/Q版', ['Q版', '运动服', '网球']),
]:
    character, state = name.rsplit('-', 1)
    if state == 'idle':
        character = name.removesuffix('-idle')
    category = canonical.rsplit('/', 1)[0]
    source_url = f'https://raw.githubusercontent.com/Henryang777/whale-girl-plus/main/.dsh-plugin/assets/characters/{character}/{state}.png'
    layout[canonical] = f'{folder}/{title}__{Path(canonical).name}'
    additions.append(dict(source='Henryang777/whale-girl-plus', sourceUrl=source_url, sourceSnapshot=f'sources/Henryang777/{name}.png', sourceRect={'left': 0, 'top': 0, 'width': 256, 'height': 256}, file=canonical, category=category, form='chibi', title=title, tags=tags, author='Henryang777; upstream Sam Gao (vlln), 上善 / ZipZipPipe', license='Noncommercial artwork; preserve NOTICE; enhanced sprites rights held by enhancement author per NOTICE (not a blanket MIT art grant)', licenseUrl='https://github.com/Henryang777/whale-girl-plus/blob/main/NOTICE.md'))
canonical = 'poses/RZ-umbrella.png'
layout[canonical] = '02_动作/Q版/Q版雨中撑伞__RZ-umbrella.png'
additions.append(dict(source='rullerzhou-afk/clawd-on-desk / clawd-themes', sourceUrl='https://cdn.jsdelivr.net/gh/rullerzhou-afk/clawd-on-desk@f48a5cdfefdd362cea83ee22d69ddc4247ac6950/themes/whale-chan/assets/whale-chan-rain.webp', sourceSnapshot='sources/rullerzhou-afk/whale-chan-rain.webp', file=canonical, category='poses', form='chibi', title='Q版雨中撑伞', tags=['Q版', '撑伞', '握伞'], author='鹿鹿 (rullerzhou-afk); upstream ZipZipPipe / 上善无形 / Neko3000', license='CC BY-NC-SA 4.0 for licensable new animation; upstream rights preserved; reference is decoded frame 0', licenseUrl='https://github.com/rullerzhou-afk/clawd-themes/blob/main/themes/whale-chan/LICENSE'))
for code, title, tag in [('1F453', '通用黑框眼镜造型图标', '眼镜'), ('1F9E3', '通用围巾造型图标', '围巾')]:
    canonical = f'accessories/OM-{code}.png'
    layout[canonical] = f'05_配饰/通用/{title}__OM-{code}.png'
    additions.append(dict(source='hfg-gmuend/openmoji', sourceUrl=f'https://raw.githubusercontent.com/hfg-gmuend/openmoji/master/color/svg/{code}.svg', sourceSnapshot=f'sources/OpenMoji/{code}.svg', sourceDensity=618, file=canonical, category='accessories', form='shared', title=title, tags=[tag, '独立配饰造型', '图标参考', '仅取形状颜色'], author='OpenMoji / HfG Schwäbisch Gmünd; Benedikt Groß, Daniel Utz and contributors', license='CC BY-SA 4.0; attribute OpenMoji; native PNG rasterization of original SVG, no design changes', licenseUrl='https://github.com/hfg-gmuend/openmoji/blob/master/LICENSE.txt'))
existing = {p['file'] for p in plans}
plans.extend(p for p in additions if p['file'] not in existing)
plans_file.write_text(json.dumps(plans, ensure_ascii=False, indent=2), encoding='utf-8')
layout_file.write_text(json.dumps(layout, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'Registered {len(additions)} frame references; originals retained.')
