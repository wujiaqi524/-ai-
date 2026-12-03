import json
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'image-engine/references'
management = root / '90_管理'
layout_path = management / '路径映射.json'
layout = json.loads(layout_path.read_text(encoding='utf-8'))
plans = []
for filename, title, category, form, tags, folder in [
    ('whale-serious', '少女版认真坚定', 'expressions', 'girl', ['少女比例', '认真', '坚定'], '03_表情/少女版'),
    ('whale-frightened', '少女版受惊害怕', 'expressions', 'girl', ['少女比例', '害怕', '受惊'], '03_表情/少女版'),
    ('whale-exasperated', '少女版无奈表情', 'expressions', 'girl', ['少女比例', '无奈'], '03_表情/少女版'),
    ('whale-starry', '少女版星星眼期待', 'expressions', 'girl', ['少女比例', '星星眼', '期待'], '03_表情/少女版'),
    ('bg-deepseek-seaside-study', '海边书房背景', 'scenes/study', 'shared', ['海边书房', '海景室内', '背景专用'], '06_场景/海边书房'),
    ('bg-kimi-moonlit-reading-study', '月夜阅读书房背景', 'scenes/study', 'shared', ['书房', '月夜', '阅读环境', '背景专用'], '06_场景/月夜书房'),
]:
    canonical = f'{category}/JG-{filename}.webp'
    layout[canonical] = f'{folder}/{title}__JG-{filename}.webp'
    plans.append(dict(source='JAdpp/dsh-whale-galgame', sourceUrl=f'https://raw.githubusercontent.com/JAdpp/dsh-whale-galgame/main/assets/default/{filename}.webp', file=canonical, category=category, form=form, title=title, tags=tags, author='JAdpp; whale-girl chain: 上善 / ZipZipPipe / Small-tailqwq', license='CC BY-NC-SA 4.0; preserve attribution chain; AI-assisted artwork to extent held by maintainer', licenseUrl='https://github.com/JAdpp/dsh-whale-galgame/blob/main/NOTICE.md'))
canonical = 'scenes/classroom/SE-classroom-morning.png'
layout[canonical] = '06_场景/教室/清晨空教室背景__SE-classroom-morning.png'
plans.append(dict(source='Summer Engine asset store / toa lalalalalalal', sourceUrl='https://res.cloudinary.com/dol86wsz1/image/upload/v1789950299/summer_art/img-9383361f-711f-4799-8d48-7bbf15eec500-1789950298594-0_1789950298595_4vvlvi1o.png', file=canonical, category='scenes/classroom', form='shared', title='清晨空教室背景', tags=['教室','教室背景','背景专用'], author='toa lalalalalalal; generated with Grok Imagine', license='License not stated on current resource page; commercial and redistribution permission not verified', licenseUrl='https://www.summerengine.com/asset-store/vn-background-classroom-morning-51fe8de0'))
(management / 'sources/curated-additions.json').write_text(json.dumps(plans, ensure_ascii=False, indent=2), encoding='utf-8')
layout_path.write_text(json.dumps(layout, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'Registered {len(plans)} additions with Chinese destinations.')
