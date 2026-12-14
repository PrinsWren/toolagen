#!/usr/bin/env python3
"""
Builds the standalone single-file offline bundle at dist/toolagen-offline.html.

Automatically discovers all ES modules by crawling `import` statements starting
from `js/app.js` (including every tool registered in `js/tools-registry.js`),
verifies 1:1 imports/exports and DOM ID integrity, and wraps each module in its
own isolated scope so tools can be added, removed, or moved between branches
without editing this script.
"""
import json
import pathlib
import posixpath
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
ENTRY_REL = 'js/app.js'

IMPORT_NAMED_RE = re.compile(
    r'^\s*import\s*\{([^}]+)\}\s*from\s*[\'"]([^\'"]+?)[\'"];?\s*$',
    flags=re.M,
)
IMPORT_DEFAULT_RE = re.compile(
    r'^\s*import\s+([A-Za-z0-9_$]+)\s+from\s*[\'"]([^\'"]+?)[\'"];?\s*$',
    flags=re.M,
)
EXPORT_DECL_RE = re.compile(
    r'^export\s+(async\s+function|function|const|let|class)\s+([A-Za-z0-9_$]+)',
    flags=re.M,
)
EXPORT_BLOCK_RE = re.compile(
    r'^export\s*\{([^}]+)\};?\s*$',
    flags=re.M,
)
EXPORT_DEFAULT_RE = re.compile(
    r'^export\s+default\b',
    flags=re.M,
)


def strip_query(spec: str) -> str:
    return spec.split('?', 1)[0].split('#', 1)[0]


def resolve_rel(from_rel: str, spec: str) -> str:
    clean = strip_query(spec)
    base_dir = posixpath.dirname(from_rel)
    joined = posixpath.normpath(posixpath.join(base_dir, clean))
    assert not joined.startswith('..'), f'{from_rel} imports outside repo: {spec}'
    return joined


def parse_exports(src: str) -> set:
    exps = set()
    for m in EXPORT_DECL_RE.finditer(src):
        exps.add(m.group(2))
    for m in EXPORT_BLOCK_RE.finditer(src):
        for part in m.group(1).split(','):
            part = part.strip()
            if not part:
                continue
            if ' as ' in part:
                exps.add(part.split(' as ', 1)[1].strip())
            else:
                exps.add(part)
    if EXPORT_DEFAULT_RE.search(src):
        exps.add('default')
    return exps


def parse_imports(from_rel: str, src: str):
    imports = []
    for m in IMPORT_NAMED_RE.finditer(src):
        target = resolve_rel(from_rel, m.group(2))
        names = []
        for part in m.group(1).split(','):
            part = part.strip()
            if not part:
                continue
            if ' as ' in part:
                orig, alias = [x.strip() for x in part.split(' as ', 1)]
                names.append((orig, alias))
            else:
                names.append((part, part))
        imports.append(('named', target, names))
    for m in IMPORT_DEFAULT_RE.finditer(src):
        target = resolve_rel(from_rel, m.group(2))
        imports.append(('default', target, [(m.group(1), m.group(1))]))
    return imports


def discover_modules(entry_rel: str):
    visited = set()
    order = []
    sources = {}

    def visit(rel: str):
        if rel in visited:
            return
        visited.add(rel)
        path = ROOT / rel
        assert path.exists(), f'Imported module not found: {rel}'
        src = path.read_text(encoding='utf-8')
        sources[rel] = src
        for _, target, _ in parse_imports(rel, src):
            visit(target)
        order.append(rel)

    visit(entry_rel)
    return order, sources


def transform_module(rel: str, src: str) -> str:
    exported_pairs = []

    def repl_named_import(m):
        target = resolve_rel(rel, m.group(2))
        bindings = []
        for part in m.group(1).split(','):
            part = part.strip()
            if not part:
                continue
            if ' as ' in part:
                orig, alias = [x.strip() for x in part.split(' as ', 1)]
                bindings.append(f'{orig}: {alias}')
            else:
                bindings.append(part)
        return f'const {{ {", ".join(bindings)} }} = __require({json.dumps(target)});'

    def repl_default_import(m):
        target = resolve_rel(rel, m.group(2))
        ident = m.group(1)
        return f'const {ident} = __require({json.dumps(target)}).default;'

    def repl_export_decl(m):
        kind, ident = m.group(1), m.group(2)
        exported_pairs.append((ident, ident))
        return f'{kind} {ident}'

    def repl_export_block(m):
        for part in m.group(1).split(','):
            part = part.strip()
            if not part:
                continue
            if ' as ' in part:
                local, exp_name = [x.strip() for x in part.split(' as ', 1)]
                exported_pairs.append((exp_name, local))
            else:
                exported_pairs.append((part, part))
        return ''

    out = IMPORT_NAMED_RE.sub(repl_named_import, src)
    out = IMPORT_DEFAULT_RE.sub(repl_default_import, out)
    out = EXPORT_DECL_RE.sub(repl_export_decl, out)
    out = EXPORT_BLOCK_RE.sub(repl_export_block, out)
    out = EXPORT_DEFAULT_RE.sub('__exports.default =', out)

    if exported_pairs:
        tail = '\n'.join(f'__exports[{json.dumps(exp)}] = {local};' for exp, local in exported_pairs)
        out = f'{out.rstrip()}\n\n{tail}\n'
    return out


def main():
    index_html = (ROOT / 'index.html').read_text(encoding='utf-8')
    styles_css = (ROOT / 'css' / 'styles.css').read_text(encoding='utf-8')

    module_order, sources = discover_modules(ENTRY_REL)
    print(f'✓ Auto-discovered {len(module_order)} ES modules from {ENTRY_REL}:')
    for rel in module_order:
        print(f'    - {rel}')

    # 1. Verify ES module imports & exports match 1:1
    exports_by_mod = {rel: parse_exports(src) for rel, src in sources.items()}
    for rel, src in sources.items():
        for kind, target, names in parse_imports(rel, src):
            assert target in exports_by_mod, f'{rel} imports unknown module {target}'
            if kind == 'default':
                assert 'default' in exports_by_mod[target], f'{rel} imports missing default export from {target}'
            else:
                missing = [orig for orig, _ in names if orig not in exports_by_mod[target]]
                assert not missing, f'{rel} imports missing symbols {missing} from {target}'
    print('✓ All ES module imports & exports match 1:1')

    # 2. Verify all DOM IDs queried across index.html + all registered tool templates exist
    all_html_ids = set(re.findall(r'\bid="([^"]+)"', index_html))
    for rel, src in sources.items():
        if rel.startswith('tools/') and rel.endswith('/index.js'):
            all_html_ids.update(re.findall(r'\bid="([^"]+)"', src))

    total_queried = 0
    missing_ids = []
    for rel, src in sources.items():
        for dom_id in re.findall(r'getElementById\([\'"]([^\'"]+)[\'"]\)', src):
            total_queried += 1
            if dom_id not in all_html_ids:
                missing_ids.append(f'{rel}: #{dom_id}')
    assert not missing_ids, f'Missing DOM IDs: {missing_ids}'
    print(f'✓ All {total_queried} DOM IDs referenced across shell & tool modules exist')

    # 3. Bundle into isolated per-module scopes (zero cross-tool top-level collisions)
    parts = [
        '(function () {',
        '  const __modules = {};',
        '  const __cache = {};',
        '  function __require(id) {',
        '    if (__cache[id]) return __cache[id].exports;',
        '    const fn = __modules[id];',
        '    if (!fn) throw new Error("Missing bundled module: " + id);',
        '    const mod = { exports: {} };',
        '    __cache[id] = mod;',
        '    fn(mod.exports, __require);',
        '    return mod.exports;',
        '  }',
    ]
    for rel in module_order:
        transformed = transform_module(rel, sources[rel]).strip()
        parts.append(
            f'\n  // === {rel} ===\n'
            f'  __modules[{json.dumps(rel)}] = function (__exports, __require) {{\n'
            f'{transformed}\n'
            f'  }};'
        )
    parts.append(f'\n  __require({json.dumps(ENTRY_REL)});\n}})();')
    bundled_js = '\n'.join(parts).replace('</script>', '<\\/script>')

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


if __name__ == '__main__':
    main()
