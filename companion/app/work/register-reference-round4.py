import json
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'image-engine/references'
management = root / '90_管理'
layout_file = management / '路径映射.json'
plans_file = management / 'sources/curated-additions.json'
layout = json.loads(layout_file.read_text(encoding='utf-8'))
plans = json.loads(plans_file.read_text(encoding='utf-8'))
additions = [
    dict(source='OpenGameArt / quantumelle', sourceUrl='https://opengameart.org/sites/default/files/Menu_3.png', file='scenes/beach/OGA-beach.png', category='scenes/beach', form='shared', title='晴天手绘海滩背景', tags=['海滩', '海边', '海岸', '晴天海滩', '背景专用'], author='quantumelle', license='CC0 1.0; source page identifies work as painted beach background', licenseUrl='https://opengameart.org/content/beach-background'),
    dict(source='BudgetPixel AI', sourceUrl='https://cdn.budgetpixel.com/image-library/anime-forest-stream-sunbeams-fbfea1e6.jpg', file='scenes/forest/BP-forest-stream.jpg', category='scenes/forest', form='shared', title='动漫森林溪流阳光背景', tags=['森林', '林间', '溪流', '森林溪流', '背景专用'], author='BudgetPixel AI', license='CC BY 4.0; credit Anime Forest Stream Sunbeams by BudgetPixel AI and link source', licenseUrl='https://budgetpixel.com/images/anime-forest-stream-sunbeams-fbfea1e6'),
    dict(source='BudgetPixel AI', sourceUrl='https://cdn.budgetpixel.com/image-library/moonlit-anime-beach-waves-6ae7d282.jpg', file='scenes/beach/BP-moonlit-beach.jpg', category='scenes/beach', form='shared', title='动漫月夜海滩背景', tags=['海滩', '海边', '海岸', '月夜海滩', '背景专用'], author='BudgetPixel AI', license='CC BY 4.0; credit Moonlit Anime Beach Waves by BudgetPixel AI and link source', licenseUrl='https://budgetpixel.com/images/moonlit-anime-beach-waves-6ae7d282'),
]
for item in additions:
    theme = '森林溪流' if item['category'] == 'scenes/forest' else '海滩'
    layout[item['file']] = f'06_场景/{theme}/{item["title"]}__{Path(item["file"]).name}'
existing = {p['file'] for p in plans}
plans.extend(p for p in additions if p['file'] not in existing)
plans_file.write_text(json.dumps(plans, ensure_ascii=False, indent=2), encoding='utf-8')
layout_file.write_text(json.dumps(layout, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'Registered {len(additions)} scenery sources and Chinese paths.')
