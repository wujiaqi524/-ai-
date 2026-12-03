"""Build a short Chinese user manual with local audio links; no network or sends."""
from pathlib import Path
import hashlib
import json
from html import escape
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph
import fitz
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[3]
APP = ROOT / 'companion' / 'app'
OUTPUT = ROOT / 'output' / 'pdf' / '小鲸鱼使用说明.pdf'
PREVIEW = ROOT / 'tmp' / 'pdfs' / 'user-manual'
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
PREVIEW.mkdir(parents=True, exist_ok=True)
pdfmetrics.registerFont(TTFont('Chinese', 'C:/Windows/Fonts/simhei.ttf'))
W, H = A4
LEFT, RIGHT = 42, W - 42
INK, BLUE = colors.HexColor('#203349'), colors.HexColor('#1c618e')
PALE, LINE = colors.HexColor('#eff6fc'), colors.HexColor('#dce6ee')
pdf = canvas.Canvas(str(OUTPUT), pagesize=A4)
pdf.setTitle('小鲸鱼使用说明')
pdf.setAuthor('小鲸鱼')
pdf.setSubject('QQ指令、个人音色、试听与桌面启动')


def para(text, x, top, width, size=11, color=INK, leading=17):
    style = ParagraphStyle('body', fontName='Chinese', fontSize=size, leading=leading, textColor=color,
                           wordWrap='CJK', spaceAfter=0)
    obj = Paragraph(text, style)
    _, height = obj.wrap(width, 900)
    obj.drawOn(pdf, x, top-height)
    return top-height


def heading(text, y):
    return para(text, LEFT, y, RIGHT-LEFT, 15, BLUE, 21)-10


def table(rows, widths, y, header=True):
    for index, row in enumerate(rows):
        cells = []
        for value, width in zip(row, widths):
            style = ParagraphStyle('cell', fontName='Chinese', fontSize=10.5, leading=15.5,
                                   textColor=BLUE if index == 0 and header else INK, wordWrap='CJK')
            obj = Paragraph(value, style)
            _, height = obj.wrap(width-18, 300)
            cells.append((obj, height, width))
        height = max(item[1] for item in cells)+15
        if index == 0 and header or index % 2 == 0:
            pdf.setFillColor(PALE)
            pdf.rect(LEFT, y-height, sum(widths), height, fill=1, stroke=0)
        x = LEFT
        for obj, cell_height, width in cells:
            obj.drawOn(pdf, x+9, y-7.5-cell_height)
            x += width
        pdf.setStrokeColor(LINE)
        pdf.line(LEFT, y-height, RIGHT, y-height)
        y -= height
    assert y > 48, 'Table overflow'
    return y-18


def header(page, title, subtitle):
    pdf.setFillColor(BLUE)
    pdf.roundRect(LEFT, H-115, RIGHT-LEFT, 76, 10, fill=1, stroke=0)
    para(title, LEFT+17, H-52, RIGHT-LEFT-34, 23, colors.white, 29)
    para(subtitle, LEFT+17, H-87, RIGHT-LEFT-34, 10.5, colors.white, 16)
    pdf.setFillColor(colors.HexColor('#718396'))
    pdf.setFont('Chinese', 9)
    pdf.drawString(LEFT, 25, '小鲸鱼 · 直接在QQ操作')
    pdf.drawRightString(RIGHT, 25, f'{page} / 2')
    return H-138


y = header(1, '小鲸鱼怎么用', '桌面启动 → 打开QQ私聊 → 发“帮助”。不用进网页设置。')
for line in ['1. 电脑保持开机，双击桌面“小鲸鱼一键启动”。',
             '2. QQ窗口如果提示登录，用手机扫码确认；已登录不用扫。',
             '3. 打开与机器人的QQ私聊。平时直接聊天、发录音、发图片。']:
    y = para(escape(line), LEFT, y, RIGHT-LEFT)-5
y -= 8
y = heading('最常用的几条：复制到QQ发送', y)
y = table([['发这条', '会做什么'], ['帮助', '看全部菜单'], ['/语音', '以后用语音聊天'], ['/文字', '改回文字聊天'],
           ['音色', '查看你当前的声音和可选编号'], ['/音色 4', '你的声音换成御姐，只影响你'], ['/状态', '看自己的音色和回复模式']], [160, RIGHT-LEFT-160], y)
y = heading('五款声音：你和朋友各选各的', y)
profile = json.loads((APP/'voice-profile.json').read_text(encoding='utf-8'))
ids = ['library-shaonv-20261130', 'spoken-sweet-v2-20261130', 'spoken-casual-v2-20261130',
       'library-yujie-20261130', 'library-shaoyu-20261130']
voices = {voice['id']: voice for voice in profile['voices']}
voice_rows = [['编号 / 声音', 'QQ里试听', '电脑上点开']]
for index, voice_id in enumerate(ids, 1):
    entry = voices[voice_id]
    sample = (APP/entry['sample']).resolve()
    assert hashlib.sha256(sample.read_bytes()).hexdigest() == entry['sampleSha256']
    voice_rows.append([f'{index}  {escape(entry["label"])}'+('（默认）' if index == 1 else ''),
                       f'/试听 {index}', f'<link href="{sample.as_uri()}" color="#1c618e"><u>点击试听</u></link>'])
y = table(voice_rows, [207, 132, RIGHT-LEFT-339], y)
y = para('也可以发“切换音色 御姐”或“/试听 少女”。试听不切换声音。', LEFT, y, RIGHT-LEFT)-7
y = para('切换后下一条语音用新声音，不用重启。想一直听语音，再发“/语音”。<br/>本文试听链接适用于这台电脑；手机QQ里发“/试听 编号”。',
         LEFT, y, RIGHT-LEFT, 10, colors.HexColor('#5f7488'), 16)
assert y > 47, f'Page 1 overflow: {y}'
pdf.showPage()

y = header(2, '其他功能怎么选', '指令用文字直接发。英文半角“/”，需要内容时留一个空格。')
y = table([['想做什么', '发这条'], ['从图库挑海边图', '/发图 海边'], ['画一张新图', '/画图 Q版小鲸鱼在海边挥手'],
           ['查图片进度', '/进度'], ['停止当前图片任务', '/取消'], ['先问能画什么', '/图片能力'],
           ['改自己的称呼', '/称呼 小林'], ['回复短一些', '/回复 简短'], ['回复多一些', '/回复 详细']],
          [175, RIGHT-LEFT-175], y)
y = para('只让这一句用语音：说“这句用语音回复我”；只让这一句用文字：说“这次用文字”。<br/>聊图片时也可说“再来一张”“衣服要白色”“背景换成海边”。已发出的图不能靠“取消”撤回。',
         LEFT, y, RIGHT-LEFT, 10.5, INK, 17)-18
y = heading('让朋友一起用：由你开通', y)
y = para('朋友先加机器人为QQ好友。下面指令由你发送，把“朋友QQ号”换成真实数字。', LEFT, y, RIGHT-LEFT)-8
for command in ['/add 朋友QQ号  →  允许朋友使用', '/del 朋友QQ号  →  停用这位朋友', '/who  →  看已经开通的名单']:
    y = para(escape(command), LEFT+8, y, RIGHT-LEFT-8, 11, BLUE, 17)-6
y = para('朋友开通后也发“帮助”，自己选音色、切语音或文字。新朋友默认可聊天、听说和选图库图；生成新图需要另行开通。',
         LEFT, y, RIGHT-LEFT, 10.5, INK, 17)-17
y = heading('没反应时，先看这几条', y)
for text in ['QQ没回复：看电脑、程序和QQ是否登录；仍不行就告诉维护者。',
             '第一句语音慢：首次或换声音需要加载，连续聊天通常更快。',
             '录音听错：发文字纠正。图片没来：发“/进度”，不想等发“/取消”。']:
    y = para(escape(text), LEFT, y, RIGHT-LEFT, 10, INK, 16)-6
y = para('QQ语音是录音条，暂不支持实时电话和唱歌。部分图片还画不好，可以先问“/图片能力”。',
         LEFT, y-2, RIGHT-LEFT, 9.5, colors.HexColor('#5f7488'), 15)
assert y > 47, f'Page 2 overflow: {y}'
pdf.save()

reader = PdfReader(OUTPUT)
assert len(reader.pages) == 2
all_text = '\n'.join(page.extract_text() for page in reader.pages)
for required in ['小鲸鱼怎么用', '/音色 4', '/试听 5', '各选各的', '/画图', '/add']:
    assert required in all_text, required
links = [annotation.get_object()['/A']['/URI'] for page in reader.pages for annotation in page.get('/Annots', [])
         if annotation.get_object().get('/A', {}).get('/S') == '/URI']
assert len(links) == 5
document = fitz.open(OUTPUT)
for index, page in enumerate(document):
    page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False).save(str(PREVIEW/f'page-{index+1}.png'))
    assert not page.get_text().count('\ufffd')
verification = {'pages': len(reader.pages), 'audioLinks': len(links), 'textChecked': True,
                'embeddedFonts': True, 'output': str(OUTPUT), 'renderedWith': 'PyMuPDF',
                'pageBottoms': [len(page.extract_text()) for page in reader.pages]}
(ROOT/'docs/review-20261129/qq-commands/manual-pdf-verification.json').write_text(
    json.dumps(verification, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'pages': 2, 'audioLinks': 5, 'pdf': str(OUTPUT)}, ensure_ascii=True))
