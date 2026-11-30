#!/usr/bin/env python3
"""ينقل لوحة تصميم (docs/design/boards/X.dc.html) إلى عرض React وملف أنماط.

الاستعمال:
  python3 tools/board-to-view.py <Board> <ComponentName> <page-class> <out.tsx> <out.css>

الناتج نقطة بداية تُعدَّل باليد بعدها (روابط، أقسام مؤجلة...). الهيكل والأصناف والنصوص من اللوحة،
والقيم والأفعال تأتي من كائن vm بنفس أسماء منطق اللوحة (renderVals).
"""
import re
import sys

board, comp, pg, out, cssout = sys.argv[1:6]
s = open(f'docs/design/boards/{board}.dc.html', encoding='utf-8').read()

# ── الأنماط: بدون طبقة DS وبدون هيكل الصفحة العام (موجودان في web/src/styles)
css = re.search(r'<style>(.*?)</style>', s, re.S).group(1)
css = re.sub(r'/\*DS:start.*?/\*DS:end\*/', '', css, flags=re.S)
drop = re.compile(r'^(body|a\{|a:hover|\.app\{|\.side\{|\.brand|\.nav[\.\{: ]|\.tag\{|\.sec\{|\.main\{|\.acc\{|\.acc:last-child)')
lines = [l for l in css.split('\n') if l.strip() and not drop.match(l.strip())]
header = (f"/* منقولة من لوحة {board}.dc.html كما هي، داخل طبقة board.\n"
          "   حُذفت قاعدة .acc القديمة غير المستعملة في اللوحات لأنها تكسر محاذاة الزر .btn.acc. */\n")
open(cssout, 'w', encoding='utf-8').write(header + "@layer board {\n." + pg + " {\n" + '\n'.join(lines) + "\n}\n}\n")

# ── الهيكل: <main> وما بعده من نوافذ
body = re.search(r'<x-dc>(.*)</x-dc>', s, re.S).group(1)
main = re.search(r'<main.*?</main>', body, re.S).group(0)
after = body[body.index('</main>') + len('</main>'):]
after = re.sub(r'^\s*</div>', '', after, count=1).strip()
m = main + '\n' + after
loopvars = set(re.findall(r'<sc-for[^>]*as="(\w+)"', m))


def style(mo):
    kv = []
    for p in [p for p in mo.group(1).split(';') if p.strip()]:
        k, v = p.split(':', 1)
        k = k.strip()
        key = f"['{k}' as any]" if k.startswith('--') else re.sub(r'-([a-z])', lambda x: x.group(1).upper(), k)
        v = v.strip().replace("'", "\\'")
        kv.append(f"{key}: '{v}'")
    return ' style={{ ' + ', '.join(kv) + ' }}'


m = re.sub(r'\shint-placeholder-[a-z]+="[^"]*"', '', m)
for a, b in [('stroke-width', 'strokeWidth'), ('stroke-linecap', 'strokeLinecap'), ('stroke-linejoin', 'strokeLinejoin'),
             (' class=', ' className='), (' for=', ' htmlFor='), ('autocomplete', 'autoComplete'),
             ('inputmode', 'inputMode'), ('readonly', 'readOnly'), ('spellcheck="false"', 'spellCheck={false}')]:
    m = m.replace(a, b)
m = re.sub(r'colspan="(\d+)"', r'colSpan={\1}', m)
m = re.sub(r'="\{\{\s*([^}]*?)\s*\}\}"', r'={\1}', m)
m = re.sub(r'\{\{\s*([^}]*?)\s*\}\}', r'{\1}', m)
names = set(re.findall(r'\{\s*([A-Za-z_]\w*)', m)) | set(re.findall(r'=\{([A-Za-z_]\w*)', m))
names -= loopvars
names -= {'true', 'false', 'null'}
m = re.sub(r'\sstyle="([^"{]*)"', style, m)
m = re.sub(r'<sc-if value=\{([^}]*)\}>', r'{\1 && (<>', m)
m = m.replace('</sc-if>', '</>)}')
m = re.sub(r'<sc-for list=\{([^}]*)\} as="(\w+)">', r'{\1.map((\2: any, \2_i: number) => (<Fragment key={\2_i}>', m)
m = m.replace('</sc-for>', '</Fragment>))}')
m = re.sub(r'<(input|br|img)([^>]*?)/?>', r'<\1\2 />', m)
m = re.sub(r'<!--(.*?)-->', r'{/*\1*/}', m, flags=re.S)

head = f"""/* eslint-disable @typescript-eslint/no-explicit-any */
import {{ Fragment }} from 'react';
import {{ Link }} from 'react-router-dom';

/** العرض منقول من لوحة {board}.dc.html (الهيكل والأصناف والنصوص)، وقيمه وأفعاله من منطق الصفحة. */
export function {comp}({{ vm }}: {{ vm: any }}) {{
  const {{ {', '.join(sorted(names))} }} = vm;
  return (
    <div className="{pg}" style={{{{ display: 'contents' }}}}>
"""
open(out, 'w', encoding='utf-8').write(head + m + "\n    </div>\n  );\n}\n")
print(board, len(m), sorted(names))
