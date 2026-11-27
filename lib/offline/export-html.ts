import type { OfflineSnapshot } from "@/app/api/offline/snapshot/route";

function safeJsonForInlineScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Builds a zero-dependency, self-contained interactive HTML snapshot so users
 * can browse audits, filter scored prospects, inspect website issues, and copy
 * outreach drafts completely offline on any device.
 */
export function buildPortableOfflineHtml(snapshot: OfflineSnapshot): string {
  const datePart = snapshot.syncedAt.slice(0, 10);
  const serialized = safeJsonForInlineScript(snapshot);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Visibility Studio — Offline Snapshot (${datePart})</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #08090f;
    --card: #0e0f1a;
    --raised: #151726;
    --border: #212437;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --dim: #64748b;
    --indigo: #818cf8;
    --rose: #fb7185;
    --emerald: #34d399;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
    padding: 24px 16px 64px;
  }
  .wrap { max-width: 1280px; margin: 0 auto; }
  header {
    display: flex; flex-wrap: wrap; gap: 16px;
    align-items: center; justify-content: space-between;
    padding-bottom: 20px; border-bottom: 1px solid var(--border); margin-bottom: 24px;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 18px; }
  .pill {
    font-size: 12px; padding: 4px 10px; border-radius: 999px;
    background: rgba(129, 140, 248, 0.12); color: var(--indigo); border: 1px solid rgba(129, 140, 248, 0.3);
  }
  .kpis {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 12px; margin-bottom: 24px;
  }
  .kpi {
    background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px;
  }
  .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--dim); }
  .kpi-val { font-size: 26px; font-weight: 700; margin-top: 6px; font-variant-numeric: tabular-nums; }
  .toolbar {
    display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between;
    margin-bottom: 16px;
  }
  input[type="search"] {
    background: var(--card); border: 1px solid var(--border); color: var(--text);
    border-radius: 8px; padding: 8px 12px; font-size: 14px; min-width: 240px;
  }
  .tabs { display: inline-flex; gap: 4px; background: var(--card); border: 1px solid var(--border); padding: 4px; border-radius: 10px; }
  .tab {
    background: transparent; border: 0; color: var(--muted); padding: 6px 12px;
    border-radius: 7px; font-size: 13px; font-weight: 500; cursor: pointer;
  }
  .tab.active { background: var(--raised); color: var(--text); }
  .list { display: grid; gap: 12px; }
  .item {
    background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px;
  }
  .item-head { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; align-items: flex-start; }
  .title { font-weight: 600; font-size: 15px; }
  .meta { font-size: 12px; color: var(--muted); margin-top: 4px; }
  .badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); }
  .badge.High { color: var(--rose); border-color: rgba(251, 113, 133, 0.35); background: rgba(251, 113, 133, 0.1); }
  .badge.ready { color: var(--emerald); border-color: rgba(52, 211, 153, 0.35); background: rgba(52, 211, 153, 0.1); }
  .draft {
    margin-top: 12px; background: var(--bg); border: 1px solid var(--border);
    border-radius: 8px; padding: 12px; font-size: 13px; white-space: pre-wrap; color: var(--muted);
  }
  .btn {
    margin-top: 10px; background: #4f46e5; color: #fff; border: 0;
    border-radius: 7px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer;
  }
  .empty { text-align: center; padding: 40px; color: var(--dim); background: var(--card); border: 1px solid var(--border); border-radius: 12px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <div class="brand">
        <span>Visibility Studio</span>
        <span class="pill">Offline Pack</span>
      </div>
      <div class="meta" id="account-meta"></div>
    </div>
    <div class="meta" id="sync-meta"></div>
  </header>

  <section class="kpis" id="kpis"></section>

  <div class="toolbar">
    <div class="tabs">
      <button class="tab active" data-tab="businesses">Prospects &amp; Drafts</button>
      <button class="tab" data-tab="audits">Audits</button>
      <button class="tab" data-tab="campaigns">Campaigns</button>
    </div>
    <input type="search" id="search" placeholder="Search business, niche, city, or email…" />
  </div>

  <main class="list" id="list"></main>
</div>

<script id="vs-data" type="application/json">${serialized}</script>
<script>
(function () {
  var data = JSON.parse(document.getElementById("vs-data").textContent);
  var activeTab = "businesses";
  var query = "";

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  document.getElementById("account-meta").textContent =
    data.account.name + " · Role: " + data.account.role + " · Credits: $" + Number(data.account.creditBalance || 0).toFixed(2);
  document.getElementById("sync-meta").textContent =
    "Downloaded " + new Date(data.syncedAt).toLocaleString();

  var kpiRoot = document.getElementById("kpis");
  [
    ["Audits", data.stats.totalAudits],
    ["Prospects Scored", data.stats.totalBusinesses],
    ["High Priority", data.stats.highPriority],
    ["Verified Emails", data.stats.verifiedEmails],
    ["Outreach Drafts", data.stats.outreachDrafts],
    ["Campaigns", data.stats.totalCampaigns]
  ].forEach(function (pair) {
    var card = el("div", "kpi");
    card.appendChild(el("div", "kpi-label", pair[0]));
    card.appendChild(el("div", "kpi-val", pair[1]));
    kpiRoot.appendChild(card);
  });

  function render() {
    var root = document.getElementById("list");
    root.innerHTML = "";
    var q = query.toLowerCase().trim();

    if (activeTab === "businesses") {
      var rows = data.businesses.filter(function (b) {
        if (!q) return true;
        return [b.name, b.category, b.location, b.email, b.outreach_subject]
          .some(function (v) { return v && v.toLowerCase().indexOf(q) !== -1; });
      });
      if (!rows.length) {
        root.appendChild(el("div", "empty", "No matching prospects in offline pack."));
        return;
      }
      rows.forEach(function (b) {
        var card = el("div", "item");
        var head = el("div", "item-head");
        head.appendChild(el("div", "title", b.name));
        head.appendChild(el("span", "badge " + (b.priority || ""), (b.priority || "Unscored") + (b.opportunity_score != null ? " · " + b.opportunity_score + "/100" : "")));
        card.appendChild(head);
        card.appendChild(el("div", "meta", [
          b.category, b.location,
          b.email && b.email !== "not found" ? b.email : "No public email",
          b.phone || null,
          "CRM: " + b.crm_status
        ].filter(Boolean).join(" · ")));
        if (b.visibility_issues) {
          card.appendChild(el("div", "meta", "Gaps: " + b.visibility_issues));
        }
        if (b.outreach_email) {
          var draftText = (b.outreach_subject ? "Subject: " + b.outreach_subject + "\\n\\n" : "") + b.outreach_email;
          card.appendChild(el("div", "draft", draftText));
          var copyBtn = el("button", "btn", "Copy outreach email");
          copyBtn.onclick = function () {
            navigator.clipboard.writeText(draftText).then(function () {
              copyBtn.textContent = "Copied!";
              setTimeout(function () { copyBtn.textContent = "Copy outreach email"; }, 1800);
            });
          };
          card.appendChild(copyBtn);
        }
        root.appendChild(card);
      });
    } else if (activeTab === "audits") {
      var aRows = data.audits.filter(function (a) {
        if (!q) return true;
        return [a.query, a.category, a.location].some(function (v) { return v && v.toLowerCase().indexOf(q) !== -1; });
      });
      if (!aRows.length) {
        root.appendChild(el("div", "empty", "No matching audits in offline pack."));
        return;
      }
      aRows.forEach(function (a) {
        var card = el("div", "item");
        var head = el("div", "item-head");
        head.appendChild(el("div", "title", a.query));
        head.appendChild(el("span", "badge " + a.status, a.status));
        card.appendChild(head);
        card.appendChild(el("div", "meta", a.category + " · " + a.location + " · Target " + a.target_count + " · " + a.created_at.slice(0, 10)));
        if (a.summary_md) card.appendChild(el("div", "draft", a.summary_md));
        root.appendChild(card);
      });
    } else {
      var cRows = data.campaigns.filter(function (c) {
        if (!q) return true;
        return [c.name, c.audit_query].some(function (v) { return v && v.toLowerCase().indexOf(q) !== -1; });
      });
      if (!cRows.length) {
        root.appendChild(el("div", "empty", "No matching campaigns in offline pack."));
        return;
      }
      cRows.forEach(function (c) {
        var card = el("div", "item");
        var head = el("div", "item-head");
        head.appendChild(el("div", "title", c.name));
        head.appendChild(el("span", "badge ready", c.booked_or_won + " booked/won"));
        card.appendChild(head);
        card.appendChild(el("div", "meta", c.mockups_ready + "/" + c.total + " mockups · " + c.links_ready + "/" + c.total + " booking links · " + c.created_at.slice(0, 10)));
        root.appendChild(card);
      });
    }
  }

  Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (btn) {
    btn.onclick = function () {
      Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) { b.classList.remove("active"); });
      btn.classList.add("active");
      activeTab = btn.getAttribute("data-tab");
      render();
    };
  });

  document.getElementById("search").oninput = function (e) {
    query = e.target.value || "";
    render();
  };

  render();
})();
</script>
</body>
</html>`;
}

export function triggerOfflineHtmlDownload(snapshot: OfflineSnapshot): void {
  const datePart = snapshot.syncedAt.slice(0, 10);
  const html = buildPortableOfflineHtml(snapshot);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `visibility-studio-offline-${datePart}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
