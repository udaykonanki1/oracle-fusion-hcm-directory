#!/usr/bin/env python3
"""
Oracle Fusion Cloud HCM Tables & Views Scraper and Importer
============================================================
Scrapes official table and view definitions from Oracle Help Center:
https://docs.oracle.com/en/cloud/saas/human-resources/oedmh/toc.htm

Features:
- Parses the complete 5,700+ Table of Contents (TOC) across all 34 HCM modules.
- Scrapes full table schemas: Description, Schema, Object Owner, Object Type,
  Tablespace, Primary Keys, Foreign Keys (explicit + inferred from comments),
  Indexes, View SQL Queries, and all Columns (Datatype, Length, Precision,
  Not-Null, Comments, Flexfield mapping).
- Multi-threaded fetching with retry logic and incremental local caching.
- Exports both JSON (`data/oracle_hcm_tables.json`, `data/oracle_hcm_catalog.json`)
  and browser-ready JS bundles (`data/oracle_hcm_tables.js`, `data/oracle_hcm_catalog.js`)
  so the web directory runs both standalone (file://) and with the local API server.

Usage Examples:
  python scraper.py --preset core
  python scraper.py --module "Absence Management" --limit 50
  python scraper.py --tables PER_ALL_PEOPLE_F PER_ALL_ASSIGNMENTS_M PAY_RUN_RESULTS
  python scraper.py --all --workers 20
"""

import argparse
import concurrent.futures
import html as html_lib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

BASE_DOC_URL = "https://docs.oracle.com/en/cloud/saas/human-resources/oedmh/"
TOC_URL = f"{BASE_DOC_URL}toc.htm"

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
TOC_CACHE_FILE = DATA_DIR / "toc_cache.html"
CATALOG_JSON_FILE = DATA_DIR / "oracle_hcm_catalog.json"
CATALOG_JS_FILE = DATA_DIR / "oracle_hcm_catalog.js"
TABLES_JSON_FILE = DATA_DIR / "oracle_hcm_tables.json"
TABLES_JS_FILE = DATA_DIR / "oracle_hcm_tables.js"

# Curated list of the most important Oracle Fusion HCM Tables & Views across all key pillars
CORE_HCM_PRESET_TABLES = [
    # --- Global Human Resources (Core HR - Person, Worker, Names, Contacts, Documents, Users) ---
    "PER_PERSONS",
    "PER_ALL_PEOPLE_F",
    "PER_PERSON_NAMES_F",
    "PER_ALL_ASSIGNMENTS_M",
    "PER_PERIODS_OF_SERVICE",
    "PER_EMAIL_ADDRESSES",
    "PER_PHONES",
    "PER_NATIONAL_IDENTIFIERS",
    "PER_ADDRESSES_F",
    "PER_PERSON_ADDRESSES",
    "PER_PERSON_ADDR_USAGES_F",
    "PER_USERS",
    "PER_USER_ROLES",
    "PER_ROLES_DN",
    "PER_ROLES_DN_TL",
    "PER_ROLES_DN_VL",
    "PER_CITIZENSHIPS",
    "PER_PASSPORTS",
    "PER_VISAS_PERMITS_F",
    "PER_DRIVERS_LICENSES",
    "PER_IMAGES",
    "PER_CONTACT_RELSHIPS_F",
    "PER_DISABILITIES_F",
    "PER_ETHNICITIES",
    "PER_RELIGIONS",
    "PER_LEGISLATIVE_DATA_GROUPS",
    "PER_LEGISLATIVE_DATA_GROUPS_TL",
    "PER_LEGISLATIVE_DATA_GROUPS_VL",
    "PER_PERSON_TYPES",
    "PER_PERSON_TYPES_TL",
    "PER_PERSON_TYPES_VL",
    "PER_PERSON_TYPE_USAGES_M",
    "PER_ASSIGNMENT_SUPERVISORS_F",
    "PER_ASSIGNMENT_STATUS_TYPES",
    "PER_ASSIGNMENT_STATUS_TYPES_TL",
    "PER_ASSIGNMENT_STATUS_TYPES_VL",
    "PER_ASSIGN_WORK_MEASURES_F",
    "PER_CONTRACTS_F",
    "PER_ALL_POSITIONS_F",
    "PER_ALL_POSITIONS_F_TL",
    "PER_ALL_POSITIONS_F_VL",
    "HR_ALL_POSITIONS_F",
    "HR_ALL_POSITIONS_F_TL",
    "HR_ALL_POSITIONS_F_VL",
    "PER_JOBS_F",
    "PER_JOBS_F_TL",
    "PER_JOBS_F_VL",
    "PER_JOB_FAMILY_F",
    "PER_JOB_FAMILY_F_TL",
    "PER_GRADES_F",
    "PER_GRADES_F_TL",
    "PER_GRADES_F_VL",
    "PER_GRADE_LADDERS_F",
    "PER_GRADE_RATES_F",
    "PER_RATE_VALUES_F",
    "PER_RATES_F",
    "PER_RATES_F_TL",
    "PER_LOCATIONS",
    "PER_LOCATION_DETAILS_F",
    "PER_LOCATION_DETAILS_F_TL",
    "PER_LOCATION_DETAILS_F_VL",
    "PER_DEPARTMENTS",
    "PER_LEGAL_EMPLOYERS",
    "HR_ALL_ORGANIZATION_UNITS_F",
    "HR_ORGANIZATION_UNITS_F_TL",
    "HR_ORGANIZATION_V",
    "HR_ORG_UNIT_CLASSIFICATIONS_F",
    "PER_ORG_TREE_NODE_CF",
    "PER_DEPT_TREE_NODE_V",
    "PER_ACTIONS_B",
    "PER_ACTIONS_TL",
    "PER_ACTIONS_VL",
    "PER_ACTION_REASONS_B",
    "PER_ACTION_REASONS_TL",
    "PER_ACTION_REASONS_VL",
    "PER_ACTION_OCCURRENCES",
    "PER_DOCUMENTS_OF_RECORD",
    "PER_DOCUMENT_TYPES_B",
    "PER_DOCUMENT_TYPES_TL",
    "PER_DOCUMENT_TYPES_VL",
    "PER_CHK_ALLOCATED_CHECKLISTS",
    "PER_CHK_ALLOCATED_TASKS",
    "PER_SENIORITY_DATES_F",
    "PER_REPRESENTATIVE_AREAS_F",

    # --- Global Payroll & Payroll Interface ---
    "PAY_PAY_RELATIONSHIPS_DN",
    "PAY_REL_GROUPS_DN",
    "PAY_REL_GROUPS_F",
    "PAY_ASSIGNED_PAYROLLS_DN",
    "PAY_ALL_PAYROLLS_F",
    "PAY_TIME_PERIODS",
    "PAY_PAYROLL_ACTIONS",
    "PAY_PAYROLL_REL_ACTIONS",
    "PAY_ACTION_INTERLOCKS",
    "PAY_RUN_RESULTS",
    "PAY_RUN_RESULT_VALUES",
    "PAY_ELEMENT_TYPES_F",
    "PAY_ELEMENT_TYPES_TL",
    "PAY_ELEMENT_TYPES_VL",
    "PAY_ELE_CLASSIFICATIONS",
    "PAY_ELE_CLASSIFICATIONS_TL",
    "PAY_ELE_CLASSIFICATIONS_VL",
    "PAY_INPUT_VALUES_F",
    "PAY_INPUT_VALUES_TL",
    "PAY_INPUT_VALUES_VL",
    "PAY_ELEMENT_ENTRIES_F",
    "PAY_ELEMENT_ENTRY_VALUES_F",
    "PAY_ENTRY_USAGES",
    "PAY_BALANCE_TYPES",
    "PAY_BALANCE_TYPES_TL",
    "PAY_BALANCE_TYPES_VL",
    "PAY_BALANCE_DIMENSIONS",
    "PAY_DEFINED_BALANCES",
    "PAY_BALANCE_FEEDS_F",
    "PAY_PERSON_PAY_METHODS_F",
    "PAY_ORG_PAY_METHODS_F",
    "PAY_ORG_PAY_METHODS_TL",
    "PAY_ORG_PAY_METHODS_VL",
    "PAY_BANK_ACCOUNTS",
    "PAY_BANK_ACC_PRTY_USAGES",
    "PAY_PRE_PAYMENTS",
    "PAY_COST_ALLOCATIONS_F",
    "PAY_COST_ALLOC_ACCOUNTS",
    "PAY_COSTS",
    "PAY_FLOW_INSTANCES",
    "PAY_FLOWS_VL",
    "PAY_OBJECT_GROUPS",
    "PAY_CALC_TYPES",
    "PAY_VALUE_DEFINITIONS_F",
    "PAY_RANGE_ITEMS_F",

    # --- Absence Management ---
    "ANC_PER_ABS_ENTRIES",
    "ANC_PER_ABS_ENTRY_DTLS",
    "ANC_ABSENCE_TYPES_F",
    "ANC_ABSENCE_TYPES_F_TL",
    "ANC_ABSENCE_TYPES_VL",
    "ANC_ABSENCE_PLANS_F",
    "ANC_ABSENCE_PLANS_F_TL",
    "ANC_ABSENCE_PLANS_VL",
    "ANC_PER_ACCRUAL_ENTRIES",
    "ANC_PER_PLAN_ENROLLMENTS",
    "ANC_ABSENCE_REASONS_F",
    "ANC_ABSENCE_REASONS_F_TL",
    "ANC_ABSENCE_REASONS_VL",
    "ANC_ABSENCE_CATEGORIES_F",
    "ANC_ABSENCE_CATEGORIES_F_TL",
    "ANC_WORK_SCHED_ASSIGNMENTS",

    # --- Compensation ---
    "CMP_SALARY",
    "CMP_SALARY_BASES",
    "CMP_SALARY_BASES_TL",
    "CMP_SALARY_BASES_VL",
    "CMP_SALARY_COMPONENTS",
    "CMP_PLANS_B",
    "CMP_PLANS_TL",
    "CMP_PLANS_VL",
    "CMP_CWB_PERSON_INFO",
    "CMP_CWB_PERSON_RATES",
    "CMP_ATTRIBUTE_ELEMENTS",

    # --- Benefits ---
    "BEN_PRTT_ENRT_RSLT",
    "BEN_PL_F",
    "BEN_PL_TYP_F",
    "BEN_PGM_F",
    "BEN_OPT_F",
    "BEN_OIPL_F",
    "BEN_PER_IN_LER",
    "BEN_LER_F",
    "BEN_ELIG_PER_F",
    "BEN_PRTT_RT_VAL",
    "BEN_DPNT_CVG_ELIG_PRFL_F",

    # --- Time and Labor / Workforce Management ---
    "HWM_TM_REC",
    "HWM_TM_REC_GRP",
    "HWM_TM_REC_GRP_USAGES",
    "HWM_TM_ATRB_FLDS_B",
    "HWM_GRP_TYPE",
    "HXT_TM_HEADER",
    "HXT_TM_MTRX_ROW",

    # --- Talent: Performance, Goals, Profiles, Succession, Career Dev ---
    "HRA_EVALUATIONS",
    "HRA_EVAL_STEPS",
    "HRA_EVAL_PARTICIPANTS",
    "HRA_TMPL_PERIODS_B",
    "HRA_TMPL_PERIODS_TL",
    "HRA_TMPL_DEFNS_B",
    "HRA_TMPL_DEFNS_TL",
    "HRG_GOALS",
    "HRG_GOAL_PLANS_B",
    "HRG_GOAL_PLANS_TL",
    "HRG_GOAL_PLAN_GOALS",
    "HRT_PROFILES_B",
    "HRT_PROFILES_TL",
    "HRT_PROFILE_ITEMS",
    "HRT_CONTENT_TYPES_B",
    "HRT_CONTENT_TYPES_TL",
    "HRT_CONTENT_ITEMS_B",
    "HRT_CONTENT_ITEMS_TL",
    "HRM_PLANS",
    "HRM_PLAN_CANDIDATES",
    "HRD_DEV_GOALS",

    # --- Recruiting (Oracle Recruiting Cloud - ORC) ---
    "IRC_REQUISITIONS_B",
    "IRC_REQUISITIONS_TL",
    "IRC_REQUISITIONS_VL",
    "IRC_SUBMISSIONS",
    "IRC_CANDIDATES",
    "IRC_OFFERS",
    "IRC_PHASES_B",
    "IRC_PHASES_TL",
    "IRC_STATES_B",
    "IRC_STATES_TL",
    "IRC_JA_EXTRA_INFO",

    # --- Fast Formula, Extracts & HCM Common ---
    "FF_FORMULAS_F",
    "FF_FORMULAS_TL",
    "FF_FORMULAS_VL",
    "FF_FORMULA_TYPES",
    "FF_DATABASE_ITEMS",
    "FF_USER_ENTITIES",
    "FF_GLOBALS_F",
    "FF_USER_TABLES",
    "FF_USER_COLUMNS",
    "FF_USER_ROWS_F",
    "FF_USER_COLUMN_INSTANCES_F",
    "PAY_REPORT_DEFINITIONS",
    "PAY_REPORT_DEFINITIONS_TL",
    "PAY_REPORT_DEFINITIONS_VL",
    "HRC_LOADER_BATCH_HEADER",
    "HRC_LOADER_BATCH_LINES",
    "HRC_INTEGRATION_KEY_MAP",
    "HRC_TXN_HEADER",
    "HRC_TXN_DATA",
]


def classify_suffix(name: str, obj_type: str) -> str:
    """Classify Oracle Fusion table/view naming convention suffix."""
    if name.endswith("_"):
        return "_ (Audit)"
    if obj_type == "VIEW" or name.endswith("_VL") or name.endswith("_V"):
        if name.endswith("_VL"):
            return "_VL"
        return "_V"
    if name.endswith("_F"):
        return "_F"
    if name.endswith("_M"):
        return "_M"
    if name.endswith("_TL") or name.endswith("_F_TL"):
        return "_TL"
    if name.endswith("_B"):
        return "_B"
    if name.endswith("_DN"):
        return "_DN"
    if name.endswith("_ALL"):
        return "_ALL"
    return "BASE"


def infer_owner_prefix(name: str) -> str:
    """Extract schema/object owner prefix from Oracle object name (e.g., PER, PAY, ANC)."""
    parts = name.split("_")
    return parts[0] if parts else "FUSION"


def clean_html_text(raw: str) -> str:
    """Strip HTML tags and normalize whitespace."""
    if not raw:
        return ""
    text = re.sub(r"<[^>]+>", " ", raw)
    text = html_lib.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def fetch_url(url: str, retries: int = 3, timeout: int = 20) -> str:
    """Fetch HTML content from URL with retries."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    }
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except Exception as e:
            last_err = e
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def ensure_toc_html() -> str:
    """Ensure toc_cache.html exists locally or download from Oracle Docs."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if TOC_CACHE_FILE.exists() and TOC_CACHE_FILE.stat().st_size > 100_000:
        return TOC_CACHE_FILE.read_text(encoding="utf-8", errors="replace")

    print(f"[TOC] Downloading Oracle HCM Table of Contents from {TOC_URL} ...")
    html = fetch_url(TOC_URL, timeout=30)
    TOC_CACHE_FILE.write_text(html, encoding="utf-8")
    return html


def parse_toc(toc_html: str) -> List[Dict]:
    """Parse the Oracle HCM toc.htm into a complete catalog of tables and views."""
    chapter_blocks = re.split(r'<li><span class="wrap">(\d+\s+[^<]+)</span>', toc_html)
    catalog = []
    seen = set()

    for i in range(1, len(chapter_blocks), 2):
        chap_raw = chapter_blocks[i].strip()
        chap_name = re.sub(r"^\d+\s+", "", chap_raw).strip()
        content = chapter_blocks[i + 1]

        sub_blocks = re.split(r'<li><span class="wrap">(Tables|Views)</span>', content)
        if len(sub_blocks) > 1:
            for j in range(1, len(sub_blocks), 2):
                obj_category = "TABLE" if sub_blocks[j] == "Tables" else "VIEW"
                sub_content = sub_blocks[j + 1]
                items = re.findall(r'<a href="([^"]+\.html)(?:#[^"]*)?">([^<]+)</a>', sub_content)
                for href, name in items:
                    name = name.strip()
                    key = (name, href)
                    if key in seen:
                        continue
                    seen.add(key)
                    catalog.append({
                        "name": name,
                        "module": chap_name,
                        "objectType": obj_category,
                        "suffix": classify_suffix(name, obj_category),
                        "owner": infer_owner_prefix(name),
                        "href": href,
                        "isAudit": name.endswith("_"),
                    })
    return catalog


def parse_table_or_view_html(html: str, meta: Dict) -> Dict:
    """
    Parse an Oracle Help Center table or view HTML page into structured schema JSON.
    Extracts:
    - description, schema, owner, objectType, tablespace
    - primaryKey (name, columns)
    - columns (name, datatype, length, precision, notNull, comments, flexfield, isPK, isFK, fkTarget, isIndexed)
    - foreignKeys (table, foreignTable, column)
    - indexes (name, uniqueness, tablespace, columns)
    - query (SQL statement for views)
    """
    name = meta["name"]
    module = meta.get("module", "Global Human Resources")
    href = meta.get("href", "")

    # 1. Description
    desc = ""
    meta_desc = re.search(r'<meta\s+name="description"\s+content="([^"]*)"', html)
    if meta_desc:
        desc = clean_html_text(meta_desc.group(1))
    if not desc:
        body_p = re.search(r'<div class="body">\s*<p class="shortdesc">.*?</p>\s*<p class="p">(.*?)</p>', html, re.S)
        if body_p:
            desc = clean_html_text(body_p.group(1))
    # Replace mojibake question marks like "person?s" -> "person's"
    desc = re.sub(r"([a-zA-Z])\?([a-zA-Z])", r"\1'\2", desc)

    # 2. Details section
    schema = "FUSION"
    owner = meta.get("owner") or infer_owner_prefix(name)
    obj_type = meta.get("objectType", "TABLE")
    tablespace = ""

    details_sec = re.search(r'<h2 class="title sectiontitle">Details</h2>(.*?)</section>', html, re.S)
    if details_sec:
        det_text = details_sec.group(1)
        m_schema = re.search(r"Schema:\s*([A-Z0-9_]+)", det_text)
        if m_schema:
            schema = m_schema.group(1).strip()
        m_owner = re.search(r"Object owner:\s*([A-Z0-9_]+)", det_text)
        if m_owner:
            owner = m_owner.group(1).strip()
        m_type = re.search(r"Object type:\s*([A-Z0-9_]+)", det_text)
        if m_type:
            obj_type = m_type.group(1).strip()
        m_ts = re.search(r"Tablespace:\s*([A-Z0-9_]+)", det_text)
        if m_ts:
            tablespace = m_ts.group(1).strip()

    # 3. Primary Key section
    pk_name = ""
    pk_columns = []
    pk_set = set()
    pk_sec = re.search(r'<table[^>]*summary="Primary Key"[^>]*>(.*?)</table>', html, re.S)
    if pk_sec:
        tbody = re.search(r"<tbody[^>]*>(.*?)</tbody>", pk_sec.group(1), re.S)
        if tbody:
            cells = re.findall(r"<td[^>]*>(.*?)</td>", tbody.group(1), re.S)
            if len(cells) >= 2:
                pk_name = clean_html_text(cells[0])
                raw_cols = clean_html_text(cells[1])
                pk_columns = [c.strip() for c in raw_cols.split(",") if c.strip()]
                pk_set = set(pk_columns)

    # 4. Foreign Keys section
    foreign_keys = []
    fk_col_map: Dict[str, List[str]] = {}
    fk_sec = re.search(r'<table[^>]*summary="Foreign Keys"[^>]*>(.*?)</table>', html, re.S)
    if fk_sec:
        tbody = re.search(r"<tbody[^>]*>(.*?)</tbody>", fk_sec.group(1), re.S)
        if tbody:
            rows = re.findall(r"<tr[^>]*>(.*?)</tr>", tbody.group(1), re.S)
            for r in rows:
                cells = [clean_html_text(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)]
                if len(cells) >= 3:
                    src_tbl, f_tbl, fk_col = cells[0].upper(), cells[1].upper(), cells[2].upper()
                    foreign_keys.append({
                        "table": src_tbl,
                        "foreignTable": f_tbl,
                        "column": fk_col,
                    })
                    target = f_tbl if src_tbl == name.upper() else src_tbl
                    for col_part in [c.strip() for c in fk_col.split(",") if c.strip()]:
                        fk_col_map.setdefault(col_part, [])
                        if target not in fk_col_map[col_part]:
                            fk_col_map[col_part].append(target)

    # 5. Indexes section
    indexes = []
    indexed_cols_set = set()
    idx_sec = re.search(r'<table[^>]*summary="Indexes"[^>]*>(.*?)</table>', html, re.S)
    if idx_sec:
        tbody = re.search(r"<tbody[^>]*>(.*?)</tbody>", idx_sec.group(1), re.S)
        if tbody:
            rows = re.findall(r"<tr[^>]*>(.*?)</tr>", tbody.group(1), re.S)
            for r in rows:
                cells = [clean_html_text(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)]
                if len(cells) >= 4:
                    idx_name, uniq, idx_ts, idx_cols = cells[0], cells[1], cells[2], cells[3]
                    indexes.append({
                        "name": idx_name,
                        "uniqueness": uniq,
                        "tablespace": idx_ts,
                        "columns": idx_cols,
                    })
                    for token in re.findall(r"[A-Z0-9_]{3,}", idx_cols.upper()):
                        if token != "UPPER" and token != "LOWER":
                            indexed_cols_set.add(token)

    # 6. Query section (for Views)
    view_query = ""
    q_sec = re.search(r'<table[^>]*summary="Query"[^>]*>(.*?)</table>', html, re.S)
    if q_sec:
        tbody = re.search(r"<tbody[^>]*>(.*?)</tbody>", q_sec.group(1), re.S)
        if tbody:
            p_lines = [clean_html_text(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", tbody.group(1), re.S)]
            view_query = "\n".join(line for line in p_lines if line)

    # 7. Columns section
    columns = []
    col_sec = re.search(r'<table[^>]*summary="Columns"[^>]*>(.*?)</table>', html, re.S)
    if col_sec:
        thead = re.search(r"<thead[^>]*>(.*?)</thead>", col_sec.group(1), re.S)
        headers = [clean_html_text(th).lower() for th in re.findall(r"<th[^>]*>(.*?)</th>", thead.group(1), re.S)] if thead else []
        tbody = re.search(r"<tbody[^>]*>(.*?)</tbody>", col_sec.group(1), re.S)
        if tbody:
            if len(headers) == 1 and headers[0] == "name":
                # View column format: single <td> containing <p class="p">COL_NAME</p>
                p_cols = [clean_html_text(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", tbody.group(1), re.S)]
                for c_name in p_cols:
                    if not c_name:
                        continue
                    c_upper = c_name.upper()
                    # Infer data type for view columns from naming conventions
                    inferred_dt = "VARCHAR2"
                    if c_upper.endswith("_ID") or c_upper == "OBJECT_VERSION_NUMBER" or c_upper.endswith("_NUMBER") and "PERSON_NUMBER" not in c_upper:
                        inferred_dt = "NUMBER"
                    elif "DATE" in c_upper:
                        inferred_dt = "DATE"
                    columns.append({
                        "name": c_upper,
                        "datatype": inferred_dt,
                        "length": "",
                        "precision": "",
                        "notNull": c_upper in pk_set,
                        "comments": "View column projected from underlying base/translation tables.",
                        "flexfield": "",
                        "isPK": c_upper in pk_set,
                        "isFK": c_upper in fk_col_map,
                        "fkTargets": fk_col_map.get(c_upper, []),
                        "isIndexed": c_upper in indexed_cols_set,
                    })
            else:
                # Standard Table column format: map dynamically by header name
                # (Oracle Docs omits Length, Precision, or Flexfield-mapping columns when all rows are empty)
                rows = re.findall(r"<tr[^>]*>(.*?)</tr>", tbody.group(1), re.S)
                for r in rows:
                    cells = [clean_html_text(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)]
                    if not cells or len(cells) < 2:
                        continue
                    row_map = {}
                    for idx, val in enumerate(cells):
                        h_key = headers[idx] if idx < len(headers) else f"col_{idx}"
                        row_map[h_key] = val

                    c_name = row_map.get("name", cells[0]).upper()
                    if not c_name:
                        continue
                    c_dt = row_map.get("datatype", cells[1] if len(cells) > 1 else "VARCHAR2").upper() or "VARCHAR2"
                    c_len = row_map.get("length", "")
                    c_prec = row_map.get("precision", "")
                    c_nn = row_map.get("not-null", "").lower().startswith("y")
                    c_comm = re.sub(r"([a-zA-Z])\?([a-zA-Z])", r"\1'\2", row_map.get("comments", ""))
                    c_ff = row_map.get("flexfield-mapping", "")

                    # Check if comments explicitly mention Foreign key to <TABLE>
                    fk_targets = list(fk_col_map.get(c_name, []))
                    fk_comment_matches = re.findall(
                        r"(?:foreign\s+key\s+to|references\s+table|references)\s+([A-Z][A-Z0-9_]{3,})",
                        c_comm,
                        re.I,
                    )
                    for m_fk in fk_comment_matches:
                        t_up = m_fk.upper().rstrip(".")
                        if t_up not in ("THE", "TABLE", "THIS", "ROW", "ENTITY") and t_up not in fk_targets:
                            fk_targets.append(t_up)

                    is_pk = c_name in pk_set
                    is_fk = len(fk_targets) > 0
                    columns.append({
                        "name": c_name,
                        "datatype": c_dt,
                        "length": c_len,
                        "precision": c_prec,
                        "notNull": c_nn,
                        "comments": c_comm,
                        "flexfield": c_ff,
                        "isPK": is_pk,
                        "isFK": is_fk,
                        "fkTargets": fk_targets,
                        "isIndexed": c_name in indexed_cols_set or is_pk,
                    })

    return {
        "name": name,
        "module": module,
        "schema": schema,
        "owner": owner,
        "objectType": obj_type,
        "suffix": classify_suffix(name, obj_type),
        "tablespace": tablespace,
        "description": desc,
        "href": href,
        "docUrl": f"{BASE_DOC_URL}{href}" if href else BASE_DOC_URL,
        "primaryKey": {
            "name": pk_name,
            "columns": pk_columns,
        },
        "foreignKeys": foreign_keys,
        "indexes": indexes,
        "viewQuery": view_query,
        "columnCount": len(columns),
        "columns": columns,
    }


def save_outputs(catalog: List[Dict], tables_dict: Dict[str, Dict]) -> None:
    """Save catalog and scraped tables to both JSON and JS files, merging any concurrent disk updates."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    if TABLES_JSON_FILE.exists():
        try:
            on_disk = json.loads(TABLES_JSON_FILE.read_text(encoding="utf-8"))
            for t in on_disk:
                if t.get("name") and t["name"] not in tables_dict:
                    tables_dict[t["name"]] = t
        except Exception:
            pass

    # Sort tables alphabetically
    sorted_tables = [tables_dict[k] for k in sorted(tables_dict.keys())]

    # Mark in catalog which items have full column details loaded
    scraped_names = set(tables_dict.keys())
    for item in catalog:
        item["hasColumns"] = item["name"] in scraped_names

    # Write JSON files
    CATALOG_JSON_FILE.write_text(json.dumps(catalog, indent=2), encoding="utf-8")
    TABLES_JSON_FILE.write_text(json.dumps(sorted_tables, indent=2), encoding="utf-8")

    # Write JS bundle files so index.html works seamlessly over file:// and GitHub Pages (<2MB per file)
    CATALOG_JS_FILE.write_text(
        f"window.ORACLE_HCM_CATALOG = {json.dumps(catalog, separators=(',', ':'))};\n",
        encoding="utf-8",
    )
    raw_tables_json = json.dumps(sorted_tables, separators=(",", ":"))
    TABLES_JS_FILE.write_text(
        f"window.ORACLE_HCM_TABLES = {raw_tables_json};\n",
        encoding="utf-8",
    )
    import base64
    import gzip

    gz_b64 = base64.b64encode(gzip.compress(raw_tables_json.encode("utf-8"), compresslevel=9)).decode("ascii")
    mid = len(gz_b64) // 2
    (DATA_DIR / "oracle_hcm_tables_gz_1.js").write_text(
        f'window.ORACLE_HCM_TABLES_GZ_1 = "{gz_b64[:mid]}";\n',
        encoding="utf-8",
    )
    (DATA_DIR / "oracle_hcm_tables_gz_2.js").write_text(
        f'window.ORACLE_HCM_TABLES_GZ_2 = "{gz_b64[mid:]}";\n',
        encoding="utf-8",
    )
    print(f"[SAVE] Wrote {len(catalog)} catalog objects and {len(sorted_tables)} detailed schemas to {DATA_DIR}")


def scrape_single_item(item: Dict) -> Tuple[str, Optional[Dict], Optional[str]]:
    """Worker function to fetch and parse a single table/view from Oracle Docs."""
    url = f"{BASE_DOC_URL}{item['href']}"
    try:
        html = fetch_url(url)
        parsed = parse_table_or_view_html(html, item)
        return item["name"], parsed, None
    except Exception as e:
        return item["name"], None, str(e)


def main():
    parser = argparse.ArgumentParser(description="Oracle Fusion Cloud HCM Tables & Views Scraper")
    parser.add_argument("--preset", choices=["core"], help="Scrape curated core HCM tables across all modules")
    parser.add_argument("--module", type=str, help="Scrape tables from a specific HCM module name (e.g. 'Absence Management')")
    parser.add_argument("--tables", nargs="+", help="Specific table/view names to scrape")
    parser.add_argument("--all", action="store_true", help="Scrape all tables and views in the catalog")
    parser.add_argument("--include-audit", action="store_true", help="Include shadow audit tables ending with '_' when scraping by module/all")
    parser.add_argument("--limit", type=int, default=0, help="Max number of tables to scrape in this run")
    parser.add_argument("--workers", type=int, default=20, help="Number of parallel download threads (default: 20)")
    parser.add_argument("--force", action="store_true", help="Re-scrape tables even if already cached locally")
    args = parser.parse_args()

    toc_html = ensure_toc_html()
    catalog = parse_toc(toc_html)
    print(f"[TOC] Parsed {len(catalog)} total tables & views across Oracle Fusion HCM.")

    # Load existing scraped tables if available
    tables_dict: Dict[str, Dict] = {}
    if TABLES_JSON_FILE.exists():
        try:
            existing = json.loads(TABLES_JSON_FILE.read_text(encoding="utf-8"))
            for t in existing:
                tables_dict[t["name"]] = t
            print(f"[CACHE] Loaded {len(tables_dict)} existing table schemas from {TABLES_JSON_FILE.name}")
        except Exception as e:
            print(f"[WARN] Could not load existing cache: {e}")

    # Build lookup map from catalog (prefer non-audit exact match)
    catalog_by_name: Dict[str, Dict] = {}
    for item in catalog:
        if item["name"] not in catalog_by_name:
            catalog_by_name[item["name"]] = item

    # Determine target items to scrape
    targets: List[Dict] = []
    if args.preset == "core":
        for tname in CORE_HCM_PRESET_TABLES:
            t_up = tname.upper()
            if t_up in catalog_by_name:
                targets.append(catalog_by_name[t_up])
    if args.tables:
        for tname in args.tables:
            t_up = tname.upper()
            if t_up in catalog_by_name:
                targets.append(catalog_by_name[t_up])
            else:
                print(f"[WARN] Table '{t_up}' not found in Oracle HCM TOC.")
    if args.module:
        mod_lower = args.module.lower()
        for item in catalog:
            if mod_lower in item["module"].lower():
                if not args.include_audit and item["isAudit"]:
                    continue
                targets.append(item)
    if args.all:
        for item in catalog:
            if not args.include_audit and item["isAudit"]:
                continue
            targets.append(item)

    # Deduplicate targets and filter out already cached unless --force
    unique_targets = []
    seen_names = set()
    for t in targets:
        if t["name"] in seen_names:
            continue
        seen_names.add(t["name"])
        if not args.force and t["name"] in tables_dict and tables_dict[t["name"]].get("columnCount", 0) > 0:
            continue
        unique_targets.append(t)

    if args.limit and args.limit > 0:
        unique_targets = unique_targets[: args.limit]

    if not unique_targets:
        print("[INFO] No new tables to scrape. Updating catalog and JS bundles...")
        save_outputs(catalog, tables_dict)
        return

    print(f"[SCRAPE] Fetching {len(unique_targets)} tables/views from docs.oracle.com using {args.workers} threads...")
    start_t = time.time()
    completed = 0
    failed = 0

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as executor:
            future_to_item = {executor.submit(scrape_single_item, item): item for item in unique_targets}
            for future in concurrent.futures.as_completed(future_to_item):
                name, parsed, err = future.result()
                completed += 1
                if parsed:
                    tables_dict[name] = parsed
                    if completed % 25 == 0 or completed == len(unique_targets):
                        elapsed = time.time() - start_t
                        rate = completed / max(0.1, elapsed)
                        eta = (len(unique_targets) - completed) / max(0.1, rate)
                        print(
                            f"  [{completed}/{len(unique_targets)}] Scraped {name} ({parsed['columnCount']} cols) "
                            f"- {elapsed:.1f}s ({rate:.1f} tbl/s, ETA ~{eta:.0f}s)"
                        )
                    # Auto-checkpoint every 150 tables so progress is saved & live-synced to the UI
                    if completed % 150 == 0 and completed < len(unique_targets):
                        save_outputs(catalog, tables_dict)
                else:
                    failed += 1
                    print(f"  [ERROR] {name}: {err}")
    except KeyboardInterrupt:
        print("\n[INTERRUPT] Saving progress scraped so far before exiting...")
        save_outputs(catalog, tables_dict)
        return

    total_cols = sum(t.get("columnCount", 0) for t in tables_dict.values())
    print(f"[DONE] Scraped {completed - failed} tables ({failed} failed). Total cached tables: {len(tables_dict)} ({total_cols:,} total columns).")
    save_outputs(catalog, tables_dict)


if __name__ == "__main__":
    main()
