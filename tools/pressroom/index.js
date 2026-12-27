/**
 * Toolagen — Pressroom (WarEra Newspaper Article Studio)
 *
 * A clean WYSIWYG + HTML article editor built specifically for WarEra's TipTap
 * newspaper editor: saved local drafts, one-click WarEra templates, rich text
 * formatting (headings, colors, highlights, lists, images, links, collapsible
 * spoilers/FAQ), live preview, and one-click rich-text copy straight into game.
 */

const STORAGE_KEY = 'toolagen_pressroom_drafts_v1';

const COLOR_SWATCHES = [
  { label: 'Emerald', hex: '#22c55e' },
  { label: 'Gold', hex: '#eab308' },
  { label: 'Sky', hex: '#38bdf8' },
  { label: 'Crimson', hex: '#ef4444' },
  { label: 'Violet', hex: '#a78bfa' },
  { label: 'Muted', hex: '#9ca3af' },
];

const QUICK_EMOJIS = ['⚔️', '🛡️', '💰', '📦', '🏆', '🔥', '📢', '🎁', '💊', '🐟', '⚙️', '📈'];

const TEMPLATES = {
  giveaway: {
    name: '🎁 Giveaway Post',
    title: '🎁 Community Giveaway — Win Prizes!',
    html: `<h2>🎁 Community Giveaway</h2>
<p>Welcome everyone! We're giving back to the community with a fresh giveaway. Read the rules below to enter.</p>
<hr />
<h3>🏆 Prize Pool</h3>
<ul>
  <li><strong>1st Place:</strong> 50 cc + 1× Equipment Case</li>
  <li><strong>2nd Place:</strong> 25 cc</li>
  <li><strong>3rd Place:</strong> 10× Steak</li>
</ul>
<h3>📌 How to Enter</h3>
<ol>
  <li>Like this article</li>
  <li>Comment your in-game username below</li>
  <li>Bonus entry: share with your MU</li>
</ol>
<details><summary><strong>FAQ &amp; Rules (click to expand)</strong></summary><p>Winners are picked randomly after the deadline. One entry per player. Rewards are delivered in-game within 24 hours.</p></details>
<p><strong>Deadline:</strong> Sunday at 20:00 UTC — good luck! 🔥</p>`,
  },
  recruit: {
    name: '⚔️ MU Recruitment',
    title: '⚔️ Now Recruiting — Join Our Military Unit!',
    html: `<h2>⚔️ Join Our Military Unit</h2>
<p>Looking for an active, coordinated MU with real bounty contracts and daily teamwork? <strong>We're recruiting!</strong></p>
<hr />
<h3>🛡️ What We Offer</h3>
<ul>
  <li>Active mercenary contracts &amp; bounty sharing</li>
  <li>Daily war briefings &amp; coordinated strikes</li>
  <li>Friendly community helping new &amp; veteran fighters</li>
</ul>
<h3>📋 Requirements</h3>
<ul>
  <li>Active daily (even casual players welcome!)</li>
  <li>Follow MU battle orders during priority fronts</li>
  <li>Positive attitude</li>
</ul>
<details><summary><strong>How to Apply</strong></summary><p>Send a message in-game or join our MU page directly. Mention your level and playstyle (Fighter / Eco / Hybrid).</p></details>`,
  },
  warbrief: {
    name: '📢 War Briefing',
    title: '📢 Daily War Briefing & Battle Orders',
    html: `<h2>📢 Daily War Briefing</h2>
<p><strong>Status:</strong> <span style="color:#ef4444;">Active Front</span> · Updated daily</p>
<hr />
<h3>🎯 Priority Fronts</h3>
<ol>
  <li><strong>Primary Target:</strong> [Region Name] — Fight for [Country]</li>
  <li><strong>Secondary Hold:</strong> [Region Name] — Defend if gap drops below 100k</li>
</ol>
<h3>⚡ Prep Checklist</h3>
<ul>
  <li>💊 Pop Pill before heavy burst</li>
  <li>🐟 Keep Food topped for regen edging</li>
  <li>⚙️ Check ammo stock before round close</li>
</ul>
<p><em>Save your final burst for close-round swings!</em> ⚔️</p>`,
  },
  manifesto: {
    name: '🏛️ Election Manifesto',
    title: '🏛️ Platform & Vision — Vote for Progress',
    html: `<h2>🏛️ My Platform for Our Nation</h2>
<p>Together we can build a stronger economy, smarter wars, and a more active community.</p>
<hr />
<h3>📈 Core Pillars</h3>
<ul>
  <li><strong>Economy First:</strong> Fair, predictable tax policy supporting local companies</li>
  <li><strong>Strategic Defense:</strong> Funded bounties on priority borders</li>
  <li><strong>Transparency:</strong> Weekly treasury &amp; progress updates</li>
</ul>
<p>Thank you for reading — <strong>cast your vote and drop questions in the comments!</strong></p>`,
  },
  market: {
    name: '📊 Market Report',
    title: '📊 Weekly Market & Economy Report',
    html: `<h2>📊 Weekly Market Report</h2>
<p>Quick breakdown of where production points (PP) and orderbooks stand this week.</p>
<hr />
<h3>🔥 Top Movers</h3>
<ul>
  <li><strong>Rising:</strong> [Item] — up X% on steady buy depth</li>
  <li><strong>Cooling:</strong> [Item] — avoid switching blindly until spread settles</li>
</ul>
<h3>💡 Takeaway</h3>
<p>Always compare <em>instant bid/ask</em> prices rather than trailing averages before paying the 5 cc switch fee.</p>`,
  },
};

const PR_ALLOWED_TAGS = new Set([
  'p', 'br', 'h1', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'del',
  'mark', 'span', 'ul', 'ol', 'li', 'blockquote', 'hr', 'a', 'img', 'details',
  'summary', 'code', 'pre',
]);
const PR_ALLOWED_STYLES = new Set(['color', 'background-color', 'text-align', 'max-width', 'border-radius']);

function isSafeUrl(val) {
  const cleaned = String(val || '').replace(/[\u0000-\u001F\u007F\s]+/g, '');
  return /^(https?:|mailto:)/i.test(cleaned);
}

function sanitizeInlineStyle(rawStyle) {
  const kept = [];
  for (const decl of String(rawStyle || '').split(';')) {
    const idx = decl.indexOf(':');
    if (idx <= 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (!PR_ALLOWED_STYLES.has(prop) || !val) continue;
    if (/expression|url\s*\(|javascript:|behavior|@import/i.test(val)) continue;
    kept.push(`${prop}: ${val}`);
  }
  return kept.join('; ');
}

function sanitizeHtml(rawHtml) {
  const doc = new DOMParser().parseFromString(String(rawHtml || ''), 'text/html');
  const walk = (parent) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.COMMENT_NODE) {
        node.remove();
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = node.tagName.toLowerCase();
      if (!PR_ALLOWED_TAGS.has(tag)) {
        if (['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'meta', 'base', 'link', 'template'].includes(tag)) {
          node.remove();
        } else {
          walk(node);
          while (node.firstChild) parent.insertBefore(node.firstChild, node);
          node.remove();
        }
        continue;
      }
      for (const attr of Array.from(node.attributes)) {
        const name = attr.name.toLowerCase();
        const val = String(attr.value || '');
        if (name === 'style') {
          const cleanStyle = sanitizeInlineStyle(val);
          if (cleanStyle) node.setAttribute('style', cleanStyle);
          else node.removeAttribute('style');
        } else if (tag === 'a' && name === 'href') {
          if (!isSafeUrl(val)) node.removeAttribute('href');
        } else if (tag === 'a' && (name === 'target' || name === 'rel')) {
          continue;
        } else if (tag === 'img' && name === 'src') {
          if (!isSafeUrl(val)) node.removeAttribute('src');
        } else if (tag === 'img' && name === 'alt') {
          continue;
        } else if (tag === 'details' && name === 'open') {
          continue;
        } else {
          node.removeAttribute(attr.name);
        }
      }
      if (tag === 'a' && node.getAttribute('target') === '_blank') {
        node.setAttribute('rel', 'noopener noreferrer');
      }
      walk(node);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

function makeDraftId() {
  return `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const templateHtml = `
      <div class="pr-studio" id="pr-studio">
        <!-- Drafts Sidebar -->
        <aside class="panel pr-sidebar" id="pr-sidebar" aria-label="Saved drafts">
          <div class="pr-sidebar-head">
            <h3 class="panel-title">Drafts</h3>
            <button type="button" class="btn btn-primary pr-new-btn" id="btn-pr-new">+ New</button>
          </div>
          <input type="search" id="pr-draft-search" class="pr-search-input" placeholder="Search drafts…" aria-label="Search drafts" />
          <div class="pr-draft-list" id="pr-draft-list"></div>

          <div class="pr-templates-box">
            <span class="pr-section-label">One-Click Templates</span>
            <div class="pr-template-btns" id="pr-template-btns">
              ${Object.entries(TEMPLATES)
                .map(([key, tpl]) => `<button type="button" class="btn btn-ghost pr-tpl-btn" data-pr-tpl="${key}">${tpl.name}</button>`)
                .join('')}
            </div>
          </div>
        </aside>

        <!-- Main Editor / Preview Workspace -->
        <section class="panel pr-main" aria-label="Article editor workspace">
          <div class="pr-title-row">
            <input type="text" id="pr-title-input" class="pr-title-input" placeholder="Article headline…" aria-label="Article headline" />
            <div class="pr-view-tabs" id="pr-view-tabs" role="tablist" aria-label="Editor view mode">
              <button type="button" class="btn btn-ghost pr-view-btn is-active" data-pr-view="split" role="tab" aria-selected="true">Split</button>
              <button type="button" class="btn btn-ghost pr-view-btn" data-pr-view="write" role="tab" aria-selected="false">Write</button>
              <button type="button" class="btn btn-ghost pr-view-btn" data-pr-view="preview" role="tab" aria-selected="false">Preview</button>
              <button type="button" class="btn btn-ghost pr-view-btn" data-pr-view="html" role="tab" aria-selected="false">HTML</button>
            </div>
          </div>

          <!-- Rich Formatting Toolbar -->
          <div class="pr-toolbar" id="pr-toolbar" role="toolbar" aria-label="Formatting toolbar">
            <div class="pr-tb-group">
              <button type="button" class="pr-tb-btn" data-pr-block="h2" title="Heading 2">H2</button>
              <button type="button" class="pr-tb-btn" data-pr-block="h3" title="Heading 3">H3</button>
              <button type="button" class="pr-tb-btn" data-pr-block="p" title="Paragraph">P</button>
            </div>
            <div class="pr-tb-group">
              <button type="button" class="pr-tb-btn" data-pr-cmd="bold" title="Bold (Ctrl+B)"><strong>B</strong></button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="italic" title="Italic (Ctrl+I)"><em>I</em></button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="underline" title="Underline (Ctrl+U)"><u>U</u></button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="strikeThrough" title="Strikethrough"><s>S</s></button>
              <button type="button" class="pr-tb-btn" data-pr-insert="mark" title="Highlight text">Mark</button>
            </div>
            <div class="pr-tb-group">
              ${COLOR_SWATCHES.map(
                (sw) => `<button type="button" class="pr-color-dot" data-pr-color="${sw.hex}" style="background:${sw.hex};" title="Text color: ${sw.label}" aria-label="Text color ${sw.label}"></button>`
              ).join('')}
              <button type="button" class="pr-tb-btn" data-pr-cmd="removeFormat" title="Clear formatting">Tx</button>
            </div>
            <div class="pr-tb-group">
              <button type="button" class="pr-tb-btn" data-pr-cmd="insertUnorderedList" title="Bullet list">• List</button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="insertOrderedList" title="Numbered list">1. List</button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="justifyLeft" title="Align left">L</button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="justifyCenter" title="Align center">C</button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="justifyRight" title="Align right">R</button>
            </div>
            <div class="pr-tb-group">
              <button type="button" class="pr-tb-btn" data-pr-insert="hr" title="Horizontal divider">―</button>
              <button type="button" class="pr-tb-btn" data-pr-insert="details" title="Collapsible spoiler / FAQ">▸ Spoiler</button>
              <button type="button" class="pr-tb-btn" data-pr-insert="link" title="Insert link">Link</button>
              <button type="button" class="pr-tb-btn" data-pr-insert="img" title="Insert image URL">Image</button>
            </div>
            <div class="pr-tb-group">
              <button type="button" class="pr-tb-btn" data-pr-cmd="undo" title="Undo">↩</button>
              <button type="button" class="pr-tb-btn" data-pr-cmd="redo" title="Redo">↪</button>
            </div>
          </div>

          <div class="pr-emoji-strip" id="pr-emoji-strip" aria-label="Quick icons">
            ${QUICK_EMOJIS.map((em) => `<button type="button" class="pr-emoji-btn" data-pr-emoji="${em}" title="Insert ${em}">${em}</button>`).join('')}
          </div>

          <!-- Inline Link / Image Insert Bar (better UX than ugly window.prompt) -->
          <form class="pr-insert-bar" id="pr-insert-bar" hidden autocomplete="off">
            <span class="pr-insert-label" id="pr-insert-label">Insert URL</span>
            <input type="url" id="pr-insert-url" class="pr-search-input" placeholder="https://…" required />
            <input type="text" id="pr-insert-text" class="pr-search-input" placeholder="Link label (optional)" />
            <button type="submit" class="btn btn-primary">Insert</button>
            <button type="button" class="btn btn-ghost" id="btn-pr-insert-cancel">Cancel</button>
          </form>

          <!-- Editor / Preview Panes -->
          <div class="pr-panes is-split" id="pr-panes">
            <div class="pr-editor-wrap" id="pr-editor-wrap">
              <div class="pr-pane-label">Editor</div>
              <div id="pr-editor" class="pr-editor" contenteditable="true" spellcheck="true" aria-label="Article content editor"></div>
            </div>
            <div class="pr-html-wrap" id="pr-html-wrap" hidden>
              <div class="pr-pane-label">HTML Source (WarEra TipTap compatible)</div>
              <textarea id="pr-html-source" class="pr-html-source mono" spellcheck="false" aria-label="HTML source"></textarea>
            </div>
            <div class="pr-preview-wrap" id="pr-preview-wrap">
              <div class="pr-pane-label">Live WarEra Preview</div>
              <article class="pr-preview" id="pr-preview"></article>
            </div>
          </div>

          <!-- Footer Status & Export Bar -->
          <div class="pr-footer">
            <div class="pr-stats mono" id="pr-stats">0 words · 0 chars · ~1 min read · Saved</div>
            <div class="pr-export-btns">
              <button type="button" class="btn btn-ghost" id="btn-pr-copy-html">Copy HTML</button>
              <button type="button" class="btn btn-ghost" id="btn-pr-download">Download .html</button>
              <button type="button" class="btn btn-primary" id="btn-pr-copy-rich">Copy for WarEra (Rich Text)</button>
            </div>
          </div>
        </section>
      </div>
`;

export default {
  id: 'pressroom',
  name: 'Pressroom',
  shortName: 'Pressroom',
  pageTitle: 'Toolagen — Pressroom Article Studio',
  category: 'utility',
  homeTag: 'Newspaper Studio',
  description:
    'Draft better WarEra newspaper articles with local drafts, one-click templates, TipTap-ready formatting, collapsible spoilers, live preview, and rich-text paste straight into game.',
  homeCta: 'Open studio →',
  usesPlayerBar: false,
  supportsManualOverride: false,
  supportsDemoMode: false,
  supportsNotifications: false,
  templateHtml,

  create(host) {
    const els = {
      draftSearch: document.getElementById('pr-draft-search'),
      draftList: document.getElementById('pr-draft-list'),
      newBtn: document.getElementById('btn-pr-new'),
      tplBtns: document.getElementById('pr-template-btns'),
      titleInput: document.getElementById('pr-title-input'),
      viewTabs: document.getElementById('pr-view-tabs'),
      toolbar: document.getElementById('pr-toolbar'),
      emojiStrip: document.getElementById('pr-emoji-strip'),
      insertBar: document.getElementById('pr-insert-bar'),
      insertLabel: document.getElementById('pr-insert-label'),
      insertUrl: document.getElementById('pr-insert-url'),
      insertText: document.getElementById('pr-insert-text'),
      insertCancel: document.getElementById('btn-pr-insert-cancel'),
      panes: document.getElementById('pr-panes'),
      editorWrap: document.getElementById('pr-editor-wrap'),
      editor: document.getElementById('pr-editor'),
      htmlWrap: document.getElementById('pr-html-wrap'),
      htmlSource: document.getElementById('pr-html-source'),
      previewWrap: document.getElementById('pr-preview-wrap'),
      preview: document.getElementById('pr-preview'),
      stats: document.getElementById('pr-stats'),
      copyHtmlBtn: document.getElementById('btn-pr-copy-html'),
      downloadBtn: document.getElementById('btn-pr-download'),
      copyRichBtn: document.getElementById('btn-pr-copy-rich'),
    };

    const st = {
      drafts: [],
      activeId: '',
      viewMode: 'split',
      search: '',
      insertMode: 'link',
      savedRange: null,
      saveLabel: 'Saved',
    };

    function loadDrafts() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (Array.isArray(raw) && raw.length > 0) {
          st.drafts = raw.filter((d) => d && d.id);
        }
      } catch (_) {}
      if (st.drafts.length === 0) {
        st.drafts = [
          {
            id: makeDraftId(),
            title: TEMPLATES.giveaway.title,
            html: TEMPLATES.giveaway.html,
            updatedAt: Date.now(),
          },
        ];
      }
      st.activeId = st.drafts[0].id;
    }

    function saveDrafts() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(st.drafts));
        st.saveLabel = `Saved ${host.ui.fmtHHMM(Date.now())}`;
      } catch (_) {
        st.saveLabel = 'Save failed (storage full)';
      }
      updateStats();
    }

    function getActiveDraft() {
      return st.drafts.find((d) => d.id === st.activeId) || st.drafts[0] || null;
    }

    function updateStats() {
      if (!els.stats || !els.editor) return;
      const rawText = typeof els.editor.innerText === 'string' ? els.editor.innerText : (els.editor.textContent || '');
      const text = rawText.replace(/\u00a0/g, ' ').trim();
      const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
      const chars = text.length;
      const mins = words === 0 ? 0 : Math.max(1, Math.round(words / 200));
      els.stats.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${chars} chars · ~${mins} min read · ${st.saveLabel}`;
    }

    function renderPreview(preSanitizedHtml = null) {
      const d = getActiveDraft();
      if (!els.preview || !d) return;
      const safeTitle = host.ui.escapeHtml(d.title || 'Untitled article');
      const safeBody = preSanitizedHtml !== null ? preSanitizedHtml : sanitizeHtml(d.html || '');
      els.preview.innerHTML = `<h1 class="pr-preview-h1">${safeTitle}</h1>${safeBody || '<p style="color:var(--text-dim);">Start typing on the left to preview your WarEra article…</p>'}`;
    }

    function renderDraftList() {
      if (!els.draftList) return;
      const { escapeHtml } = host.ui;
      const q = st.search.trim().toLowerCase();
      const filtered = q
        ? st.drafts.filter((d) => {
            const plain = String(d.html || '').replace(/<[^>]+>/g, ' ').toLowerCase();
            return (d.title || '').toLowerCase().includes(q) || plain.includes(q);
          })
        : st.drafts;

      if (filtered.length === 0) {
        els.draftList.innerHTML = '<div style="color:var(--text-dim); font-size:12px; padding:8px;">No matching drafts.</div>';
        return;
      }

      els.draftList.innerHTML = filtered
        .map(
          (d) => `
          <div class="pr-draft-item${d.id === st.activeId ? ' is-active' : ''}" data-pr-open="${escapeHtml(d.id)}">
            <div class="pr-draft-meta">
              <div class="pr-draft-name">${escapeHtml(d.title || 'Untitled')}</div>
              <div class="pr-draft-time mono">${host.ui.fmtRelativeAge(d.updatedAt || Date.now())}</div>
            </div>
            <div class="pr-draft-actions">
              <button type="button" class="pr-icon-btn" data-pr-dup="${escapeHtml(d.id)}" title="Duplicate draft">⧉</button>
              <button type="button" class="pr-icon-btn" data-pr-del="${escapeHtml(d.id)}" title="Delete draft">×</button>
            </div>
          </div>
        `
        )
        .join('');
    }

    function syncActiveDraftToEditor() {
      const d = getActiveDraft();
      if (!d) return;
      st.savedRange = null;
      if (els.titleInput) els.titleInput.value = d.title || '';
      if (els.editor) els.editor.innerHTML = sanitizeHtml(d.html || '');
      if (els.htmlSource) els.htmlSource.value = sanitizeHtml(d.html || '');
      renderPreview();
      updateStats();
      renderDraftList();
    }

    let saveDebounceTimer = null;
    function onContentChanged(fromSource = false) {
      const d = getActiveDraft();
      if (!d) return;
      const html = sanitizeHtml(fromSource ? els.htmlSource.value : els.editor.innerHTML);
      d.html = html;
      d.updatedAt = Date.now();
      if (fromSource) els.editor.innerHTML = html;
      else if (els.htmlSource) els.htmlSource.value = html;
      renderPreview(html);
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = setTimeout(() => {
        saveDrafts();
        renderDraftList();
      }, 280);
    }

    function setViewMode(mode) {
      st.viewMode = mode;
      if (els.viewTabs) {
        els.viewTabs.querySelectorAll('[data-pr-view]').forEach((btn) => {
          const active = btn.dataset.prView === mode;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-selected', String(active));
        });
      }
      if (els.panes) els.panes.className = `pr-panes is-${mode}`;
      if (els.editorWrap) els.editorWrap.hidden = mode === 'preview' || mode === 'html';
      if (els.htmlWrap) els.htmlWrap.hidden = mode !== 'html';
      if (els.previewWrap) els.previewWrap.hidden = mode === 'write' || mode === 'html';
      if (mode === 'html' && els.htmlSource) {
        els.htmlSource.value = sanitizeHtml(getActiveDraft()?.html || '');
      }
    }

    function captureSelection() {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && els.editor.contains(sel.anchorNode)) {
        st.savedRange = sel.getRangeAt(0).cloneRange();
      }
    }

    function restoreSelection() {
      if (!st.savedRange || !els.editor) return;
      if (!els.editor.contains(st.savedRange.commonAncestorContainer)) {
        st.savedRange = null;
        return;
      }
      els.editor.focus();
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(st.savedRange);
    }

    function insertHtmlAtCursor(html) {
      els.editor.focus();
      document.execCommand('insertHTML', false, html);
      onContentChanged(false);
    }

    async function copyForWarEra() {
      const d = getActiveDraft();
      if (!d) return;
      const html = sanitizeHtml(d.html || '');
      const temp = document.createElement('div');
      temp.innerHTML = html;
      const plain = temp.textContent || '';

      try {
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/html': new Blob([html], { type: 'text/html' }),
              'text/plain': new Blob([plain], { type: 'text/plain' }),
            }),
          ]);
          host.ui.showBanner('Copied rich text! Paste (Ctrl+V) straight into WarEra’s newspaper editor.', 'ok');
          return;
        }
      } catch (_) {}

      // Fallback selection copy (works even when editor is hidden in preview/html mode)
      try {
        const temp = document.createElement('div');
        temp.style.position = 'fixed';
        temp.style.left = '-9999px';
        temp.innerHTML = html;
        document.body.appendChild(temp);
        const range = document.createRange();
        range.selectNodeContents(temp);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('copy');
        sel.removeAllRanges();
        temp.remove();
        host.ui.showBanner('Copied rich text! Paste (Ctrl+V) straight into WarEra.', 'ok');
      } catch (_) {
        host.ui.showBanner('Copy blocked by browser — try Copy HTML instead.', 'error');
      }
    }

    async function copyHtmlSource() {
      const html = sanitizeHtml(getActiveDraft()?.html || '');
      try {
        await navigator.clipboard.writeText(html);
        host.ui.showBanner('Copied clean HTML source to clipboard.', 'ok');
      } catch (_) {
        host.ui.showBanner('Copy blocked by browser — switch to HTML view and copy manually.', 'error');
      }
    }

    function downloadHtml() {
      const d = getActiveDraft();
      if (!d) return;
      const safeTitle = (d.title || 'warera-article')
        .replace(/[^a-z0-9_-]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase();
      const docHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${host.ui.escapeHtml(d.title || 'Article')}</title></head><body><h1>${host.ui.escapeHtml(d.title || '')}</h1>\n${sanitizeHtml(d.html || '')}</body></html>`;
      const blob = new Blob([docHtml], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeTitle || 'warera-article'}.html`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // Event bindings
    if (els.newBtn) {
      els.newBtn.addEventListener('click', () => {
        const d = { id: makeDraftId(), title: 'Untitled Article', html: '<p>Write your article here…</p>', updatedAt: Date.now() };
        st.drafts.unshift(d);
        st.activeId = d.id;
        saveDrafts();
        syncActiveDraftToEditor();
        els.titleInput?.focus();
      });
    }
    if (els.draftSearch) {
      els.draftSearch.addEventListener('input', () => {
        st.search = els.draftSearch.value || '';
        renderDraftList();
      });
    }
    if (els.draftList) {
      els.draftList.addEventListener('click', (e) => {
        const dupBtn = e.target.closest('[data-pr-dup]');
        if (dupBtn) {
          e.stopPropagation();
          const src = st.drafts.find((d) => d.id === dupBtn.dataset.prDup);
          if (!src) return;
          const copy = { id: makeDraftId(), title: `${src.title} (copy)`, html: src.html, updatedAt: Date.now() };
          st.drafts.unshift(copy);
          st.activeId = copy.id;
          saveDrafts();
          syncActiveDraftToEditor();
          return;
        }
        const delBtn = e.target.closest('[data-pr-del]');
        if (delBtn) {
          e.stopPropagation();
          const id = delBtn.dataset.prDel;
          const targetDraft = st.drafts.find((d) => d.id === id);
          if (!window.confirm(`Delete draft "${targetDraft?.title || 'Untitled Article'}"?`)) return;
          if (st.drafts.length <= 1) {
            st.drafts[0] = { id: makeDraftId(), title: 'Untitled Article', html: '<p></p>', updatedAt: Date.now() };
            st.activeId = st.drafts[0].id;
          } else {
            st.drafts = st.drafts.filter((d) => d.id !== id);
            if (st.activeId === id) st.activeId = st.drafts[0].id;
          }
          saveDrafts();
          syncActiveDraftToEditor();
          return;
        }
        const item = e.target.closest('[data-pr-open]');
        if (item) {
          st.activeId = item.dataset.prOpen;
          syncActiveDraftToEditor();
        }
      });
    }
    if (els.tplBtns) {
      els.tplBtns.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pr-tpl]');
        if (!btn) return;
        const tpl = TEMPLATES[btn.dataset.prTpl];
        if (!tpl) return;
        const d = { id: makeDraftId(), title: tpl.title, html: tpl.html, updatedAt: Date.now() };
        st.drafts.unshift(d);
        st.activeId = d.id;
        saveDrafts();
        syncActiveDraftToEditor();
        host.ui.showBanner(`Created draft from "${tpl.name}" template.`, 'info');
      });
    }
    let titleDebounceTimer = null;
    if (els.titleInput) {
      els.titleInput.addEventListener('input', () => {
        const d = getActiveDraft();
        if (!d) return;
        d.title = els.titleInput.value;
        d.updatedAt = Date.now();
        renderPreview();
        clearTimeout(titleDebounceTimer);
        titleDebounceTimer = setTimeout(() => {
          saveDrafts();
          renderDraftList();
        }, 280);
      });
    }
    if (els.editor) {
      els.editor.addEventListener('input', () => onContentChanged(false));
    }
    if (els.htmlSource) {
      els.htmlSource.addEventListener('input', () => onContentChanged(true));
    }
    if (els.viewTabs) {
      els.viewTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pr-view]');
        if (btn) setViewMode(btn.dataset.prView);
      });
    }
    if (els.toolbar) {
      els.toolbar.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) e.preventDefault();
      });
      els.toolbar.addEventListener('click', (e) => {
        if (st.viewMode === 'preview') {
          host.ui.showBanner('Switch to Split or Write view to edit formatting.', 'info');
          return;
        }
        if (st.viewMode === 'html') {
          host.ui.showBanner('Formatting buttons apply in Split or Write view.', 'info');
          return;
        }
        const cmdBtn = e.target.closest('[data-pr-cmd]');
        if (cmdBtn) {
          els.editor.focus();
          document.execCommand(cmdBtn.dataset.prCmd, false, null);
          onContentChanged(false);
          return;
        }
        const blkBtn = e.target.closest('[data-pr-block]');
        if (blkBtn) {
          els.editor.focus();
          document.execCommand('formatBlock', false, blkBtn.dataset.prBlock);
          onContentChanged(false);
          return;
        }
        const colorBtn = e.target.closest('[data-pr-color]');
        if (colorBtn) {
          els.editor.focus();
          try { document.execCommand('styleWithCSS', false, true); } catch (_) {}
          document.execCommand('foreColor', false, colorBtn.dataset.prColor);
          onContentChanged(false);
          return;
        }
        const insBtn = e.target.closest('[data-pr-insert]');
        if (insBtn) {
          const kind = insBtn.dataset.prInsert;
          if (kind === 'hr') {
            insertHtmlAtCursor('<hr /><p></p>');
          } else if (kind === 'details') {
            insertHtmlAtCursor('<details><summary><strong>Spoiler / FAQ title</strong></summary><p>Hidden content here…</p></details><p></p>');
          } else if (kind === 'mark') {
            const selText = window.getSelection()?.toString() || 'highlighted text';
            insertHtmlAtCursor(`<mark>${host.ui.escapeHtml(selText)}</mark>`);
          } else if (kind === 'link' || kind === 'img') {
            captureSelection();
            st.insertMode = kind;
            els.insertLabel.textContent = kind === 'link' ? 'Insert Link' : 'Insert Image URL';
            els.insertUrl.value = '';
            els.insertText.hidden = kind === 'img';
            els.insertText.value = window.getSelection()?.toString() || '';
            els.insertBar.hidden = false;
            els.insertUrl.focus();
          }
        }
      });
    }
    if (els.insertBar) {
      els.insertBar.addEventListener('submit', (e) => {
        e.preventDefault();
        const url = (els.insertUrl.value || '').trim();
        if (!url || !/^https?:\/\//i.test(url)) {
          host.ui.showBanner('Please enter a valid URL starting with https:// or http://', 'error');
          return;
        }
        restoreSelection();
        if (st.insertMode === 'img') {
          insertHtmlAtCursor(`<img src="${host.ui.escapeHtml(url)}" alt="Article image" style="max-width:100%; border-radius:6px;" /><p></p>`);
        } else {
          const label = (els.insertText.value || '').trim() || url;
          insertHtmlAtCursor(`<a href="${host.ui.escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${host.ui.escapeHtml(label)}</a>`);
        }
        els.insertBar.hidden = true;
      });
    }
    if (els.insertCancel) {
      els.insertCancel.addEventListener('click', () => {
        els.insertBar.hidden = true;
      });
    }
    if (els.emojiStrip) {
      els.emojiStrip.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) e.preventDefault();
      });
      els.emojiStrip.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pr-emoji]');
        if (btn) {
          if (st.viewMode === 'preview') return;
          if (st.viewMode === 'html' && els.htmlSource) {
            const s = els.htmlSource.selectionStart ?? els.htmlSource.value.length;
            const en = els.htmlSource.selectionEnd ?? s;
            const v = els.htmlSource.value;
            els.htmlSource.value = v.slice(0, s) + btn.dataset.prEmoji + v.slice(en);
            onContentChanged(true);
            return;
          }
          insertHtmlAtCursor(btn.dataset.prEmoji);
        }
      });
    }
    if (els.copyRichBtn) els.copyRichBtn.addEventListener('click', copyForWarEra);
    if (els.copyHtmlBtn) els.copyHtmlBtn.addEventListener('click', copyHtmlSource);
    if (els.downloadBtn) els.downloadBtn.addEventListener('click', downloadHtml);

    return {
      init() {
        loadDrafts();
        syncActiveDraftToEditor();
        setViewMode('split');
      },
      onActivate() {
        updateStats();
      },
      isBusy() {
        return false;
      },
    };
  },
};
