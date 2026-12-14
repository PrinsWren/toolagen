#!/usr/bin/env python3
"""
Manage Toolagen's modular tools registry (`js/tools-registry.js`).

Usage:
  python3 scripts/manage-tool.py list
  python3 scripts/manage-tool.py enable <toolId>
  python3 scripts/manage-tool.py disable <toolId>
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOOLS_DIR = ROOT / 'tools'
REGISTRY_PATH = ROOT / 'js' / 'tools-registry.js'

IMPORT_RE = re.compile(
    r"^import\s+([A-Za-z0-9_$]+)\s+from\s+'\.\./tools/([A-Za-z0-9_-]+)/index\.js([^']*)';\s*$",
    flags=re.M,
)


def parse_registry():
    src = REGISTRY_PATH.read_text(encoding='utf-8')
    imports = []
    version_query = ''
    for m in IMPORT_RE.finditer(src):
        ident, tool_id, query = m.group(1), m.group(2), m.group(3)
        imports.append((tool_id, ident))
        if query and not version_query:
            version_query = query
    return imports, version_query


def write_registry(tool_ids, version_query):
    import_lines = [
        f"import {tid}Tool from '../tools/{tid}/index.js{version_query}';"
        for tid in tool_ids
    ]
    array_lines = [f'  {tid}Tool,' for tid in tool_ids]
    content = (
        "/**\n"
        " * Toolagen — Enabled Tools Registry\n"
        " *\n"
        " * This is the ONLY file you need to edit to enable, disable, or reorder tools\n"
        " * on a branch (e.g. promoting a tool from `dev` to `main`, or keeping an\n"
        " * experimental tool on `dev` only).\n"
        " *\n"
        " * You can also manage this file via:\n"
        " *   python3 scripts/manage-tool.py list\n"
        " *   python3 scripts/manage-tool.py enable <toolId>\n"
        " *   python3 scripts/manage-tool.py disable <toolId>\n"
        " */\n\n"
        + '\n'.join(import_lines)
        + "\n\nexport const REGISTERED_TOOLS = [\n"
        + '\n'.join(array_lines)
        + "\n];\n"
    )
    REGISTRY_PATH.write_text(content, encoding='utf-8')


def list_disk_tools():
    if not TOOLS_DIR.exists():
        return []
    return sorted(
        p.name for p in TOOLS_DIR.iterdir()
        if p.is_dir() and (p / 'index.js').exists()
    )


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ('list', 'enable', 'disable'):
        print(__doc__.strip())
        sys.exit(1)

    cmd = sys.argv[1]
    imports, version_query = parse_registry()
    enabled_ids = [tid for tid, _ in imports]
    disk_ids = list_disk_tools()

    if cmd == 'list':
        print('Enabled tools (in display order):')
        for idx, tid in enumerate(enabled_ids, 1):
            exists = '' if tid in disk_ids else ' [MISSING FOLDER]'
            print(f'  {idx}. {tid}{exists}')
        disabled = [tid for tid in disk_ids if tid not in enabled_ids]
        if disabled:
            print('\nPresent on disk but disabled in js/tools-registry.js:')
            for tid in disabled:
                print(f'  - {tid}')
        return

    if len(sys.argv) < 3:
        print(f'Error: specify a toolId to {cmd}.')
        sys.exit(1)

    target = sys.argv[2].strip()
    if cmd == 'enable':
        if target not in disk_ids:
            print(f'Error: tools/{target}/index.js does not exist.')
            sys.exit(1)
        if target in enabled_ids:
            print(f'Tool "{target}" is already enabled.')
            return
        enabled_ids.append(target)
        write_registry(enabled_ids, version_query)
        print(f'✓ Enabled "{target}" in js/tools-registry.js. Run `python3 scripts/build-offline.py` to update the offline bundle.')
    elif cmd == 'disable':
        if target not in enabled_ids:
            print(f'Tool "{target}" is not currently enabled.')
            return
        enabled_ids = [tid for tid in enabled_ids if tid != target]
        write_registry(enabled_ids, version_query)
        print(f'✓ Disabled "{target}" in js/tools-registry.js. Run `python3 scripts/build-offline.py` to update the offline bundle.')


if __name__ == '__main__':
    main()
