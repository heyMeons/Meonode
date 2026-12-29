#!/usr/bin/env python3
"""
Deterministic CMS Article Shell & Typography Normalizer for Meon Studio.
Standardizes all HTML previews (works, opensource, vibe, articles) and cleans
dual numbering in both index.html and index.mdx while preserving 100% of custom
body sections, visual showcase plates, diagrams, and interactive sandboxes.
"""
import html as html_lib
import os
import re
import sys
from pathlib import Path
import yaml
from bs4 import BeautifulSoup, NavigableString, Tag

STUDIO_ROOT = Path(os.environ.get("MEON_STUDIO_DIR") or Path(__file__).resolve().parent.parent)
CONTENT_ROOT = STUDIO_ROOT / "data" / "content"
DRY_RUN = "--dry-run" in sys.argv

COLLECTION_LABELS = {
    "works": "深度案例",
    "opensource": "开源项目",
    "vibe": "动态交互实验",
    "articles": "文章随笔",
}

RELEASE_STATUS_LABELS = {
    "local_ready": "本地就绪",
    "public": "已开源",
    "planned": "规划中",
    "archived": "已归档",
}

CMS_UNIFIED_CSS = """
/* === Meon CMS Unified Article Shell & 7-Level Semantic Typography Scale === */
:root {
  --cms-fs-display: clamp(1.85rem, 3vw, 2.375rem); /* L1 · Display (H1) */
  --cms-lh-display: 1.26;
  --cms-fs-h2: clamp(1.35rem, 2vw, 1.625rem);      /* L2 · Section (H2) */
  --cms-lh-h2: 1.34;
  --cms-fs-h3: 1.125rem;                            /* L3 · Subhead (H3) */
  --cms-lh-h3: 1.42;
  --cms-fs-h4: 0.975rem;                            /* L4 · Group (H4) */
  --cms-lh-h4: 1.48;
  --cms-fs-lead: 1.03125rem;                        /* L5 · Lead (副标题/导语) */
  --cms-lh-lead: 1.75;
  --cms-fs-body: 0.96875rem;                        /* L6 · Body (正文) */
  --cms-lh-body: 1.82;
  --cms-fs-meta: 0.8125rem;                         /* L7 · Meta (元信息/图注/标签) */
  --cms-lh-meta: 1.5;

  --cms-ink: var(--foreground, var(--ink, var(--text, #18181b)));
  --cms-ink-muted: var(--muted-foreground, var(--muted, var(--ink-muted, #52525b)));
  --cms-surface: var(--background, var(--bg, #ffffff));
  --cms-surface-subtle: var(--surface, var(--card, rgba(127, 127, 127, 0.06)));
  --cms-border: var(--border, var(--line, rgba(127, 127, 127, 0.18)));
  --cms-accent: var(--accent, var(--primary, #2563eb));
}

[data-theme="dark"] {
  --cms-ink: var(--foreground, var(--ink, var(--text, #f4f4f5)));
  --cms-ink-muted: var(--muted-foreground, var(--muted, var(--ink-muted, #a1a1aa)));
  --cms-surface: var(--background, var(--bg, #0d0e11));
  --cms-surface-subtle: var(--surface, var(--card, rgba(255, 255, 255, 0.05)));
  --cms-border: var(--border, var(--line, rgba(255, 255, 255, 0.12)));
}

/* Global typography guardrails: never artificially split CJK headings */
h1, h2, h3, h4,
[data-type-level="display"],
[data-type-level="h2"],
[data-type-level="h3"],
[data-type-level="h4"] {
  text-wrap: normal !important;
}

[data-type-level="display"] {
  font-size: var(--cms-fs-display) !important;
  line-height: var(--cms-lh-display) !important;
  font-weight: 700 !important;
  letter-spacing: -0.02em;
}

[data-type-level="h2"] {
  font-size: var(--cms-fs-h2) !important;
  line-height: var(--cms-lh-h2) !important;
  font-weight: 700 !important;
  letter-spacing: -0.015em;
}

[data-type-level="h3"] {
  font-size: var(--cms-fs-h3) !important;
  line-height: var(--cms-lh-h3) !important;
  font-weight: 600 !important;
}

[data-type-level="h4"] {
  font-size: var(--cms-fs-h4) !important;
  line-height: var(--cms-lh-h4) !important;
  font-weight: 600 !important;
}

[data-type-level="lead"] {
  font-size: var(--cms-fs-lead) !important;
  line-height: var(--cms-lh-lead) !important;
}

[data-type-level="body"] {
  font-size: var(--cms-fs-body);
  line-height: var(--cms-lh-body);
}

[data-type-level="meta"] {
  font-size: var(--cms-fs-meta);
  line-height: var(--cms-lh-meta);
}

/* Unified Minimal Sticky TOC Topbar (no left brand/taxonomy breadcrumb, no in-article theme toggle) */
.cms-topbar {
  position: sticky;
  top: 0;
  z-index: 35;
  border-bottom: 1px solid var(--cms-border);
  background: color-mix(in srgb, var(--cms-surface) 88%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.cms-topbar-inner {
  max-width: 1020px;
  margin: 0 auto;
  padding: 0 24px;
  min-height: 46px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 16px;
}

.cms-toc {
  display: flex;
  align-items: center;
  gap: 18px;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 10px 0;
}

.cms-toc::-webkit-scrollbar {
  display: none;
}

.cms-toc a {
  font-size: var(--cms-fs-meta);
  line-height: 1.4;
  color: var(--cms-ink-muted);
  text-decoration: none;
  white-space: nowrap;
  transition: color 140ms ease;
}

.cms-toc a:hover {
  color: var(--cms-ink);
}

/* Unified Flat CMS Article Header (Zero nested cards, full measure, ready for target site global CSS) */
.cms-article-header {
  width: 100%;
  margin: 0 0 36px 0;
  padding: 0 0 26px 0;
  border-bottom: 1px solid var(--cms-border);
  display: flex;
  flex-direction: column;
  gap: 14px;
  text-align: left;
}

.cms-tag-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.cms-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 6px;
  border: 1px solid var(--cms-border);
  background: transparent;
  color: var(--cms-ink-muted);
  font-size: 12px;
  line-height: 1.5;
  font-weight: 500;
  white-space: nowrap;
}

.cms-chip-primary {
  color: var(--cms-ink);
  background: var(--cms-surface-subtle);
  font-weight: 600;
}

.cms-title {
  margin: 0 !important;
  color: var(--cms-ink) !important;
  max-width: none !important;
}

.cms-lead {
  margin: 0 !important;
  color: var(--cms-ink-muted) !important;
  max-width: none !important;
}

.cms-meta-strip {
  margin: 6px 0 0 0;
  padding: 14px 0 0 0;
  border-top: 1px solid var(--cms-border);
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px 24px;
}

.cms-meta-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.cms-meta-item dt {
  margin: 0;
  font-size: 11.5px;
  color: var(--cms-ink-muted);
  font-weight: 500;
}

.cms-meta-item dd {
  margin: 0;
  font-size: 13px;
  color: var(--cms-ink);
  font-weight: 500;
  line-height: 1.45;
  word-break: break-word;
}

.cms-disclosure {
  margin: 4px 0 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--cms-ink-muted);
}

.cms-series-nav {
  margin-top: 40px;
  padding-top: 20px;
  border-top: 1px solid var(--cms-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  font-size: var(--cms-fs-meta);
  color: var(--cms-ink-muted);
}

.cms-series-nav a {
  color: var(--cms-ink);
  font-weight: 600;
  text-decoration: none;
}

.cms-series-nav a:hover {
  text-decoration: underline;
}

/* Ensure narrative prose inside main sections flows full width without premature mid-column breaks */
main > article,
main > section > article {
  max-width: none !important;
}

main > section > div:has(> h2),
main > section > div:has(> h3) {
  max-width: none !important;
}
"""

PROTECTED_ANCESTOR_CLASSES = {
    "plate", "fig-plate", "workbench", "nc-stage", "sandbox", "phone",
    "phone-frame", "mobile-frame", "device", "mockup", "card", "grid",
    "compare", "demo", "simulator", "preview", "hud", "canvas"
}


def parse_mdx_frontmatter(mdx_path: Path):
    if not mdx_path.exists():
        return {}, ""
    raw = mdx_path.read_text("utf-8", errors="replace")
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", raw, re.S)
    if not m:
        return {}, raw
    try:
        fm = yaml.safe_load(m.group(1)) or {}
    except Exception:
        fm = {}
    return fm, m.group(2)


def has_protected_ancestor(el: Tag) -> bool:
    for p in el.parents:
        if not isinstance(p, Tag):
            continue
        if p.name in ("figure", "aside", "table", "svg", "button", "nav"):
            return True
        cls = " ".join(p.get("class") or []).lower()
        if any(tok in cls for tok in ("plate", "workbench", "stage", "sandbox", "phone", "mockup", "device", "sim", "canvas", "card", "hud", "dialog", "modal")):
            return True
    return False


def has_rich_media_or_h2(el: Tag) -> bool:
    if el.find(["h2", "img", "video", "canvas", "iframe", "input", "textarea", "select"]):
        return True
    # Check non-icon SVGs (diagrams/charts)
    for svg in el.find_all("svg"):
        w = svg.get("width", "")
        h = svg.get("height", "")
        vb = svg.get("viewbox") or svg.get("viewBox") or ""
        try:
            wn = float(re.sub(r"[^0-9.]", "", str(w))) if w else 0
            hn = float(re.sub(r"[^0-9.]", "", str(h))) if h else 0
            if wn > 48 or hn > 48:
                return True
        except Exception:
            pass
        if vb:
            parts = [float(x) for x in re.findall(r"[0-9.]+", vb)]
            if len(parts) == 4 and (parts[2] > 64 or parts[3] > 64):
                return True
    # Interactive buttons inside sandboxes (excluding anchor-like jump buttons if any)
    for btn in el.find_all("button"):
        if btn.get("id") != "theme-toggle":
            return True
    return False


def strip_br_in_tag(tag: Tag) -> int:
    count = 0
    for br in list(tag.find_all("br")):
        # Replace <br> with space only if surrounded by ASCII word chars, else empty
        prev_txt = str(br.previous_sibling or "") if isinstance(br.previous_sibling, NavigableString) else ""
        next_txt = str(br.next_sibling or "") if isinstance(br.next_sibling, NavigableString) else ""
        if prev_txt and next_txt and re.search(r"[A-Za-z0-9]$", prev_txt) and re.match(r"^[A-Za-z0-9]", next_txt):
            br.replace_with(" ")
        else:
            br.decompose()
        count += 1
    return count


def strip_chinese_prefix_from_heading(h: Tag) -> bool:
    """Remove leading '一、' / '二、' ... from heading text while preserving inner tags."""
    pattern = re.compile(r"^(\s*)[一二三四五六七八九十]+[、\.．]\s*")
    for node in h.descendants:
        if isinstance(node, NavigableString):
            s = str(node)
            if not s.strip():
                continue
            new_s, n = pattern.subn(r"\1", s, count=1)
            if n:
                node.replace_with(new_s)
                return True
            return False
    return False


def strip_dual_inline_prefix(h: Tag) -> bool:
    """Remove dual inline prefix like '01 · 一、' or '01 一、' -> keep '01 · ' or single prefix."""
    pattern = re.compile(r"^(\s*(?:0?\d{1,2})\s*[·\.\-—:/]?\s*)[一二三四五六七八九十]+[、\.．]\s*")
    for node in h.descendants:
        if isinstance(node, NavigableString):
            s = str(node)
            if not s.strip():
                continue
            new_s, n = pattern.subn(r"\1", s, count=1)
            if n:
                node.replace_with(new_s)
                return True
            return False
    return False


def clean_dual_numbering(soup: BeautifulSoup) -> int:
    fixed = 0
    for h in soup.find_all(["h2", "h3", "h4"]):
        if has_protected_ancestor(h):
            continue
        txt = re.sub(r"\s+", " ", h.get_text(" ", strip=True))
        # Case 1: inline dual prefix (e.g. "01 一、xxx" or "01 · 一、xxx")
        if re.match(r"^0?\d{1,2}\s*[·\.\-—:/]?\s*[一二三四五六七八九十]+[、\.．]", txt):
            if strip_dual_inline_prefix(h):
                fixed += 1
                continue
        # Case 2: heading starts with Chinese numeral AND immediate previous element sibling is an eyebrow/kicker starting with 01/02/PART 01/etc.
        if re.match(r"^[一二三四五六七八九十]+[、\.．]", txt):
            prev = h.find_previous_sibling(lambda t: isinstance(t, Tag))
            if prev is not None and prev.name in ("div", "p", "span"):
                pt = re.sub(r"\s+", " ", prev.get_text(" ", strip=True))
                if len(pt) <= 80 and re.match(
                    r"^(?:0?\d{1,2}|PART\s*0?\d|SECTION\s*0?\d|CHAPTER\s*0?\d|STEP\s*0?\d)(?:[\s·\.\-—/:]|$)",
                    pt,
                    re.I,
                ):
                    if strip_chinese_prefix_from_heading(h):
                        fixed += 1
    return fixed


def build_cms_header_html(collection: str, fm: dict, fallback_title: str, fallback_lead: str, extra_disclosure: str = "") -> str:
    title = str(fm.get("title") or fallback_title or "").strip()
    title = re.sub(r"\s+", " ", title)
    subtitle = str(fm.get("subtitle") or fm.get("summary") or fallback_lead or "").strip()
    subtitle = re.sub(r"\s+", " ", subtitle)

    taxonomy = str(fm.get("taxonomy") or "").strip()
    affiliate = str(fm.get("affiliate") or "").strip()
    date_str = str(fm.get("date") or "").strip()
    tags = fm.get("tags") or []
    if not isinstance(tags, list):
        tags = []
    tags = [str(t).strip() for t in tags if str(t).strip()]

    primary_badge = taxonomy or (
        str((fm.get("article") or {}).get("category") or "").strip()
        if isinstance(fm.get("article"), dict)
        else ""
    ) or COLLECTION_LABELS.get(collection, collection)

    # Deduplicate tags against primary_badge
    clean_tags = [t for t in tags if t != primary_badge][:4]

    chips_html = [f'<span class="cms-chip cms-chip-primary">{html_lib.escape(primary_badge)}</span>']
    for t in clean_tags:
        chips_html.append(f'<span class="cms-chip">{html_lib.escape(t)}</span>')

    # Uniform structured meta slots by collection
    meta_slots = []
    if collection == "works":
        if taxonomy:
            meta_slots.append(("分类", taxonomy))
        if affiliate:
            meta_slots.append(("关联方", affiliate))
        if date_str:
            meta_slots.append(("时间", date_str))
        role = str(fm.get("role") or fm.get("stage") or "").strip()
        if role:
            meta_slots.append(("角色 / 阶段", role))
    elif collection == "opensource":
        os_meta = fm.get("opensource") if isinstance(fm.get("opensource"), dict) else {}
        ver = str(os_meta.get("version") or "").strip()
        lic = str(os_meta.get("license") or "").strip()
        rel_st = str(os_meta.get("releaseStatus") or "").strip()
        meta_slots.append(("项目形态", "开源项目 / Agent 工具"))
        if ver or lic:
            meta_slots.append(("版本与协议", " · ".join(x for x in [f"v{ver.lstrip('v')}" if ver else "", lic] if x)))
        if rel_st:
            meta_slots.append(("发布状态", RELEASE_STATUS_LABELS.get(rel_st, rel_st)))
        if date_str:
            meta_slots.append(("时间", date_str))
    elif collection == "vibe":
        meta_slots.append(("形态", "动态交互实验"))
        if affiliate:
            meta_slots.append(("归属", affiliate))
        if date_str:
            meta_slots.append(("时间", date_str))
    elif collection == "articles":
        art = fm.get("article") if isinstance(fm.get("article"), dict) else {}
        cat = str(art.get("category") or "随笔").strip()
        rt = art.get("readingMinutes")
        meta_slots.append(("分类", cat))
        if date_str:
            meta_slots.append(("发布日期", date_str))
        if rt:
            meta_slots.append(("阅读时长", f"约 {rt} 分钟"))

    meta_dl = ""
    if meta_slots:
        items_html = "".join(
            f'<div class="cms-meta-item"><dt>{html_lib.escape(k)}</dt><dd>{html_lib.escape(v)}</dd></div>'
            for k, v in meta_slots
        )
        meta_dl = f'\n  <dl class="cms-meta-strip" data-type-level="meta">{items_html}</dl>'

    disclosure = str(fm.get("disclosure") or extra_disclosure or "").strip()
    disc_html = f'\n  <p class="cms-disclosure">{html_lib.escape(disclosure)}</p>' if disclosure else ""

    lead_html = f'\n  <p class="cms-lead" data-type-level="lead">{html_lib.escape(subtitle)}</p>' if subtitle else ""

    return (
        '<header class="cms-article-header" data-cms-header="v1">\n'
        f'  <div class="cms-tag-row" data-type-level="meta">{"".join(chips_html)}</div>\n'
        f'  <h1 class="cms-title" data-type-level="display">{html_lib.escape(title)}</h1>'
        f'{lead_html}{meta_dl}{disc_html}\n'
        '</header>'
    )


def remove_old_header_safely(main: Tag, collection: str):
    """Remove old heterogeneous H1/meta/tag header block while strictly preserving body, images, plates, and sandboxes."""
    # If already normalized in a previous run, remove existing cms-article-header for idempotency
    for old_cms in main.find_all("header", attrs={"data-cms-header": True}):
        old_cms.decompose()

    h1 = main.find("h1")
    if not h1:
        return "", ""

    fallback_title = re.sub(r"\s+", " ", h1.get_text(" ", strip=True))
    fallback_lead = ""

    # Articles pattern: div.article-meta + h1 + div.tags right inside main
    if collection == "articles":
        for sel in ("div.article-meta", "div.tags"):
            for node in main.select(sel):
                node.decompose()
        h1.decompose()
        return fallback_title, fallback_lead

    # Try to find a clean pure-header ancestor container around H1 (contains NO h2, NO img/canvas/buttons/large svg)
    removable_ancestor = None
    cur = h1.parent
    while cur and cur != main and isinstance(cur, Tag):
        cls = " ".join(cur.get("class") or []).lower()
        is_explicit_header = (
            cur.name == "header"
            or "hero-head" in cls
            or "lead-band" in cls
            or cls.strip() == "hero"
            or " hero " in f" {cls} "
            or "hero-copy" in cls
        )
        if not has_rich_media_or_h2(cur):
            # Safe to treat as pure header wrapper if it's a direct child of main OR an explicit header block
            if cur.parent == main or is_explicit_header or cur.name in ("header", "section"):
                removable_ancestor = cur
        else:
            break
        cur = cur.parent

    if removable_ancestor is not None:
        # Capture lead text before removing
        p = removable_ancestor.find("p")
        if p:
            fallback_lead = re.sub(r"\s+", " ", p.get_text(" ", strip=True))
        parent = removable_ancestor.parent
        removable_ancestor.decompose()
        # Also remove adjacent pure-meta aside (e.g. hero-meta-panel in meon-ui-ux-skill) if sibling of removed hero-copy
        if parent and isinstance(parent, Tag) and parent != main:
            for aside in list(parent.find_all("aside", recursive=False)):
                if not has_rich_media_or_h2(aside):
                    aside.decompose()
            # Clean empty parent hero wrapper
            if not parent.get_text(strip=True) and not has_rich_media_or_h2(parent):
                gp = parent.parent
                parent.decompose()
                if gp and gp != main and not gp.get_text(strip=True) and not has_rich_media_or_h2(gp):
                    gp.decompose()
        return fallback_title, fallback_lead

    # Otherwise, H1 shares a container with body sections (e.g., <article> in works) OR with a media column (e.g., split hero grid).
    container = h1.parent
    if not isinstance(container, Tag):
        h1.decompose()
        return fallback_title, fallback_lead

    # Remove preceding tag/kicker siblings of H1 inside the same container (only pure short text/pills, never images/sections/h2)
    prev = h1.find_previous_sibling()
    to_remove = []
    while prev is not None:
        if isinstance(prev, NavigableString):
            if not str(prev).strip():
                prev = prev.previous_sibling
                continue
            break
        if isinstance(prev, Tag):
            if prev.name in ("section", "figure", "h2", "nav", "hr") or has_rich_media_or_h2(prev):
                break
            to_remove.append(prev)
        prev = prev.previous_sibling

    # Remove following subtitle / metadata strip / disclosure siblings right after H1 until first h2/section/figure/rich media
    nxt = h1.find_next_sibling()
    removed_after = 0
    while nxt is not None and removed_after < 5:
        if isinstance(nxt, NavigableString):
            if not str(nxt).strip():
                nxt = nxt.next_sibling
                continue
            break
        if isinstance(nxt, Tag):
            if nxt.name in ("h2", "section", "figure", "article", "nav") or has_rich_media_or_h2(nxt):
                break
            txt = re.sub(r"\s+", " ", nxt.get_text(" ", strip=True))
            # Stop if this looks like a real body paragraph AFTER we already passed a subtitle/hr/meta
            if nxt.name == "p" and not fallback_lead:
                fallback_lead = txt
                to_remove.append(nxt)
                removed_after += 1
            elif nxt.name in ("dl", "hr"):
                to_remove.append(nxt)
                removed_after += 1
            elif nxt.name == "div" and len(txt) < 360 and not nxt.find(["h2", "h3", "ul", "ol"]):
                # Metadata row / tag row / CTA jump buttons / disclosure banner
                to_remove.append(nxt)
                removed_after += 1
            elif nxt.name == "p" and ("并非完整内容" in txt or "节选" in txt or len(txt) < 90):
                to_remove.append(nxt)
                removed_after += 1
            else:
                break
        nxt = nxt.next_sibling

    for el in to_remove:
        el.decompose()
    h1.decompose()

    # Clean empty ancestor column/wrapper if H1 was the only thing inside it
    cur = container
    while cur and cur != main and isinstance(cur, Tag):
        if not cur.get_text(strip=True) and not has_rich_media_or_h2(cur):
            nxt_p = cur.parent
            cur.decompose()
            # If parent was a 2-col hero grid and now only has 1 visual child left, relax grid to 1 col
            if nxt_p and isinstance(nxt_p, Tag):
                cls = nxt_p.get("class") or []
                new_cls = [c for c in cls if not re.match(r"^(?:md:|lg:)?grid-cols-", c)]
                if len(new_cls) != len(cls):
                    nxt_p["class"] = new_cls
            cur = nxt_p
        else:
            break

    return fallback_title, fallback_lead


def normalize_html_file(item_dir: Path, collection: str, slug: str) -> dict:
    html_path = item_dir / "index.html"
    mdx_path = item_dir / "index.mdx"
    fm, _ = parse_mdx_frontmatter(mdx_path)

    raw = html_path.read_text("utf-8", errors="replace")
    soup = BeautifulSoup(raw, "html.parser")
    report = {
        "topbar_normalized": False,
        "header_unified": False,
        "footers_removed": 0,
        "dual_num_fixed": 0,
        "br_fixed": 0,
        "narrow_p_fixed": 0,
        "balance_stripped": 0,
    }

    # 1. Inspect & normalize top sticky <header> (remove Meon/taxonomy breadcrumb & in-article theme toggle; keep H2 TOC links)
    body = soup.find("body")
    main = soup.find("main")
    if not body or not main:
        return report

    # Collect TOC links from existing top <header> (direct child of body, before <main>)
    toc_links = []
    for child in list(body.find_all(recursive=False)):
        if child == main:
            break
        if child.name in ("header", "nav"):
            for a in child.find_all("a", href=True):
                href = a.get("href", "").strip()
                label = re.sub(r"\s+", " ", a.get_text(" ", strip=True))
                if href.startswith("#") and label:
                    toc_links.append((href, label))
            child.decompose()
            report["topbar_normalized"] = True

    # Remove any leftover #theme-toggle buttons anywhere in document
    for btn in list(soup.find_all(id="theme-toggle")):
        btn.decompose()

    # Build minimal sticky TOC bar ONLY when there are >= 2 H2 anchors
    if len(toc_links) >= 2:
        links_html = "".join(
            f'<a href="{html_lib.escape(href)}">{html_lib.escape(label)}</a>'
            for href, label in toc_links
        )
        topbar_soup = BeautifulSoup(
            f'<header class="cms-topbar"><div class="cms-topbar-inner">'
            f'<nav class="cms-toc" aria-label="章节导航">{links_html}</nav>'
            f'</div></header>',
            "html.parser",
        )
        main.insert_before(topbar_soup)

    # 2. Check & remove ALL <footer> elements (preserving sibling series <a> links on multi-part series cases as in-body nav!)
    extra_disclosure = ""
    preserved_series_links = []
    for footer in list(soup.find_all("footer")):
        ftxt = re.sub(r"\s+", " ", footer.get_text(" ", strip=True))
        if "并非完整内容" in ftxt and not fm.get("disclosure"):
            extra_disclosure = "内容并非完整内容，因商业合作关系仅展示截取的部分。"
        for a in footer.find_all("a", href=True):
            href = a.get("href", "").strip()
            lbl = re.sub(r"\s+", " ", a.get_text(" ", strip=True))
            if href.startswith("..") and lbl:
                preserved_series_links.append((href, lbl))
        footer.decompose()
        report["footers_removed"] += 1

    # 3. Extract & replace heterogeneous header with unified flat CMS article header
    fallback_title, fallback_lead = remove_old_header_safely(main, collection)
    cms_header_html = build_cms_header_html(collection, fm, fallback_title, fallback_lead, extra_disclosure)
    cms_header_node = BeautifulSoup(cms_header_html, "html.parser")

    # Insert as first child of main (or its single full-width wrapper like .container / .shell-wide if present)
    direct_tags = [c for c in main.find_all(recursive=False) if isinstance(c, Tag)]
    target_parent = main
    if len(direct_tags) == 1 and direct_tags[0].name == "div":
        cls = " ".join(direct_tags[0].get("class") or []).lower()
        if any(k in cls for k in ("container", "shell", "wrap")):
            target_parent = direct_tags[0]
    target_parent.insert(0, cms_header_node)
    report["header_unified"] = True

    # Re-attach preserved sibling series nav (e.g. multi-part series) inside <main> cleanly (NOT a <footer>)
    if preserved_series_links and not main.find("nav", class_="cms-series-nav"):
        links_html = "".join(
            f'<a href="{html_lib.escape(href)}">{html_lib.escape(lbl)}</a>'
            for href, lbl in preserved_series_links
        )
        nav_node = BeautifulSoup(
            f'<nav class="cms-series-nav" aria-label="同系列作品"><span>系列延续</span>{links_html}</nav>',
            "html.parser",
        )
        target_parent.append(nav_node)

    # 4. Stamp semantic typography levels on article-level H2/H3/H4 & strip <br> inside headings
    for h in main.find_all(["h1", "h2", "h3", "h4"]):
        report["br_fixed"] += strip_br_in_tag(h)
        # Strip Tailwind text-balance / custom balance classes on headings
        if h.get("class"):
            new_cls = [c for c in h["class"] if c not in ("text-balance", "balance")]
            if len(new_cls) != len(h["class"]):
                h["class"] = new_cls
                report["balance_stripped"] += 1
        if not has_protected_ancestor(h) and not h.get("data-type-level"):
            lvl = "display" if h.name == "h1" else h.name
            h["data-type-level"] = lvl

    # 5. Clean dual numbering (01 + 一、) in headings
    report["dual_num_fixed"] = clean_dual_numbering(soup)

    # 6. Fix premature narrow prose paragraphs (<p>) AND section-intro <div> wrappers (e.g. max-w-[740px] / max-w-[74ch] / max-w-3xl)
    narrow_tw_re = re.compile(
        r"^max-w-(?:xs|sm|md|lg|xl|2xl|3xl|4xl|prose|\[(?:[45678]\d\dpx|[45678]\dch)\])$"
    )
    narrow_style_re = re.compile(r"max-width\s*:\s*(?:[45678]\d\dpx|[45678]\dch)\s*;?", re.I)

    for p in main.find_all("p"):
        if has_protected_ancestor(p):
            continue
        txt = re.sub(r"\s+", " ", p.get_text(" ", strip=True))
        if len(txt) < 18:
            continue
        cls = p.get("class") or []
        new_cls = [c for c in cls if not narrow_tw_re.match(c)]
        if len(new_cls) != len(cls):
            p["class"] = new_cls
            report["narrow_p_fixed"] += 1
        style = p.get("style") or ""
        if narrow_style_re.search(style):
            p["style"] = narrow_style_re.sub("", style)
            report["narrow_p_fixed"] += 1

    # Also strip narrow max-w caps on non-centered section-intro / narrative <div> blocks holding <h2>/<h3> or narrative <p>
    for div in main.find_all(["div", "section", "article"]):
        if div == main or has_protected_ancestor(div):
            continue
        cls = div.get("class") or []
        if not cls:
            continue
        has_narrow = any(narrow_tw_re.match(c) for c in cls)
        if not has_narrow:
            continue
        # Only widen narrative/heading containers (NOT small UI widgets/cards/grids/flex pills)
        is_heading_intro = bool(div.find(["h2", "h3"], recursive=False))
        is_prose_article = div.name == "article"
        is_single_prose_wrap = (
            div.name == "div"
            and bool(div.find("p", recursive=False))
            and not div.find(["img", "canvas", "svg", "button", "table", "input"])
            and not any(re.match(r"^(?:grid|flex|inline-flex|w-)", c) for c in cls)
        )
        if is_heading_intro or is_prose_article or is_single_prose_wrap:
            new_cls = [c for c in cls if not narrow_tw_re.match(c)]
            if len(new_cls) != len(cls):
                div["class"] = new_cls
                report["narrow_p_fixed"] += 1

    # 7. Strip text-wrap: balance & narrow prose max-width in inline <style> blocks
    for st in soup.find_all("style"):
        if st.get("id") == "cms-unified-shell":
            continue
        css_txt = st.string or ""
        if not css_txt:
            continue
        new_css, n_bal = re.subn(r"text-wrap\s*:\s*balance\s*;?", "text-wrap: normal;", css_txt, flags=re.I)
        if n_bal:
            report["balance_stripped"] += n_bal
        # Relax narrow hero/lead/prose paragraph max-width (50ch..78ch / 500px..820px) on pure prose selectors
        new_css = re.sub(
            r"(\.(?:lead|subtitle|hero-sub|hero-subtitle|section-lead|section-desc|section-intro|prose|chapter-lead|chapter-desc|intro|desc|copy)\b[^{]*\{[^}]*)max-width\s*:\s*(?:[5678]\dch|[5678]\d\dpx)\s*;",
            r"\1max-width: none;",
            new_css,
            flags=re.I,
        )
        if new_css != css_txt:
            st.string = new_css

    # 8. Safely guard inline <script> references to removed #theme-toggle so ZERO runtime JS errors occur
    for sc in soup.find_all("script"):
        js = sc.string or ""
        if "theme-toggle" not in js:
            continue
        # Guard direct document.getElementById('theme-toggle').addEventListener(...)
        js2 = re.sub(
            r"document\.getElementById\((['\"])theme-toggle\1\)\.addEventListener",
            r"document.getElementById(\1theme-toggle\1)?.addEventListener",
            js,
        )
        # Guard const btn = document.getElementById('theme-toggle'); ... btn.addEventListener / btn.textContent
        js2 = re.sub(
            r"(\b(?:btn|toggle|themeBtn|themeToggle)\b)\.(addEventListener|textContent|setAttribute|classList)",
            lambda m: (
                f"{m.group(1)}?.{m.group(2)}"
                if m.group(2) in ("addEventListener", "setAttribute")
                else f"({m.group(1)} && ({m.group(1)}.{m.group(2)}"
            )
            if False
            else m.group(0),
            js2,
        )
        # Simpler & 100% JS-valid guard: replace variable binding `document.getElementById('theme-toggle')` with safe fallback dummy element in memory!
        # Wait: even cleaner — if script binds `getElementById('theme-toggle')` without null-checking, provide an in-memory detached button ONLY inside that script's lookup:
        js2 = re.sub(
            r"document\.getElementById\((['\"])theme-toggle\1\)",
            r"(document.getElementById(\1theme-toggle\1) || document.createElement('button'))",
            js,
        )
        # Also guard theme-label if any script queries it
        if "theme-label" in js2:
            js2 = re.sub(
                r"document\.getElementById\((['\"])theme-label\1\)",
                r"(document.getElementById(\1theme-label\1) || document.createElement('span'))",
                js2,
            )
        if js2 != js:
            sc.string = js2

    # 9. Inject / update <style id="cms-unified-shell"> inside <head>
    head = soup.find("head")
    if head:
        for old_st in head.find_all("style", id="cms-unified-shell"):
            old_st.decompose()
        style_tag = soup.new_tag("style", id="cms-unified-shell")
        style_tag.string = CMS_UNIFIED_CSS
        head.append(style_tag)

    out = str(soup)
    if not DRY_RUN:
        html_path.write_text(out, "utf-8")
    return report


def normalize_mdx_dual_numbering(item_dir: Path) -> int:
    mdx_path = item_dir / "index.mdx"
    if not mdx_path.exists():
        return 0
    raw = mdx_path.read_text("utf-8", errors="replace")
    # Fix inline dual numbering in markdown headings like "## 01 · 一、xxx" or "## 01 一、xxx"
    pat = re.compile(r"^(#{2,4}\s+(?:0?\d{1,2})\s*[·\.\-—:/]?\s*)[一二三四五六七八九十]+[、\.．]\s*", re.M)
    new_raw, n = pat.subn(r"\1", raw)
    if n and not DRY_RUN:
        mdx_path.write_text(new_raw, "utf-8")
    return n


def main():
    totals = {
        "files": 0,
        "topbar_normalized": 0,
        "header_unified": 0,
        "footers_removed": 0,
        "dual_num_fixed": 0,
        "mdx_dual_fixed": 0,
        "br_fixed": 0,
        "narrow_p_fixed": 0,
        "balance_stripped": 0,
    }
    for col_dir in sorted(CONTENT_ROOT.iterdir()):
        if not col_dir.is_dir():
            continue
        col = col_dir.name
        for item_dir in sorted(col_dir.iterdir()):
            if not item_dir.is_dir():
                continue
            totals["mdx_dual_fixed"] += normalize_mdx_dual_numbering(item_dir)
            if not (item_dir / "index.html").exists():
                continue
            r = normalize_html_file(item_dir, col, item_dir.name)
            totals["files"] += 1
            for k in r:
                totals[k] += int(r[k])

    mode = "DRY-RUN" if DRY_RUN else "APPLIED"
    print(f"[{mode}] Summary:", totals)


if __name__ == "__main__":
    main()
