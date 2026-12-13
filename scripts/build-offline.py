#!/usr/bin/env python3
"""
Builds the standalone single-file offline bundle at dist/toolagen-offline.html
and verifies ES module imports/exports, DOM IDs, and top-level scope integrity.
"""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
index_html = (ROOT / 'index.html').read_text(encoding='utf-8')
styles_css = (ROOT / 'css' / 'styles.css').read_text(encoding='utf-8')

MODULE_ORDER = ['native-bridge.js', 'warera-api.js', 'edging.js', 'clock.js', 'employees.js', 'app.js']

# 1. Verify ES module imports & exports match 1:1
exports_by_mod = {}
for mod_name in MODULE_ORDER:
    src = (ROOT / 'js' / mod_name).read_text(encoding='utf-8')
    exps = set(
        re.findall(
            r'^\s*export\s+(?:async\s+function|function|const|let|class)\s+([A-Za-z0-9_$]+)',
            src,
            flags=re.M,
        )
    )
    for block in re.findall(r'^\s*export\s*\{([^}]+)\}', src, flags=re.M):
        for part in block.split(','):
            part = part.strip()
            if part:
                exps.add(part.split()[-1])
    exports_by_mod[mod_name] = exps

for mod_name in MODULE_ORDER:
    src = (ROOT / 'js' / mod_name).read_text(encoding='utf-8')
    for m in re.finditer(
        r'import\s*\{([^}]+)\}\s*from\s*[\'"]\.\/([A-Za-z0-9_.-]+?)(?:\?[^\'"]*)?[\'"]',
        src,
    ):
        names = [p.strip().split(' as ')[0].strip() for p in m.group(1).split(',') if p.strip()]
        target = m.group(2)
        assert target in exports_by_mod, f'{mod_name} imports unknown module {target}'
        missing = [n for n in names if n not in exports_by_mod[target]]
        assert not missing, f'{mod_name} imports missing symbols {missing} from {target}'
print('✓ All ES module imports & exports match 1:1')

# 2. Verify all DOM IDs queried in app.js exist in index.html
html_ids = set(re.findall(r'\bid="([^"]+)"', index_html))
app_src = (ROOT / 'js' / 'app.js').read_text(encoding='utf-8')
queried_ids = re.findall(r'getElementById\([\'"]([^\'"]+)[\'"]\)', app_src)
missing_ids = [i for i in queried_ids if i not in html_ids]
assert not missing_ids, f'Missing DOM IDs in index.html: {missing_ids}'
print(f'✓ All {len(queried_ids)} DOM IDs referenced in app.js exist in index.html')

# 3. Strip ESM syntax & check for duplicate top-level declarations across the IIFE
def strip_esm(src: str) -> str:
    src = re.sub(r'^\s*import\s+[\s\S]*?from\s+[\'"][^\'"]+[\'"];\s*$', '', src, flags=re.M)
    src = re.sub(r'^\s*export\s+(async\s+function|function|const|let|class)\b', r'\1', src, flags=re.M)
    src = re.sub(r'^\s*export\s*\{[\s\S]*?\};\s*$', '', src, flags=re.M)
    return src


seen_top_decls = {}
bundled_parts = ['(function () {']
for mod_name in MODULE_ORDER:
    raw = (ROOT / 'js' / mod_name).read_text(encoding='utf-8')
    if mod_name == 'employees.js':
        raw = re.sub(r'\bconst clamp =', 'const empClamp =', raw)
        raw = re.sub(r'\bclamp\(', 'empClamp(', raw)
    cleaned = strip_esm(raw).strip()

    for m in re.finditer(r'^(?:async\s+function|function|const|let|class)\s+([A-Za-z0-9_$]+)', cleaned, flags=re.M):
        ident = m.group(1)
        if ident in seen_top_decls:
            raise AssertionError(
                f'Duplicate top-level declaration "{ident}" in {mod_name} and {seen_top_decls[ident]}'
            )
        seen_top_decls[ident] = mod_name

    bundled_parts.append(f'// === {mod_name} ===\n{cleaned}\n')

bundled_parts.append('})();')
bundled_js = '\n'.join(bundled_parts)
print(f'✓ Checked {len(seen_top_decls)} top-level declarations across {len(MODULE_ORDER)} modules: 0 collisions')

# 4. Write dist/toolagen-offline.html
dist_dir = ROOT / 'dist'
dist_dir.mkdir(exist_ok=True)
local_html = re.sub(
    r'<link rel="stylesheet" href="\./css/styles\.css[^"]*" />',
    lambda _: f'<style>\n{styles_css}\n  </style>',
    index_html,
    count=1,
)
local_html = re.sub(
    r'<script type="module" src="\./js/app\.js[^"]*"></script>',
    lambda _: f'<script>\n{bundled_js}\n  </script>',
    local_html,
    count=1,
)
assert '<link rel="stylesheet"' not in local_html
assert 'src="./js/app.js' not in local_html
out_file = dist_dir / 'toolagen-offline.html'
out_file.write_text(local_html, encoding='utf-8')
print(f'✓ Built {out_file.relative_to(ROOT)} ({len(local_html)} bytes)')
