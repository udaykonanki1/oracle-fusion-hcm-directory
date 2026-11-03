# Oracle Fusion Cloud HCM — Tables & Columns Directory (`OEDMH`)

An interactive web directory for **Oracle Fusion Cloud Human Capital Management (HCM)** tables and views sourced directly from the official Oracle Help Center documentation (`https://docs.oracle.com/en/cloud/saas/human-resources/oedmh/toc.htm`).

## Key Features

1. **Instant Reverse Column Finder ("Which Table Has This Column?")**
   - Search across **15,653+ real columns** pre-loaded from **205 core Oracle HCM tables & views** (or expand to all **5,716** tables).
   - Supports exact match, partial match, comma-separated multi-column search (`PERSON_ID, ASSIGNMENT_ID`), and SQL wildcards (`%ELEMENT%`, `PAY_%_ID`).
   - One-click lookup chips for common Oracle HCM join keys (`PERSON_ID`, `ASSIGNMENT_ID`, `PERIOD_OF_SERVICE_ID`, `PAYROLL_RELATIONSHIP_ID`, `ELEMENT_TYPE_ID`, `ABSENCE_TYPE_ID`, `LEGAL_ENTITY_ID`, `ORGANIZATION_ID`, `JOB_ID`, `GRADE_ID`).

2. **Complete Official Oracle HCM Catalog (5,716 Tables & Views)**
   - Every table and view across all **34 Oracle HCM documentation chapters** (`Global Human Resources`, `Global Payroll`, `Absence Management`, `Benefits`, `Compensation`, `Time and Labor`, `Workforce Management`, `Recruiting`, `Performance Management`, `Goal Management`, `Profile Management`, `Fast Formula`, `HCM Extracts`, etc.).

3. **Oracle-Specific Multi-Facet Filters**
   - **Functional HCM Pillar**: Core HR (`PER`/`HR`), Payroll (`PAY`), Absence (`ANC`), Benefits (`BEN`), Compensation (`CMP`), Time & Labor (`HWM`/`HXT`), Talent (`HRT`/`HRG`/`HRA`), Recruiting (`IRC`), Fast Formula & Extracts (`FF`/`HRC`).
   - **Oracle Naming Convention Suffixes**: `_F` (Date-Effective), `_M` (Multi-Change Date-Effective), `_B` (Base Table), `_TL` (Translation Table), `_VL` (Translation View), `_DN` (Denormalized), `_V` (View), `BASE`.
   - **Column Data Type & Constraints**: `NUMBER`, `VARCHAR2`, `DATE`, `TIMESTAMP`, `CLOB/BLOB`, `Primary Key (PK)`, `Foreign Key (FK)`, `Indexed (IDX)`, `NOT NULL`, and `Flexfield Mapped (DFF)`.
   - **Noise Reduction**: One-click toggles to hide blank `ATTRIBUTE1..30` Descriptive Flexfield segments, standard `WHO` audit columns (`CREATED_BY`, `LAST_UPDATE_DATE`, etc.), and trailing-underscore shadow audit tables (`*_`).

4. **Deep Table Schema Inspector & SQL Generator**
   - Inspect all columns, Primary Keys, official & comment-inferred Foreign Key joins, database indexes, and official View SQL definitions.
   - Click any column inside a table to immediately see **all other tables containing that column**.
   - Click any `FK -> TARGET_TABLE` chip to jump directly to the referenced table's schema.

5. **Cross-Table Column Coverage Matrix & SQL Join Builder**
   - Compare multiple tables side-by-side to see which key columns exist in which tables and auto-generate Date-Effective (`TRUNC(SYSDATE) BETWEEN EFFECTIVE_START_DATE AND EFFECTIVE_END_DATE`) and Translation-safe (`LANGUAGE = USERENV('LANG')`) SQL joins.

---

## Quick Start

### Option 1: Run with Live Oracle Docs On-Demand Sync Server (Recommended)
```powershell
python server.py --port 8765
```
Then open **[http://localhost:8765](http://localhost:8765)** in your browser.
When running via `server.py`, clicking **Fetch Columns Live from Oracle Docs** on any of the 5,716 catalog objects (or using the **Oracle Docs Sync / Import** modal) will scrape the live schema directly from `docs.oracle.com` and permanently cache it into `data/oracle_hcm_tables.json` and `data/oracle_hcm_tables.js`.

### Option 2: Open Directly as a Standalone Webpage
Simply open `index.html` directly in any browser! All 205 core HCM schemas (15,653 columns) and the 5,716-object catalog are bundled in `data/oracle_hcm_tables.js` and `data/oracle_hcm_catalog.js` so it works offline without a server.

---

## Scraping Additional Tables via CLI (`scraper.py`)

```powershell
# Re-scrape or update the 205 core HCM preset tables
python scraper.py --preset core --workers 24

# Scrape all tables for a specific HCM module (e.g., Absence Management, Global Payroll, Benefits)
python scraper.py --module "Absence Management" --workers 24
python scraper.py --module "Time and Labor" --workers 24

# Scrape specific tables by name
python scraper.py --tables PER_ASSIGNMENT_EXTRA_INFO_M PAY_COST_ALLOCATIONS_F

# Scrape the entire 5,716-object Oracle HCM catalog
python scraper.py --all --workers 24
```
