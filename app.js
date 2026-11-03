/**
 * Oracle Fusion Cloud HCM — Tables & Columns Directory (app.js)
 * =============================================================
 * Provides:
 * 1. Instant Reverse Column Lookup ("Which table has this column?") across 15,650+ columns
 * 2. Complete 5,716-object Official Oracle HCM Catalog Explorer
 * 3. Cross-Table Column Presence Matrix & Date-Effective SQL Join Generator
 * 4. Deep Schema Inspector (Columns, PK/FK Relationships, Indexes, View SQL)
 * 5. Live on-demand scraping from docs.oracle.com (via server.py or browser fallback)
 */

(function () {
  "use strict";

  const BASE_DOC_URL = "https://docs.oracle.com/en/cloud/saas/human-resources/oedmh/";

  // Standard Oracle Fusion WHO Audit Columns
  const WHO_COLUMNS = new Set([
    "CREATED_BY",
    "CREATION_DATE",
    "LAST_UPDATED_BY",
    "LAST_UPDATE_DATE",
    "LAST_UPDATE_LOGIN",
    "OBJECT_VERSION_NUMBER",
    "SEED_DATA_SOURCE",
    "ORA_SEED_SET1",
    "ORA_SEED_SET2",
  ]);

  // High-priority core tables to boost in search relevance
  const PRIORITY_TABLES = new Set([
    "PER_ALL_PEOPLE_F",
    "PER_ALL_ASSIGNMENTS_M",
    "PER_PERSON_NAMES_F",
    "PER_PERSONS",
    "PER_PERIODS_OF_SERVICE",
    "PER_EMAIL_ADDRESSES",
    "PER_PHONES",
    "PER_NATIONAL_IDENTIFIERS",
    "PER_USERS",
    "HR_ALL_ORGANIZATION_UNITS_F",
    "PER_JOBS_F",
    "PER_GRADES_F",
    "HR_ALL_POSITIONS_F",
    "PER_LOCATIONS",
    "PAY_PAY_RELATIONSHIPS_DN",
    "PAY_RUN_RESULTS",
    "PAY_RUN_RESULT_VALUES",
    "PAY_ELEMENT_ENTRIES_F",
    "PAY_ELEMENT_TYPES_F",
    "PAY_PAYROLL_ACTIONS",
    "PAY_PAYROLL_REL_ACTIONS",
    "ANC_PER_ABS_ENTRIES",
    "ANC_ABSENCE_TYPES_F",
    "CMP_SALARY",
    "BEN_PRTT_ENRT_RSLT",
    "HWM_TM_REC",
    "IRC_REQUISITIONS_B",
    "IRC_SUBMISSIONS",
    "HRT_PROFILES_B",
    "HRG_GOALS",
    "HRA_EVALUATIONS",
  ]);

  // State
  const state = {
    mode: "columns", // "columns" | "tables" | "matrix"
    query: "",
    scope: "all", // "all" | "col_name" | "table_name" | "comments"
    exactMatch: false,
    pillar: "ALL",
    module: "ALL",
    owner: "ALL",
    objType: "ALL",
    suffixes: new Set(),
    datatype: "ALL",
    pkOnly: false,
    fkOnly: false,
    indexedOnly: false,
    notNullOnly: false,
    dffOnly: false,
    hideDffSegments: true,
    hideWhoColumns: false,
    hideAuditTables: true,
    onlyLoadedTables: false,

    // Pagination
    colRenderLimit: 150,
    tblRenderLimit: 120,

    // Selected Inspector Table
    selectedTableName: "PER_ALL_PEOPLE_F",
    activeInspTab: "cols",
    inspColQuery: "",
    inspColTypeFilter: "ALL",

    // Server status
    serverOnline: false,
  };

  // Data Stores
  let catalogList = [];
  let catalogByName = new Map();
  let tablesByName = new Map();
  let allColumns = [];

  // Filtered Caches
  let filteredColumns = [];
  let filteredTables = [];

  // =========================================================================
  // 1. Data Indexing & Classification Helpers
  // =========================================================================

  function mapToPillar(moduleName, ownerPrefix) {
    const mod = (moduleName || "").toLowerCase();
    const own = (ownerPrefix || "").toUpperCase();

    if (mod.includes("payroll") || own === "PAY") return "PAYROLL";
    if (mod.includes("absence") || own === "ANC") return "ABSENCE";
    if (mod.includes("benefit") || own === "BEN") return "BENEFITS";
    if (mod.includes("compensation") || own === "CMP") return "COMPENSATION";
    if (
      mod.includes("time and labor") ||
      mod.includes("workforce management") ||
      mod.includes("workforce scheduling") ||
      own === "HWM" ||
      own === "HXT" ||
      own === "HTS"
    ) {
      return "TIME_LABOR";
    }
    if (
      mod.includes("performance") ||
      mod.includes("goal") ||
      mod.includes("profile") ||
      mod.includes("succession") ||
      mod.includes("talent") ||
      mod.includes("career") ||
      own === "HRT" ||
      own === "HRG" ||
      own === "HRA" ||
      own === "HRM" ||
      own === "HRD"
    ) {
      return "TALENT";
    }
    if (mod.includes("recruiting") || own === "IRC") return "RECRUITING";
    if (
      mod.includes("fast formula") ||
      mod.includes("extract") ||
      mod.includes("common") ||
      own === "FF" ||
      own === "HRC"
    ) {
      return "FF_EXTRACTS";
    }
    if (
      mod.includes("global human resources") ||
      mod.includes("directory") ||
      own === "PER" ||
      own === "HR"
    ) {
      return "CORE_HR";
    }
    return "CORE_HR";
  }

  function isDffAttributeColumn(colName) {
    return (
      /^(ATTRIBUTE|PER_INFORMATION|ASS_ATTRIBUTE|ANC_ATTRIBUTE|PAY_ATTRIBUTE|BEN_ATTRIBUTE|CMP_ATTRIBUTE|HRT_ATTRIBUTE|IRC_ATTRIBUTE|GLOBAL_ATTRIBUTE|INFORMATION)/i.test(
        colName
      ) && /\d+$/.test(colName)
    ) || /^(ATTRIBUTE_CATEGORY|ATTRIBUTE_NUMBER\d+|ATTRIBUTE_DATE\d+|ATTRIBUTE_TIMESTAMP\d+)$/i.test(colName);
  }

  function formatDatatype(col) {
    const dt = col.datatype || "VARCHAR2";
    if (col.length) return `${dt}(${col.length})`;
    if (col.precision) return `${dt}(${col.precision})`;
    return dt;
  }

  function initializeData() {
    const rawCatalog = window.ORACLE_HCM_CATALOG || [];
    const rawTables = window.ORACLE_HCM_TABLES || [];

    tablesByName.clear();
    for (const t of rawTables) {
      t.pillar = mapToPillar(t.module, t.owner);
      t.isAudit = t.name.endsWith("_");
      tablesByName.set(t.name, t);
    }

    catalogList = [];
    catalogByName.clear();

    for (const item of rawCatalog) {
      const loaded = tablesByName.get(item.name);
      const enriched = {
        name: item.name,
        module: item.module || (loaded ? loaded.module : "Global Human Resources"),
        owner: (loaded && loaded.owner) || item.owner || item.name.split("_")[0],
        objectType: (loaded && loaded.objectType) || item.objectType || "TABLE",
        suffix: (loaded && loaded.suffix) || item.suffix || "BASE",
        href: item.href || (loaded ? loaded.href : ""),
        isAudit: item.name.endsWith("_"),
        hasColumns: Boolean(loaded && loaded.columns && loaded.columns.length > 0),
        columnCount: loaded ? loaded.columnCount : 0,
        description: loaded ? loaded.description : "",
        pillar: mapToPillar(item.module, item.owner),
      };
      catalogList.push(enriched);
      if (!catalogByName.has(enriched.name)) {
        catalogByName.set(enriched.name, enriched);
      }
    }

    // Make sure any table in tablesByName not in catalogList is also added
    for (const [name, t] of tablesByName.entries()) {
      if (!catalogByName.has(name)) {
        const entry = {
          name: t.name,
          module: t.module,
          owner: t.owner,
          objectType: t.objectType,
          suffix: t.suffix,
          href: t.href,
          isAudit: t.name.endsWith("_"),
          hasColumns: true,
          columnCount: t.columnCount,
          description: t.description,
          pillar: t.pillar,
        };
        catalogList.push(entry);
        catalogByName.set(name, entry);
      }
    }

    rebuildColumnIndex();
    populateFilterDropdowns();
    updateStatsCounters();
  }

  function rebuildColumnIndex() {
    allColumns = [];
    for (const t of tablesByName.values()) {
      const cols = t.columns || [];
      const isPriorityTable = PRIORITY_TABLES.has(t.name);
      for (const c of cols) {
        allColumns.push({
          name: c.name,
          tableName: t.name,
          module: t.module,
          pillar: t.pillar,
          owner: t.owner,
          objectType: t.objectType,
          suffix: t.suffix,
          isAuditTable: t.isAudit,
          isPriorityTable: isPriorityTable,
          datatype: c.datatype || "VARCHAR2",
          datatypeFormatted: formatDatatype(c),
          length: c.length || "",
          precision: c.precision || "",
          notNull: Boolean(c.notNull),
          comments: c.comments || "",
          flexfield: c.flexfield || "",
          isPK: Boolean(c.isPK),
          isFK: Boolean(c.isFK),
          fkTargets: c.fkTargets || [],
          isIndexed: Boolean(c.isIndexed),
          isDFF: Boolean(c.flexfield),
          isDffSegment: isDffAttributeColumn(c.name),
          isWho: WHO_COLUMNS.has(c.name),
        });
      }
    }
  }

  function populateFilterDropdowns() {
    // 1. Modules dropdown
    const modCounts = new Map();
    for (const item of catalogList) {
      modCounts.set(item.module, (modCounts.get(item.module) || 0) + 1);
    }
    const sortedModules = Array.from(modCounts.entries()).sort((a, b) => a[0].localeCompare(b[0]));

    const modSelect = document.getElementById("filter-module-select");
    const batchModSelect = document.getElementById("batch-sync-module");
    modSelect.innerHTML = `<option value="ALL">All ${sortedModules.length} HCM Modules (${catalogList.length.toLocaleString()})</option>`;
    batchModSelect.innerHTML = "";

    for (const [mod, count] of sortedModules) {
      const opt = document.createElement("option");
      opt.value = mod;
      opt.textContent = `${mod} (${count})`;
      modSelect.appendChild(opt);

      const batchOpt = document.createElement("option");
      batchOpt.value = mod;
      batchOpt.textContent = `${mod} (${count} objects)`;
      if (mod === "Global Human Resources") batchOpt.selected = true;
      batchModSelect.appendChild(batchOpt);
    }

    // 2. Object Owners dropdown
    const ownerCounts = new Map();
    for (const item of catalogList) {
      if (item.owner) {
        ownerCounts.set(item.owner, (ownerCounts.get(item.owner) || 0) + 1);
      }
    }
    const sortedOwners = Array.from(ownerCounts.entries()).sort((a, b) => b[1] - a[1]);
    const ownerSelect = document.getElementById("filter-owner-select");
    ownerSelect.innerHTML = `<option value="ALL">All Object Owners / Prefixes</option>`;
    for (const [own, count] of sortedOwners) {
      const opt = document.createElement("option");
      opt.value = own;
      opt.textContent = `${own} (${count.toLocaleString()} objects)`;
      ownerSelect.appendChild(opt);
    }
  }

  function updateStatsCounters() {
    const colCountEl = document.getElementById("nav-col-count");
    const tblCountEl = document.getElementById("nav-tbl-count");
    const sidebarStats = document.getElementById("sidebar-stats");

    colCountEl.textContent = allColumns.length.toLocaleString();
    tblCountEl.textContent = catalogList.length.toLocaleString();
    sidebarStats.innerHTML = `
      <div><strong>${tablesByName.size.toLocaleString()}</strong> Detailed Schemas &bull; <strong>${allColumns.length.toLocaleString()}</strong> Columns</div>
      <div><strong>${catalogList.length.toLocaleString()}</strong> Total Official Oracle HCM Objects</div>
    `;
  }

  // =========================================================================
  // 2. Search & Multi-Facet Filtering Engine
  // =========================================================================

  function buildSearchMatcher(rawQuery, exactMatch) {
    const trimmed = (rawQuery || "").trim();
    if (!trimmed) return null;

    // Support comma-separated terms (e.g. "PERSON_ID, ASSIGNMENT_ID")
    const terms = trimmed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const regexes = terms.map((term) => {
      if (exactMatch) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`^${escaped}$`, "i");
      }
      // If user uses SQL wildcard % or *
      if (term.includes("%") || term.includes("*")) {
        const pattern = term
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/[%*]+/g, ".*");
        return new RegExp(pattern, "i");
      }
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(escaped, "i");
    });

    return {
      raw: trimmed.toUpperCase(),
      termsUpper: terms.map((t) => t.replace(/[%*]/g, "").toUpperCase()),
      test(text) {
        if (!text) return false;
        return regexes.some((rx) => rx.test(text));
      },
    };
  }

  function highlightMatch(text, matcher) {
    const safe = escapeHtml(text || "");
    if (!matcher || !matcher.termsUpper.length) return safe;
    const validTerms = matcher.termsUpper.filter((t) => t.length >= 2);
    if (!validTerms.length) return safe;

    const pattern = validTerms
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|");
    try {
      const rx = new RegExp(`(${pattern})`, "gi");
      return safe.replace(rx, "<mark>$1</mark>");
    } catch (_) {
      return safe;
    }
  }

  function applyFilters() {
    const matcher = buildSearchMatcher(state.query, state.exactMatch);

    // 1. Filter Columns
    filteredColumns = allColumns.filter((c) => {
      if (state.hideAuditTables && c.isAuditTable) return false;
      if (state.hideDffSegments && c.isDffSegment && !c.isDFF) return false;
      if (state.hideWhoColumns && c.isWho) return false;

      if (state.pillar !== "ALL" && c.pillar !== state.pillar) return false;
      if (state.module !== "ALL" && c.module !== state.module) return false;
      if (state.owner !== "ALL" && c.owner !== state.owner) return false;
      if (state.objType !== "ALL" && c.objectType !== state.objType) return false;
      if (state.suffixes.size > 0 && !state.suffixes.has(c.suffix)) return false;

      if (state.datatype !== "ALL") {
        if (state.datatype === "CLOB") {
          if (!c.datatype.includes("LOB") && !c.datatype.includes("RAW") && !c.datatype.includes("XML")) return false;
        } else if (c.datatype !== state.datatype) {
          return false;
        }
      }

      if (state.pkOnly && !c.isPK) return false;
      if (state.fkOnly && !c.isFK) return false;
      if (state.indexedOnly && !c.isIndexed) return false;
      if (state.notNullOnly && !c.notNull) return false;
      if (state.dffOnly && !c.isDFF) return false;

      if (matcher) {
        if (state.scope === "col_name") {
          return matcher.test(c.name);
        } else if (state.scope === "table_name") {
          return matcher.test(c.tableName);
        } else if (state.scope === "comments") {
          return matcher.test(c.comments) || matcher.test(c.flexfield);
        } else {
          return (
            matcher.test(c.name) ||
            matcher.test(c.tableName) ||
            matcher.test(c.comments) ||
            matcher.test(c.flexfield) ||
            c.fkTargets.some((fk) => matcher.test(fk))
          );
        }
      }
      return true;
    });

    // Sort Columns by relevance when searching
    if (matcher) {
      const qUp = matcher.raw;
      filteredColumns.sort((a, b) => {
        const aExact = a.name === qUp ? 1 : 0;
        const bExact = b.name === qUp ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;

        const aStarts = a.name.startsWith(qUp) ? 1 : 0;
        const bStarts = b.name.startsWith(qUp) ? 1 : 0;
        if (aStarts !== bStarts) return bStarts - aStarts;

        const aPrio = a.isPriorityTable ? 1 : 0;
        const bPrio = b.isPriorityTable ? 1 : 0;
        if (aPrio !== bPrio) return bPrio - aPrio;

        const aKey = (a.isPK ? 2 : 0) + (a.isFK ? 1 : 0);
        const bKey = (b.isPK ? 2 : 0) + (b.isFK ? 1 : 0);
        if (aKey !== bKey) return bKey - aKey;

        return a.tableName.localeCompare(b.tableName) || a.name.localeCompare(b.name);
      });
    }

    // 2. Filter Tables
    // Also build a set of table names that matched via column filters when column filters are active
    const hasColumnSpecificFilter =
      state.datatype !== "ALL" ||
      state.pkOnly ||
      state.fkOnly ||
      state.indexedOnly ||
      state.notNullOnly ||
      state.dffOnly;

    const tablesMatchingColSearch = new Set(filteredColumns.map((c) => c.tableName));

    filteredTables = catalogList.filter((t) => {
      if (state.hideAuditTables && t.isAudit) return false;
      if (state.onlyLoadedTables && !t.hasColumns) return false;
      if (state.pillar !== "ALL" && t.pillar !== state.pillar) return false;
      if (state.module !== "ALL" && t.module !== state.module) return false;
      if (state.owner !== "ALL" && t.owner !== state.owner) return false;
      if (state.objType !== "ALL" && t.objectType !== state.objType) return false;
      if (state.suffixes.size > 0 && !state.suffixes.has(t.suffix)) return false;

      if (hasColumnSpecificFilter && !tablesMatchingColSearch.has(t.name)) {
        return false;
      }

      if (matcher) {
        if (state.scope === "col_name") {
          return tablesMatchingColSearch.has(t.name);
        } else if (state.scope === "table_name") {
          return matcher.test(t.name);
        } else if (state.scope === "comments") {
          return matcher.test(t.description) || tablesMatchingColSearch.has(t.name);
        } else {
          return (
            matcher.test(t.name) ||
            matcher.test(t.description) ||
            tablesMatchingColSearch.has(t.name)
          );
        }
      }
      return true;
    });

    // Sort Tables: loaded schemas & priority tables first, or exact table match first
    filteredTables.sort((a, b) => {
      if (matcher) {
        const qUp = matcher.raw;
        const aEx = a.name === qUp ? 1 : 0;
        const bEx = b.name === qUp ? 1 : 0;
        if (aEx !== bEx) return bEx - aEx;

        const aSt = a.name.startsWith(qUp) ? 1 : 0;
        const bSt = b.name.startsWith(qUp) ? 1 : 0;
        if (aSt !== bSt) return bSt - aSt;
      }
      if (a.hasColumns !== b.hasColumns) return a.hasColumns ? -1 : 1;
      const aPr = PRIORITY_TABLES.has(a.name) ? 1 : 0;
      const bPr = PRIORITY_TABLES.has(b.name) ? 1 : 0;
      if (aPr !== bPr) return bPr - aPr;
      return a.name.localeCompare(b.name);
    });

    renderCurrentView(matcher);
  }

  // =========================================================================
  // 3. Rendering Views (Columns Grid, Tables Grid, Cross-Table Matrix)
  // =========================================================================

  function renderCurrentView(matcher) {
    const summaryEl = document.getElementById("results-summary-text");
    const uniqueTablesInCols = new Set(filteredColumns.map((c) => c.tableName)).size;

    if (state.mode === "columns") {
      summaryEl.innerHTML = `Found <strong>${filteredColumns.length.toLocaleString()}</strong> matching columns across <strong>${uniqueTablesInCols.toLocaleString()}</strong> Oracle HCM tables/views`;
      renderColumnsGrid(matcher);
    } else if (state.mode === "tables") {
      const loadedInFiltered = filteredTables.filter((t) => t.hasColumns).length;
      summaryEl.innerHTML = `Showing <strong>${filteredTables.length.toLocaleString()}</strong> Oracle HCM tables &amp; views (<strong>${loadedInFiltered.toLocaleString()}</strong> with pre-loaded column schemas, all 5,716 available for live fetch)`;
      renderTablesGrid(matcher);
    } else if (state.mode === "matrix") {
      summaryEl.innerHTML = `Cross-Table Column Presence Matrix &amp; Automatic Date-Effective SQL Join Builder`;
      renderMatrixView();
    }
  }

  function renderColumnsGrid(matcher) {
    const tbody = document.getElementById("columns-grid-body");
    const loadMoreWrap = document.getElementById("columns-load-more-wrap");
    const slice = filteredColumns.slice(0, state.colRenderLimit);

    if (slice.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align:center; padding: 36px 20px; color: var(--text-secondary);">
            No matching columns found in the loaded schemas. Try clearing some filters, switching to <strong>Tables &amp; Views Directory</strong>, or syncing more tables from Oracle Docs.
          </td>
        </tr>
      `;
      loadMoreWrap.hidden = true;
      return;
    }

    const rowsHtml = slice.map((c) => {
      const isSelected = c.tableName === state.selectedTableName;
      const badges = [];
      if (c.isPK) badges.push(`<span class="badge badge-pk" title="Primary Key">PK</span>`);
      if (c.isFK) badges.push(`<span class="badge badge-fk" title="Foreign Key">FK</span>`);
      if (c.isIndexed && !c.isPK) badges.push(`<span class="badge badge-idx" title="Indexed Column">IDX</span>`);
      if (c.notNull) badges.push(`<span class="badge badge-nn" title="Not Null (Required)">NOT NULL</span>`);
      if (c.isDFF) badges.push(`<span class="badge badge-dff" title="Descriptive Flexfield">DFF</span>`);

      const fkChip =
        c.fkTargets && c.fkTargets.length > 0
          ? `<div style="margin-top:3px;"><span class="badge badge-fk">FK &rarr; ${escapeHtml(c.fkTargets.slice(0, 2).join(", "))}</span></div>`
          : "";

      return `
        <tr class="${isSelected ? "selected-row" : ""}" data-table="${escapeHtml(c.tableName)}" data-col="${escapeHtml(c.name)}">
          <td>
            <div class="col-mono-primary">${highlightMatch(c.name, matcher)}</div>
          </td>
          <td>
            <div class="tbl-mono-link">
              <span>${highlightMatch(c.tableName, matcher)}</span>
              <span class="badge badge-suffix">${escapeHtml(c.suffix)}</span>
            </div>
          </td>
          <td>
            <span class="datatype-code">${escapeHtml(c.datatypeFormatted)}</span>
          </td>
          <td>
            <div style="display:flex; flex-wrap:wrap; gap:3px;">${badges.join("") || '<span style="color:var(--text-muted);font-size:11px;">Nullable</span>'}</div>
          </td>
          <td>
            <span class="badge badge-module">${escapeHtml(c.module)}</span>
          </td>
          <td>
            <div class="comment-cell" title="${escapeHtml(c.comments)}">${highlightMatch(c.comments || c.flexfield || "—", matcher)}</div>
            ${fkChip}
          </td>
        </tr>
      `;
    });

    tbody.innerHTML = rowsHtml.join("");

    if (filteredColumns.length > state.colRenderLimit) {
      loadMoreWrap.hidden = false;
      document.getElementById("btn-load-more-cols").textContent =
        `Show More Columns (${state.colRenderLimit.toLocaleString()} of ${filteredColumns.length.toLocaleString()} shown)`;
    } else {
      loadMoreWrap.hidden = true;
    }
  }

  function renderTablesGrid(matcher) {
    const container = document.getElementById("tables-grid-body");
    const loadMoreWrap = document.getElementById("tables-load-more-wrap");
    const slice = filteredTables.slice(0, state.tblRenderLimit);

    if (slice.length === 0) {
      container.innerHTML = `
        <div style="grid-column: 1 / -1; text-align:center; padding: 40px; color: var(--text-secondary);">
          No tables or views match your current filter criteria.
        </div>
      `;
      loadMoreWrap.hidden = true;
      return;
    }

    container.innerHTML = slice
      .map((t) => {
        const isSel = t.name === state.selectedTableName;
        const colBadge = t.hasColumns
          ? `<span class="badge badge-idx">${t.columnCount} cols</span>`
          : `<span class="badge badge-module" title="Click to fetch columns live from docs.oracle.com">Live Fetch Ready</span>`;

        return `
          <article class="table-card ${isSel ? "selected" : ""}" data-table="${escapeHtml(t.name)}">
            <div class="table-card-top">
              <div class="table-card-name">${highlightMatch(t.name, matcher)}</div>
              <div class="table-card-badges">
                <span class="badge badge-suffix">${escapeHtml(t.suffix)}</span>
                ${colBadge}
              </div>
            </div>
            <p class="table-card-desc">${
              t.description
                ? highlightMatch(t.description, matcher)
                : `<span style="color:var(--text-muted)">Official Oracle Fusion ${escapeHtml(t.objectType)} in ${escapeHtml(t.module)}. Click to inspect or live-fetch schema.</span>`
            }</p>
            <div class="table-card-footer">
              <span>${escapeHtml(t.module)}</span>
              <span>Owner: <strong>${escapeHtml(t.owner)}</strong> &bull; ${escapeHtml(t.objectType)}</span>
            </div>
          </article>
        `;
      })
      .join("");

    if (filteredTables.length > state.tblRenderLimit) {
      loadMoreWrap.hidden = false;
      document.getElementById("btn-load-more-tables").textContent =
        `Show More Tables (${state.tblRenderLimit.toLocaleString()} of ${filteredTables.length.toLocaleString()} shown)`;
    } else {
      loadMoreWrap.hidden = true;
    }
  }

  // =========================================================================
  // 4. Right-Side Table Schema Inspector
  // =========================================================================

  function inspectTable(tableName, highlightColName) {
    if (!tableName) return;
    const tUp = tableName.trim().toUpperCase();
    state.selectedTableName = tUp;

    const workspace = document.querySelector(".app-workspace");
    workspace.classList.remove("inspector-closed");

    document.getElementById("inspector-empty-state").hidden = true;
    const contentEl = document.getElementById("inspector-content");
    contentEl.hidden = false;

    const loaded = tablesByName.get(tUp);
    const catMeta = catalogByName.get(tUp) || {
      name: tUp,
      module: "Global Human Resources",
      owner: tUp.split("_")[0],
      objectType: "TABLE",
      suffix: "BASE",
      href: "",
    };

    const tbl = loaded || {
      name: catMeta.name,
      module: catMeta.module,
      schema: "FUSION",
      owner: catMeta.owner,
      objectType: catMeta.objectType,
      suffix: catMeta.suffix,
      description: catMeta.description || "",
      href: catMeta.href,
      docUrl: catMeta.href ? `${BASE_DOC_URL}${catMeta.href}` : `${BASE_DOC_URL}toc.htm`,
      primaryKey: { name: "", columns: [] },
      foreignKeys: [],
      indexes: [],
      viewQuery: "",
      columnCount: 0,
      columns: [],
    };

    // Header
    document.getElementById("insp-table-name").textContent = tbl.name;
    const docLink = document.getElementById("insp-oracle-doc-link");
    docLink.href = tbl.docUrl || `${BASE_DOC_URL}${tbl.href || "toc.htm"}`;

    // Suffix Tooltip Hint
    const suffixHints = {
      _F: "Date-Effective Table (Effective Start/End Dates)",
      _M: "Multiple Changes Per Day Date-Effective Table",
      _B: "Base Table (Untranslated Attributes)",
      _TL: "Translation Table (Filter by LANGUAGE = USERENV('LANG'))",
      _VL: "Language Translated View (_B + _TL)",
      _DN: "Denormalized Table",
      _V: "Database View",
      BASE: "Standard Table",
    };

    const pkBadge =
      tbl.primaryKey && tbl.primaryKey.columns && tbl.primaryKey.columns.length > 0
        ? `<span class="badge badge-pk" title="Primary Key: ${escapeHtml(tbl.primaryKey.columns.join(", "))}">PK: ${escapeHtml(tbl.primaryKey.columns.join(", "))}</span>`
        : "";

    document.getElementById("insp-badges").innerHTML = `
      <span class="badge badge-module">${escapeHtml(tbl.module)}</span>
      <span class="badge badge-suffix" title="${escapeHtml(suffixHints[tbl.suffix] || "")}">${escapeHtml(tbl.objectType)} &bull; ${escapeHtml(tbl.suffix)}</span>
      <span class="badge badge-idx">Owner: ${escapeHtml(tbl.owner)}</span>
      ${pkBadge}
    `;

    document.getElementById("insp-desc").textContent =
      tbl.description ||
      `Official Oracle Fusion Cloud HCM ${tbl.objectType} (${tbl.name}) in ${tbl.module}.`;

    // Counts on tabs
    const inferredFks = getInferredForeignKeys(tbl);
    const totalFks = (tbl.foreignKeys ? tbl.foreignKeys.length : 0) + inferredFks.length;
    document.getElementById("insp-col-count").textContent = (tbl.columns || []).length;
    document.getElementById("insp-key-count").textContent =
      ((tbl.primaryKey && tbl.primaryKey.columns && tbl.primaryKey.columns.length) ? 1 : 0) + totalFks;
    document.getElementById("insp-idx-count").textContent = (tbl.indexes || []).length;

    // Show or hide Live Fetch Banner if table is only in catalog
    const fetchBanner = document.getElementById("insp-fetch-banner");
    fetchBanner.hidden = Boolean(loaded && loaded.columns && loaded.columns.length > 0);

    // Reset in-table search when switching tables so all columns of the table are visible,
    // and highlight + scroll to the clicked column if one was specified.
    state.inspColQuery = "";
    state.highlightedColName = highlightColName ? highlightColName.trim().toUpperCase() : "";
    const inspSearchEl = document.getElementById("insp-col-search");
    if (inspSearchEl) inspSearchEl.value = "";

    renderInspectorColumns(tbl);
    renderInspectorKeys(tbl, inferredFks);
    renderInspectorIndexes(tbl);
    renderInspectorSql(tbl);

    if (state.highlightedColName) {
      requestAnimationFrame(() => {
        const targetEl = document.querySelector(
          `#insp-cols-list [data-insp-col="${CSS.escape(state.highlightedColName)}"]`
        );
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    }
  }

  function getInferredForeignKeys(tbl) {
    const existingSet = new Set(
      (tbl.foreignKeys || []).map((fk) => `${fk.column}->${fk.foreignTable}`)
    );
    const inferred = [];
    for (const c of tbl.columns || []) {
      for (const target of c.fkTargets || []) {
        const key = `${c.name}->${target}`;
        if (!existingSet.has(key)) {
          existingSet.add(key);
          inferred.push({
            column: c.name,
            foreignTable: target,
            comment: c.comments,
          });
        }
      }
    }
    return inferred;
  }

  function renderInspectorColumns(tbl) {
    const listEl = document.getElementById("insp-cols-list");
    const q = (state.inspColQuery || "").trim().toUpperCase();
    const tf = state.inspColTypeFilter || "ALL";

    let cols = tbl.columns || [];
    if (cols.length === 0) {
      listEl.innerHTML = `
        <div style="text-align:center; padding: 28px 16px; color: var(--text-secondary);">
          Click <strong>Fetch Columns Live from Oracle Docs</strong> above to download and cache all columns for <code>${escapeHtml(tbl.name)}</code> directly from <code>docs.oracle.com</code>.
        </div>
      `;
      return;
    }

    cols = cols.filter((c) => {
      if (c.name === state.highlightedColName && !q && tf === "ALL") return true;
      if (state.hideDffSegments && isDffAttributeColumn(c.name) && !c.flexfield) return false;
      if (state.hideWhoColumns && WHO_COLUMNS.has(c.name)) return false;

      if (tf === "PK" && !c.isPK) return false;
      if (tf === "FK" && !c.isFK) return false;
      if (tf === "NOT_NULL" && !c.notNull) return false;
      if (tf === "NUMBER" && c.datatype !== "NUMBER") return false;
      if (tf === "VARCHAR2" && c.datatype !== "VARCHAR2") return false;
      if (tf === "DATE" && !c.datatype.includes("DATE") && !c.datatype.includes("TIMESTAMP")) return false;

      if (q) {
        return (
          c.name.toUpperCase().includes(q) ||
          (c.comments || "").toUpperCase().includes(q) ||
          (c.flexfield || "").toUpperCase().includes(q)
        );
      }
      return true;
    });

    listEl.innerHTML = cols
      .map((c) => {
        const isHighlighted = c.name === state.highlightedColName;
        const badges = [];
        if (c.isPK) badges.push(`<span class="badge badge-pk">PK</span>`);
        if (c.isFK) badges.push(`<span class="badge badge-fk">FK</span>`);
        if (c.isIndexed && !c.isPK) badges.push(`<span class="badge badge-idx">IDX</span>`);
        if (c.notNull) badges.push(`<span class="badge badge-nn">NOT NULL</span>`);
        if (c.flexfield) badges.push(`<span class="badge badge-dff">DFF: ${escapeHtml(c.flexfield)}</span>`);

        const fkChips = (c.fkTargets || [])
          .map(
            (target) =>
              `<button type="button" class="fk-target-chip" data-jump-table="${escapeHtml(target)}" title="Inspect foreign table ${escapeHtml(target)}">FK &rarr; ${escapeHtml(target)}</button>`
          )
          .join(" ");

        return `
          <div class="insp-col-item ${isHighlighted ? "highlighted-col" : ""}" data-insp-col="${escapeHtml(c.name)}">
            <div class="insp-col-top">
              <button type="button" class="insp-col-name-btn" data-find-col="${escapeHtml(c.name)}" title="Click to find every Oracle HCM table containing ${escapeHtml(c.name)}">
                <span>${escapeHtml(c.name)}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
              </button>
              <div class="insp-col-meta">
                <span class="datatype-code">${escapeHtml(formatDatatype(c))}</span>
                ${badges.join("")}
              </div>
            </div>
            ${c.comments ? `<p class="insp-col-comment">${escapeHtml(c.comments)}</p>` : ""}
            ${fkChips ? `<div>${fkChips}</div>` : ""}
          </div>
        `;
      })
      .join("");
  }

  function renderInspectorKeys(tbl, inferredFks) {
    const el = document.getElementById("insp-keys-list");
    const pkCols = (tbl.primaryKey && tbl.primaryKey.columns) || [];
    const pkName = (tbl.primaryKey && tbl.primaryKey.name) || "Primary Key";

    let html = `
      <div class="insp-col-item">
        <div class="insp-col-top">
          <strong>Primary Key (${escapeHtml(pkName)})</strong>
          <span class="badge badge-pk">PRIMARY KEY</span>
        </div>
        <p class="insp-col-comment" style="font-family:var(--font-mono); color:var(--text-primary);">
          ${pkCols.length ? escapeHtml(pkCols.join(", ")) : "No explicit Primary Key listed in Oracle Docs"}
        </p>
      </div>
    `;

    const allFkRows = [
      ...(tbl.foreignKeys || []).map((f) => ({
        col: f.column,
        target: f.foreignTable === tbl.name ? f.table : f.foreignTable,
        source: "Official Constraint",
      })),
      ...inferredFks.map((f) => ({
        col: f.column,
        target: f.foreignTable,
        source: "Oracle Column Comment",
      })),
    ];

    if (allFkRows.length === 0) {
      html += `<div style="padding:16px; color:var(--text-secondary); text-align:center;">No foreign key references documented for this object.</div>`;
    } else {
      html += `<h4 style="margin: 12px 0 8px; font-size: 12px; color: var(--text-secondary);">FOREIGN KEY JOINS &amp; REFERENCED TABLES (${allFkRows.length})</h4>`;
      for (const fk of allFkRows) {
        html += `
          <div class="insp-col-item">
            <div class="insp-col-top">
              <span style="font-family:var(--font-mono); font-weight:600; color:var(--accent-primary);">${escapeHtml(fk.col)}</span>
              <span class="badge badge-module">${escapeHtml(fk.source)}</span>
            </div>
            <div>
              <button type="button" class="fk-target-chip" data-jump-table="${escapeHtml(fk.target)}">
                Joins to &rarr; <strong>${escapeHtml(fk.target)}</strong> (Click to Inspect)
              </button>
            </div>
          </div>
        `;
      }
    }

    el.innerHTML = html;
  }

  function renderInspectorIndexes(tbl) {
    const el = document.getElementById("insp-indexes-list");
    const indexes = tbl.indexes || [];
    if (!indexes.length) {
      el.innerHTML = `<div style="padding:20px; text-align:center; color:var(--text-secondary);">No indexes listed for this object.</div>`;
      return;
    }

    el.innerHTML = indexes
      .map(
        (idx) => `
        <div class="insp-col-item">
          <div class="insp-col-top">
            <span style="font-family:var(--font-mono); font-weight:700;">${escapeHtml(idx.name)}</span>
            <span class="badge ${idx.uniqueness.toLowerCase().includes("unique") && !idx.uniqueness.toLowerCase().includes("non") ? "badge-pk" : "badge-idx"}">${escapeHtml(idx.uniqueness)}</span>
          </div>
          <p class="insp-col-comment" style="font-family:var(--font-mono); color:var(--text-primary);">${escapeHtml(idx.columns)}</p>
        </div>
      `
      )
      .join("");
  }

  function makeTableAlias(name) {
    const parts = name
      .toLowerCase()
      .split("_")
      .filter((p) => p && p !== "all");
    const alias = parts.map((p) => p[0]).join("");
    return alias.length >= 2 ? alias : name.slice(0, 4).toLowerCase();
  }

  function renderInspectorSql(tbl) {
    const el = document.getElementById("insp-sql-pane");
    const alias = makeTableAlias(tbl.name);
    const cols = tbl.columns || [];
    const pkCols = (tbl.primaryKey && tbl.primaryKey.columns) || [];

    // Pick top 12 meaningful columns for sample SELECT
    const sampleCols = cols
      .filter((c) => !WHO_COLUMNS.has(c.name) && !isDffAttributeColumn(c.name))
      .slice(0, 12)
      .map((c) => `  ${alias}.${c.name}`);

    if (sampleCols.length === 0) {
      sampleCols.push(`  ${alias}.*`);
    }

    const whereClauses = ["1 = 1"];
    const colNamesSet = new Set(cols.map((c) => c.name));
    if (colNamesSet.has("EFFECTIVE_START_DATE") && colNamesSet.has("EFFECTIVE_END_DATE")) {
      whereClauses.push(
        `TRUNC(SYSDATE) BETWEEN ${alias}.EFFECTIVE_START_DATE AND ${alias}.EFFECTIVE_END_DATE`
      );
    }
    if (colNamesSet.has("EFFECTIVE_LATEST_CHANGE")) {
      whereClauses.push(`${alias}.EFFECTIVE_LATEST_CHANGE = 'Y'`);
    }
    if (tbl.suffix === "_TL" || colNamesSet.has("LANGUAGE")) {
      whereClauses.push(`${alias}.LANGUAGE = USERENV('LANG')`);
    }

    const selectSql = `-- Oracle Fusion Cloud HCM Recommended Query for ${tbl.name}
SELECT
${sampleCols.join(",\n")}
FROM
  ${tbl.schema || "FUSION"}.${tbl.name} ${alias}
WHERE
  ${whereClauses.join("\n  AND ")};`;

    let html = `
      <div style="margin-bottom: 14px;">
        <div class="sql-card-header">
          <h4 style="margin:0; font-size:12px; color:var(--text-secondary);">RECOMMENDED SELECT TEMPLATE</h4>
          <button type="button" class="btn btn-primary btn-xs" id="btn-copy-insp-sql">Copy SQL</button>
        </div>
        <pre class="sql-code-block" id="insp-generated-sql">${escapeHtml(selectSql)}</pre>
      </div>
    `;

    if (tbl.viewQuery) {
      html += `
        <div>
          <h4 style="margin:0 0 8px; font-size:12px; color:var(--text-secondary);">OFFICIAL ORACLE VIEW DEFINITION SQL</h4>
          <pre class="sql-code-block">${escapeHtml(tbl.viewQuery)}</pre>
        </div>
      `;
    }

    el.innerHTML = html;
    const copyBtn = document.getElementById("btn-copy-insp-sql");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        navigator.clipboard.writeText(selectSql);
        showToast("Copied SQL query to clipboard!");
      });
    }
  }

  // =========================================================================
  // 5. Cross-Table Matrix & Automatic SQL Join Generator
  // =========================================================================

  const MATRIX_PRESETS = {
    core_worker: {
      tables:
        "PER_ALL_PEOPLE_F, PER_PERSON_NAMES_F, PER_ALL_ASSIGNMENTS_M, PER_PERIODS_OF_SERVICE, PER_EMAIL_ADDRESSES",
      cols: "PERSON_ID, ASSIGNMENT_ID, PERIOD_OF_SERVICE_ID, PERSON_NUMBER, EFFECTIVE_START_DATE, EFFECTIVE_END_DATE, PRIMARY_FLAG, LEGISLATION_CODE",
    },
    org_job_grade: {
      tables:
        "PER_ALL_ASSIGNMENTS_M, HR_ALL_ORGANIZATION_UNITS_F, PER_JOBS_F_VL, PER_GRADES_F_VL, PER_LOCATIONS",
      cols: "ASSIGNMENT_ID, PERSON_ID, ORGANIZATION_ID, JOB_ID, GRADE_ID, LOCATION_ID, EFFECTIVE_START_DATE, EFFECTIVE_END_DATE",
    },
    payroll_run: {
      tables:
        "PAY_PAY_RELATIONSHIPS_DN, PAY_REL_GROUPS_DN, PAY_PAYROLL_REL_ACTIONS, PAY_PAYROLL_ACTIONS, PAY_RUN_RESULTS, PAY_ELEMENT_TYPES_VL",
      cols: "PERSON_ID, PAYROLL_RELATIONSHIP_ID, PAYROLL_REL_ACTION_ID, PAYROLL_ACTION_ID, ELEMENT_TYPE_ID, RUN_RESULT_ID, ASSIGNMENT_ID",
    },
    absence: {
      tables:
        "PER_ALL_PEOPLE_F, ANC_PER_ABS_ENTRIES, ANC_ABSENCE_TYPES_VL, ANC_ABSENCE_PLANS_VL, ANC_PER_ACCRUAL_ENTRIES",
      cols: "PERSON_ID, PER_ABSENCE_ENTRY_ID, ABSENCE_TYPE_ID, ABSENCE_PLAN_ID, PERIOD_OF_SERVICE_ID, START_DATE, END_DATE",
    },
  };

  function renderMatrixView() {
    const tInput = document.getElementById("matrix-tables-input").value;
    const cInput = document.getElementById("matrix-cols-input").value;

    const tableNames = tInput
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const colNames = cInput
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    const container = document.getElementById("matrix-comparison-container");
    if (!tableNames.length || !colNames.length) {
      container.innerHTML = `<div style="padding:16px; color:var(--text-secondary);">Enter at least one table and one column above.</div>`;
      return;
    }

    let html = `<table class="data-grid"><thead><tr><th>Column Name</th>`;
    for (const tName of tableNames) {
      html += `<th>${escapeHtml(tName)}</th>`;
    }
    html += `</tr></thead><tbody>`;

    for (const cName of colNames) {
      html += `<tr><td class="col-mono-primary">${escapeHtml(cName)}</td>`;
      for (const tName of tableNames) {
        const tbl = tablesByName.get(tName);
        if (!tbl) {
          html += `<td style="color:var(--text-muted); font-size:11px;">Not Loaded</td>`;
          continue;
        }
        const colObj = (tbl.columns || []).find((c) => c.name === cName);
        if (colObj) {
          const keyBadge = colObj.isPK
            ? `<span class="badge badge-pk">PK</span>`
            : colObj.isFK
            ? `<span class="badge badge-fk">FK</span>`
            : "";
          html += `<td><span style="color:#22c55e; font-weight:700;">&#10003;</span> <span class="datatype-code">${escapeHtml(formatDatatype(colObj))}</span> ${keyBadge}</td>`;
        } else {
          html += `<td style="color:var(--text-muted);">&mdash;</td>`;
        }
      }
      html += `</tr>`;
    }
    html += `</tbody></table>`;
    container.innerHTML = html;

    // Synthesize Multi-Table Join SQL
    const sqlOut = generateMultiTableJoinSql(tableNames, colNames);
    document.getElementById("matrix-sql-output").textContent = sqlOut;
  }

  function generateMultiTableJoinSql(tableNames, colNames) {
    if (tableNames.length === 0) return "";
    const aliases = new Map();
    const usedAliases = new Set();

    for (const t of tableNames) {
      let base = makeTableAlias(t);
      let candidate = base;
      let idx = 2;
      while (usedAliases.has(candidate)) {
        candidate = `${base}${idx++}`;
      }
      usedAliases.add(candidate);
      aliases.set(t, candidate);
    }

    const baseTable = tableNames[0];
    const baseAlias = aliases.get(baseTable);
    const baseTblObj = tablesByName.get(baseTable);
    const baseColSet = new Set((baseTblObj ? baseTblObj.columns : []).map((c) => c.name));

    const selectLines = [];
    for (const c of colNames.slice(0, 8)) {
      for (const t of tableNames) {
        const tblObj = tablesByName.get(t);
        if (tblObj && (tblObj.columns || []).some((col) => col.name === c)) {
          selectLines.push(`  ${aliases.get(t)}.${c}`);
          break;
        }
      }
    }
    if (!selectLines.length) selectLines.push(`  ${baseAlias}.*`);

    const joinLines = [];
    const whereLines = ["1 = 1"];

    // Add date-effective filter on base table
    if (baseColSet.has("EFFECTIVE_START_DATE") && baseColSet.has("EFFECTIVE_END_DATE")) {
      whereLines.push(
        `TRUNC(SYSDATE) BETWEEN ${baseAlias}.EFFECTIVE_START_DATE AND ${baseAlias}.EFFECTIVE_END_DATE`
      );
    }
    if (baseColSet.has("EFFECTIVE_LATEST_CHANGE")) {
      whereLines.push(`${baseAlias}.EFFECTIVE_LATEST_CHANGE = 'Y'`);
    }

    const candidateJoinKeys = [
      "PERSON_ID",
      "ASSIGNMENT_ID",
      "PERIOD_OF_SERVICE_ID",
      "PAYROLL_RELATIONSHIP_ID",
      "PAYROLL_REL_ACTION_ID",
      "PAYROLL_ACTION_ID",
      "ELEMENT_TYPE_ID",
      "ABSENCE_TYPE_ID",
      "ABSENCE_PLAN_ID",
      "ORGANIZATION_ID",
      "JOB_ID",
      "GRADE_ID",
      "LOCATION_ID",
      "PROFILE_ID",
    ];

    for (let i = 1; i < tableNames.length; i++) {
      const tName = tableNames[i];
      const tAlias = aliases.get(tName);
      const tObj = tablesByName.get(tName);
      const tCols = new Set((tObj ? tObj.columns : []).map((c) => c.name));

      // Find best join key with any previous table
      let joinCond = null;
      for (let prevIdx = 0; prevIdx < i; prevIdx++) {
        const prevName = tableNames[prevIdx];
        const prevAlias = aliases.get(prevName);
        const prevObj = tablesByName.get(prevName);
        const prevCols = new Set((prevObj ? prevObj.columns : []).map((c) => c.name));

        for (const jk of candidateJoinKeys) {
          if (tCols.has(jk) && prevCols.has(jk)) {
            joinCond = `${tAlias}.${jk} = ${prevAlias}.${jk}`;
            break;
          }
        }
        if (joinCond) break;
      }

      if (!joinCond) {
        joinCond = `${tAlias}.PERSON_ID = ${baseAlias}.PERSON_ID /* Verify join key */`;
      }

      joinLines.push(`JOIN FUSION.${tName} ${tAlias}\n  ON ${joinCond}`);

      if (tCols.has("EFFECTIVE_START_DATE") && tCols.has("EFFECTIVE_END_DATE")) {
        whereLines.push(
          `TRUNC(SYSDATE) BETWEEN ${tAlias}.EFFECTIVE_START_DATE AND ${tAlias}.EFFECTIVE_END_DATE`
        );
      }
      if (tCols.has("EFFECTIVE_LATEST_CHANGE")) {
        whereLines.push(`${tAlias}.EFFECTIVE_LATEST_CHANGE = 'Y'`);
      }
      if (tName.endsWith("_TL") || (tCols.has("LANGUAGE") && !tName.endsWith("_VL"))) {
        whereLines.push(`${tAlias}.LANGUAGE = USERENV('LANG')`);
      }
      if (tName === "PER_PERSON_NAMES_F") {
        whereLines.push(`${tAlias}.NAME_TYPE = 'GLOBAL'`);
      }
      if (tName === "PER_ALL_ASSIGNMENTS_M") {
        whereLines.push(`${tAlias}.ASSIGNMENT_TYPE IN ('E', 'C')`);
        whereLines.push(`${tAlias}.PRIMARY_FLAG = 'Y'`);
      }
    }

    return `-- Auto-Generated Oracle Fusion Cloud HCM Multi-Table Join
SELECT
${selectLines.join(",\n")}
FROM
  FUSION.${baseTable} ${baseAlias}
${joinLines.join("\n")}
WHERE
  ${whereLines.join("\n  AND ")};`;
  }

  // =========================================================================
  // 6. Live Oracle Docs Fetching & Server Sync
  // =========================================================================

  let lastSyncedMtime = 0;

  async function checkServerStatus() {
    const dot = document.getElementById("server-status-dot");
    const headline = document.getElementById("sync-server-headline");
    const subtext = document.getElementById("sync-server-subtext");

    try {
      const resp = await fetch("/api/status", { method: "GET", cache: "no-store" });
      if (resp.ok) {
        const data = await resp.json();
        state.serverOnline = true;
        dot.classList.add("online");
        dot.title = "Local Live-Sync Server Connected";
        headline.textContent = `Live-Sync Server Connected (${data.scrapedCount} schemas cached)`;
        subtext.textContent =
          "Click any of the 5,716 tables in the directory or use the Batch Scraper below to download & cache live schemas directly from docs.oracle.com.";

        // If scraper.py was run in the terminal and added new tables, hot-load them automatically!
        if (
          data.scrapedCount > tablesByName.size ||
          (lastSyncedMtime > 0 && data.mtime && data.mtime !== lastSyncedMtime)
        ) {
          const prevCount = tablesByName.size;
          const tblResp = await fetch("/api/tables", { method: "GET", cache: "no-store" });
          if (tblResp.ok) {
            const tblData = await tblResp.json();
            if (tblData.tables && tblData.tables.length) {
              integrateNewlyFetchedTables(tblData.tables);
              if (state.selectedTableName) {
                inspectTable(state.selectedTableName, state.highlightedColName);
              }
              const added = tablesByName.size - prevCount;
              if (added > 0) {
                showToast(`Synced ${added} newly scraped table(s) into UI (${tablesByName.size} total)!`);
              }
            }
          }
        }
        if (data.mtime) {
          lastSyncedMtime = data.mtime;
        }
        return;
      }
    } catch (_) {
      // Running in standalone static file:// mode
    }
    state.serverOnline = false;
    dot.classList.remove("online");
    dot.title = "Standalone Mode (Run 'python server.py' for local caching)";
    headline.textContent = "Running in Standalone Browser Mode";
    subtext.innerHTML =
      `All <strong>${tablesByName.size.toLocaleString()} pre-loaded tables (${allColumns.length.toLocaleString()} columns)</strong> and <strong>5,716 catalog objects</strong> work offline. To persist newly fetched tables to disk from the browser, start <code>python server.py</code>.`;
  }

  async function fetchSingleTableLive(tableName) {
    const cat = catalogByName.get(tableName);
    if (!cat || !cat.href) {
      showToast(`No Oracle Docs URL found for ${tableName}`);
      return;
    }

    const btn = document.getElementById("btn-fetch-single-table");
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = `Fetching ${tableName} from docs.oracle.com...`;

    try {
      if (state.serverOnline) {
        const resp = await fetch("/api/fetch-table", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: cat.name,
            href: cat.href,
            module: cat.module,
            objectType: cat.objectType,
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.table) {
          throw new Error(data.error || "Failed to fetch table from server");
        }
        integrateNewlyFetchedTables([data.table]);
        inspectTable(tableName);
        showToast(`Fetched & cached ${tableName} (${data.table.columnCount} columns)!`);
      } else {
        // Browser direct fetch attempt or open Oracle Docs
        const docUrl = `${BASE_DOC_URL}${cat.href}`;
        window.open(docUrl, "_blank", "noopener");
        showToast(`Opened official Oracle Docs for ${tableName}. Run 'python server.py' to auto-import into local cache.`);
      }
    } catch (err) {
      showToast(`Error fetching ${tableName}: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }

  function integrateNewlyFetchedTables(newTables) {
    for (const t of newTables) {
      t.pillar = mapToPillar(t.module, t.owner);
      t.isAudit = t.name.endsWith("_");
      tablesByName.set(t.name, t);

      const cat = catalogByName.get(t.name);
      if (cat) {
        cat.hasColumns = true;
        cat.columnCount = t.columnCount;
        cat.description = t.description;
      }
    }
    rebuildColumnIndex();
    updateStatsCounters();
    applyFilters();
  }

  // =========================================================================
  // 7. Utilities & Event Listeners
  // =========================================================================

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast-notification");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3500);
  }

  function exportCurrentResultsCsv() {
    let csv = "";
    if (state.mode === "columns") {
      csv = "Column Name,Table Name,Object Type,Suffix,Data Type,Not Null,Primary Key,Foreign Key,FK Targets,HCM Module,Comments\n";
      for (const c of filteredColumns.slice(0, 5000)) {
        csv += [
          c.name,
          c.tableName,
          c.objectType,
          c.suffix,
          c.datatypeFormatted,
          c.notNull ? "YES" : "NO",
          c.isPK ? "YES" : "NO",
          c.isFK ? "YES" : "NO",
          `"${(c.fkTargets || []).join("; ")}"`,
          `"${c.module}"`,
          `"${(c.comments || "").replace(/"/g, '""')}"`,
        ].join(",") + "\n";
      }
    } else {
      csv = "Table Name,Object Type,Suffix,Owner,HCM Module,Columns Loaded,Description\n";
      for (const t of filteredTables) {
        csv += [
          t.name,
          t.objectType,
          t.suffix,
          t.owner,
          `"${t.module}"`,
          t.columnCount,
          `"${(t.description || "").replace(/"/g, '""')}"`,
        ].join(",") + "\n";
      }
    }

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `oracle_fusion_hcm_${state.mode}_export.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported CSV file!");
  }

  function bindEvents() {
    // Mode Tabs
    document.querySelectorAll(".mode-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mode-tab").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.mode = btn.dataset.mode;

        document.getElementById("view-columns").hidden = state.mode !== "columns";
        document.getElementById("view-tables").hidden = state.mode !== "tables";
        document.getElementById("view-matrix").hidden = state.mode !== "matrix";
        applyFilters();
      });
    });

    // Global Search Input
    const searchInput = document.getElementById("global-search-input");
    let debounceTimer = null;
    searchInput.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        state.query = searchInput.value;
        state.colRenderLimit = 150;
        state.tblRenderLimit = 120;
        document.querySelectorAll(".quick-chip").forEach((chip) => {
          chip.classList.toggle("active", chip.dataset.col === state.query.trim().toUpperCase());
        });
        applyFilters();
      }, 90);
    });

    // Keyboard shortcut '/' to focus search
    window.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    });

    // Scope & Exact Match
    document.getElementById("search-scope-select").addEventListener("change", (e) => {
      state.scope = e.target.value;
      applyFilters();
    });
    document.getElementById("chk-exact-match").addEventListener("change", (e) => {
      state.exactMatch = e.target.checked;
      applyFilters();
    });

    // Quick Column Chips
    document.querySelectorAll(".quick-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const col = chip.dataset.col;
        if (searchInput.value.trim().toUpperCase() === col && state.exactMatch) {
          searchInput.value = "";
          state.query = "";
          state.exactMatch = false;
          document.getElementById("chk-exact-match").checked = false;
          chip.classList.remove("active");
        } else {
          searchInput.value = col;
          state.query = col;
          state.scope = "col_name";
          document.getElementById("search-scope-select").value = "col_name";
          state.exactMatch = true;
          document.getElementById("chk-exact-match").checked = true;
          document.querySelectorAll(".quick-chip").forEach((c) => c.classList.remove("active"));
          chip.classList.add("active");
          if (state.mode === "matrix") {
            document.getElementById("tab-mode-columns").click();
          }
        }
        applyFilters();
      });
    });

    // Pillar Pills
    document.querySelectorAll(".pillar-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll(".pillar-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.pillar = pill.dataset.pillar;
        applyFilters();
      });
    });

    // Module & Owner Selects
    document.getElementById("filter-module-select").addEventListener("change", (e) => {
      state.module = e.target.value;
      applyFilters();
    });
    document.getElementById("filter-owner-select").addEventListener("change", (e) => {
      state.owner = e.target.value;
      applyFilters();
    });

    // Object Type Segmented Control
    document.querySelectorAll("#filter-objtype-group .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#filter-objtype-group .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.objType = btn.dataset.objtype;
        applyFilters();
      });
    });

    // Suffix Chips (Multi-toggle)
    document.querySelectorAll("#filter-suffix-grid .suffix-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const sfx = chip.dataset.suffix;
        if (state.suffixes.has(sfx)) {
          state.suffixes.delete(sfx);
          chip.classList.remove("active");
        } else {
          state.suffixes.add(sfx);
          chip.classList.add("active");
        }
        applyFilters();
      });
    });

    // Datatype Pills
    document.querySelectorAll("#filter-datatype-group .dt-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll("#filter-datatype-group .dt-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.datatype = pill.dataset.dt;
        applyFilters();
      });
    });

    // Checkboxes
    const bindChk = (id, key) => {
      document.getElementById(id).addEventListener("change", (e) => {
        state[key] = e.target.checked;
        applyFilters();
        if (state.selectedTableName && tablesByName.has(state.selectedTableName)) {
          renderInspectorColumns(tablesByName.get(state.selectedTableName));
        }
      });
    };
    bindChk("chk-pk-only", "pkOnly");
    bindChk("chk-fk-only", "fkOnly");
    bindChk("chk-indexed-only", "indexedOnly");
    bindChk("chk-notnull-only", "notNullOnly");
    bindChk("chk-dff-only", "dffOnly");
    bindChk("chk-hide-dff", "hideDffSegments");
    bindChk("chk-hide-who", "hideWhoColumns");
    bindChk("chk-hide-audit-tables", "hideAuditTables");
    bindChk("chk-only-loaded-tables", "onlyLoadedTables");

    // Reset All Filters
    document.getElementById("btn-reset-filters").addEventListener("click", () => {
      state.query = "";
      state.scope = "all";
      state.exactMatch = false;
      state.pillar = "ALL";
      state.module = "ALL";
      state.owner = "ALL";
      state.objType = "ALL";
      state.suffixes.clear();
      state.datatype = "ALL";
      state.pkOnly = false;
      state.fkOnly = false;
      state.indexedOnly = false;
      state.notNullOnly = false;
      state.dffOnly = false;
      state.hideDffSegments = true;
      state.hideWhoColumns = false;
      state.hideAuditTables = true;
      state.onlyLoadedTables = false;

      searchInput.value = "";
      document.getElementById("search-scope-select").value = "all";
      document.getElementById("chk-exact-match").checked = false;
      document.getElementById("filter-module-select").value = "ALL";
      document.getElementById("filter-owner-select").value = "ALL";
      document.querySelectorAll(".quick-chip, .suffix-chip").forEach((c) => c.classList.remove("active"));
      document.querySelectorAll(".pillar-pill").forEach((p, idx) => p.classList.toggle("active", idx === 0));
      document.querySelectorAll("#filter-objtype-group .seg-btn").forEach((b, idx) => b.classList.toggle("active", idx === 0));
      document.querySelectorAll("#filter-datatype-group .dt-pill").forEach((p, idx) => p.classList.toggle("active", idx === 0));

      document.getElementById("chk-pk-only").checked = false;
      document.getElementById("chk-fk-only").checked = false;
      document.getElementById("chk-indexed-only").checked = false;
      document.getElementById("chk-notnull-only").checked = false;
      document.getElementById("chk-dff-only").checked = false;
      document.getElementById("chk-hide-dff").checked = true;
      document.getElementById("chk-hide-who").checked = false;
      document.getElementById("chk-hide-audit-tables").checked = true;
      document.getElementById("chk-only-loaded-tables").checked = false;

      applyFilters();
    });

    // Load More Buttons
    document.getElementById("btn-load-more-cols").addEventListener("click", () => {
      state.colRenderLimit += 200;
      renderColumnsGrid(buildSearchMatcher(state.query, state.exactMatch));
    });
    document.getElementById("btn-load-more-tables").addEventListener("click", () => {
      state.tblRenderLimit += 150;
      renderTablesGrid(buildSearchMatcher(state.query, state.exactMatch));
    });

    // Click delegation on Columns Grid & Tables Grid
    document.getElementById("columns-grid-body").addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-table]");
      if (!tr) return;
      inspectTable(tr.dataset.table, tr.dataset.col);
      document.querySelectorAll("#columns-grid-body tr").forEach((r) => r.classList.remove("selected-row"));
      tr.classList.add("selected-row");
    });

    document.getElementById("tables-grid-body").addEventListener("click", (e) => {
      const card = e.target.closest(".table-card[data-table]");
      if (!card) return;
      inspectTable(card.dataset.table);
      document.querySelectorAll(".table-card").forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
    });

    // Inspector Sub-tabs
    document.querySelectorAll(".insp-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".insp-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const target = tab.dataset.insptab;
        document.getElementById("insp-pane-cols").hidden = target !== "cols";
        document.getElementById("insp-pane-keys").hidden = target !== "keys";
        document.getElementById("insp-pane-indexes").hidden = target !== "indexes";
        document.getElementById("insp-pane-sql").hidden = target !== "sql";
      });
    });

    // Inspector In-Table Column Filter
    document.getElementById("insp-col-search").addEventListener("input", (e) => {
      state.inspColQuery = e.target.value;
      const tbl = tablesByName.get(state.selectedTableName);
      if (tbl) renderInspectorColumns(tbl);
    });
    document.getElementById("insp-col-type-filter").addEventListener("change", (e) => {
      state.inspColTypeFilter = e.target.value;
      const tbl = tablesByName.get(state.selectedTableName);
      if (tbl) renderInspectorColumns(tbl);
    });

    // Inspector Click Delegation (Reverse search column or jump to FK table)
    document.getElementById("inspector-content").addEventListener("click", (e) => {
      const findColBtn = e.target.closest("[data-find-col]");
      if (findColBtn) {
        const colName = findColBtn.dataset.findCol;
        searchInput.value = colName;
        state.query = colName;
        state.scope = "col_name";
        state.exactMatch = true;
        document.getElementById("search-scope-select").value = "col_name";
        document.getElementById("chk-exact-match").checked = true;
        document.getElementById("tab-mode-columns").click();
        showToast(`Showing all tables containing column ${colName}`);
        return;
      }

      const jumpBtn = e.target.closest("[data-jump-table]");
      if (jumpBtn) {
        const targetTbl = jumpBtn.dataset.jumpTable;
        inspectTable(targetTbl);
        showToast(`Inspecting ${targetTbl}`);
      }
    });

    // Quick Open Table Buttons
    document.querySelectorAll(".quick-table-btn").forEach((btn) => {
      btn.addEventListener("click", () => inspectTable(btn.dataset.table));
    });

    // Copy Table Name & Close Inspector
    document.getElementById("btn-copy-table-name").addEventListener("click", () => {
      if (state.selectedTableName) {
        navigator.clipboard.writeText(state.selectedTableName);
        showToast(`Copied ${state.selectedTableName} to clipboard!`);
      }
    });
    document.getElementById("btn-close-inspector").addEventListener("click", () => {
      document.querySelector(".app-workspace").classList.add("inspector-closed");
    });

    // Live Fetch Single Table Button
    document.getElementById("btn-fetch-single-table").addEventListener("click", () => {
      if (state.selectedTableName) {
        fetchSingleTableLive(state.selectedTableName);
      }
    });

    // Matrix View Controls
    document.getElementById("matrix-tables-input").addEventListener("input", renderMatrixView);
    document.getElementById("matrix-cols-input").addEventListener("input", renderMatrixView);
    document.querySelectorAll(".matrix-preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = MATRIX_PRESETS[btn.dataset.preset];
        if (preset) {
          document.getElementById("matrix-tables-input").value = preset.tables;
          document.getElementById("matrix-cols-input").value = preset.cols;
          renderMatrixView();
        }
      });
    });
    document.getElementById("btn-copy-matrix-sql").addEventListener("click", () => {
      const sql = document.getElementById("matrix-sql-output").textContent;
      navigator.clipboard.writeText(sql);
      showToast("Copied multi-table join SQL to clipboard!");
    });

    // CSV Export
    document.getElementById("btn-export-csv").addEventListener("click", exportCurrentResultsCsv);

    // Theme Toggle
    document.getElementById("btn-theme-toggle").addEventListener("click", () => {
      const root = document.documentElement;
      const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
    });

    // Sync Dialog Modal
    const syncDialog = document.getElementById("sync-dialog");
    document.getElementById("btn-open-sync").addEventListener("click", () => {
      checkServerStatus();
      syncDialog.showModal();
    });
    document.getElementById("btn-close-sync-dialog").addEventListener("click", () => {
      syncDialog.close();
    });

    // Batch Module Sync via Local Server
    document.getElementById("btn-run-batch-sync").addEventListener("click", async () => {
      const mod = document.getElementById("batch-sync-module").value;
      const limit = parseInt(document.getElementById("batch-sync-limit").value, 10) || 30;
      const feedback = document.getElementById("batch-sync-feedback");
      const btn = document.getElementById("btn-run-batch-sync");

      if (!state.serverOnline) {
        feedback.hidden = false;
        feedback.innerHTML = `Start the local server (<code>python server.py</code>) or run <code>python scraper.py --module "${escapeHtml(mod)}" --limit ${limit}</code> in your terminal.`;
        return;
      }

      btn.disabled = true;
      feedback.hidden = false;
      feedback.textContent = `Scraping up to ${limit} tables from "${mod}" on docs.oracle.com...`;

      try {
        const resp = await fetch("/api/fetch-batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ module: mod, limit }),
        });
        const data = await resp.json();
        if (resp.ok && data.tables) {
          integrateNewlyFetchedTables(data.tables);
          feedback.textContent =
            data.tables.length > 0
              ? `Successfully fetched & indexed ${data.tables.length} new tables from ${mod}!`
              : data.message || `All tables in ${mod} are already cached!`;
        } else {
          feedback.textContent = `Error: ${data.error || "Batch fetch failed"}`;
        }
      } catch (err) {
        feedback.textContent = `Error: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });

    // Custom JSON Import
    document.getElementById("file-import-json").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          integrateNewlyFetchedTables(arr);
          showToast(`Imported ${arr.length} tables into directory!`);
          syncDialog.close();
        } catch (err) {
          showToast(`Invalid JSON file: ${err.message}`);
        }
      };
      reader.readAsText(file);
    });
  }

  async function ensureDecompressedTables() {
    if (
      (!window.ORACLE_HCM_TABLES || !window.ORACLE_HCM_TABLES.length) &&
      window.ORACLE_HCM_TABLES_GZ_1
    ) {
      try {
        const b64 =
          (window.ORACLE_HCM_TABLES_GZ_1 || "") + (window.ORACLE_HCM_TABLES_GZ_2 || "");
        const binStr = atob(b64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) {
          bytes[i] = binStr.charCodeAt(i);
        }
        const ds = new DecompressionStream("gzip");
        const decompressedStream = new Blob([bytes]).stream().pipeThrough(ds);
        const jsonText = await new Response(decompressedStream).text();
        window.ORACLE_HCM_TABLES = JSON.parse(jsonText);
      } catch (err) {
        console.error("Failed to decompress table bundle:", err);
      }
    }
  }

  // Boot Application
  document.addEventListener("DOMContentLoaded", async () => {
    await ensureDecompressedTables();
    initializeData();
    bindEvents();
    applyFilters();
    inspectTable("PER_ALL_PEOPLE_F");
    checkServerStatus();
    window.addEventListener("focus", checkServerStatus);
  });
})();
