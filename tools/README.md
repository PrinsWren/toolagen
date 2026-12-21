# Toolagen Modular Tools (`tools/`)

Every Toolagen tool lives in its own self-contained folder under `tools/<toolId>/`:

```text
tools/
  edging/       # index.js, edging.js, clock.js
  bounty/       # index.js, api.js
  muhelper/     # index.js, api.js
  giveaways/    # index.js, api.js
  employees/    # index.js, api.js, engine.js
  market/       # index.js, api.js, engine.js
  optimizer/    # index.js, api.js, engine.js
```

All tools are mounted dynamically by `js/app.js` from the single manifest `js/tools-registry.js`.
`index.html`, `js/app.js`, `js/warera-api.js`, and `scripts/build-offline.py` contain **no hardcoded tool lists** — adding, removing, promoting, or demoting a tool never requires rewriting the shell.

## Common Workflows

### Promote a tool from `dev` to `main`
```bash
git checkout main
git checkout dev -- tools/<toolId>
python3 scripts/manage-tool.py enable <toolId>
python3 scripts/build-offline.py
```

### Move a tool out of `main` (keep it in `dev` only)
```bash
git checkout main
python3 scripts/manage-tool.py disable <toolId>
git rm -rf tools/<toolId>   # optional — disabling already excludes it from UI & offline bundle
python3 scripts/build-offline.py
```

### List installed & enabled tools on the current branch
```bash
python3 scripts/manage-tool.py list
```
